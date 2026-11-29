/**
 * Stitch HTML (Tailwind utility classes) -> new component-tree nodes. Pure: no network, no database, no AI.
 *
 * The HTML is untrusted text. It is parsed, never executed, and never stored: the output is a fresh NewNode subtree built
 * from the P0 catalogue (container, heading, text, button, image). Nothing from the markup survives except text, safe links,
 * image references and values that the Tailwind subset in tailwind.ts could resolve.
 *
 * Dropped: <script>, <style>, <link>, <head>, <meta>, comments, every on* attribute, inline `style` declarations outside the
 * Tailwind subset, javascript:/data:/other schemes in links, <svg>, forms and form controls, <video>/<audio>, <iframe>/<object>/
 * <embed>, <canvas>, tables, unknown elements. Flagged but imported in normal flow: absolute/fixed/sticky positioning, grid,
 * transforms, hidden classes.
 */
import { parse, HTMLElement, NodeType } from "node-html-parser";
import type { Node as HtmlNode } from "node-html-parser";
import { generateNodeIds, isNodeId } from "../../tree/ids";
import { generateNodeId } from "../../tree/ids";
import { MAX_PATCH_OPS } from "../../tree/patch-types";
import type { NewNode, PatchOp, WbPatch } from "../../tree/patch-types";
import { findTextViolations, isAllowedUrl } from "../../tree/text";
import { TREE_LIMITS } from "../../tree/types";
import type { JsonObject, NodeId, WbDocument } from "../../tree/types";
import { normalizeHex, resolveTailwind, VIEWPORTS } from "./tailwind";
import type { Length, ResolvedProps, TailwindResolution, Viewport } from "./tailwind";
import type {
  StitchImportContext, StitchImportResult, StitchImportStats, StitchIssue, StitchIssueSeverity, StitchNewNode, StitchPatchOptions,
} from "./types";

export const MAX_HTML_BYTES = 2 * 1024 * 1024;
export const IMAGE_PLACEHOLDER_ASSET_ID = "stitch-pending";
const ASSET_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const TEMP_PREFIX = "n";

// ───────────────────────────── element tables ─────────────────────────────

const SILENT_SKIP: ReadonlySet<string> = new Set(["head", "meta", "title", "link", "noscript", "template", "base", "br", "hr", "wbr"]);
const SKIP_CODES: Readonly<Record<string, string>> = {
  svg: "SKIPPED_SVG", form: "SKIPPED_FORM", input: "SKIPPED_FORM", textarea: "SKIPPED_FORM", select: "SKIPPED_FORM",
  option: "SKIPPED_FORM", fieldset: "SKIPPED_FORM", label: "SKIPPED_FORM", video: "SKIPPED_MEDIA", audio: "SKIPPED_MEDIA",
  iframe: "SKIPPED_EMBED", object: "SKIPPED_EMBED", embed: "SKIPPED_EMBED", canvas: "SKIPPED_CANVAS", table: "SKIPPED_TABLE",
  thead: "SKIPPED_TABLE", tbody: "SKIPPED_TABLE", tfoot: "SKIPPED_TABLE", tr: "SKIPPED_TABLE", td: "SKIPPED_TABLE", th: "SKIPPED_TABLE",
  picture: "SKIPPED_MEDIA", map: "SKIPPED_EMBED", dialog: "SKIPPED_ELEMENT",
};
const BLOCK_TAGS: ReadonlySet<string> = new Set([
  "div", "section", "header", "footer", "main", "nav", "article", "aside", "ul", "ol", "li", "figure", "details", "summary", "dl", "dd", "dt",
  "blockquote", "figcaption", "address",
]);
const HTML_TAGS: ReadonlySet<string> = new Set(["div", "section", "header", "footer", "main", "article", "aside", "nav"]);
const INLINE_TAGS: ReadonlySet<string> = new Set(["span", "strong", "em", "b", "i", "small", "br", "code", "u", "s", "sub", "sup", "mark", "abbr", "cite", "time"]);
const HEADING_RE = /^h([1-6])$/;

// ───────────────────────────── small helpers ─────────────────────────────

const round4 = (n: number): number => Number(n.toFixed(4));
const canon = (v: unknown): string => JSON.stringify(v, (_k, val: unknown) => {
  if (val && typeof val === "object" && !Array.isArray(val)) {
    const o = val as Record<string, unknown>;
    return Object.keys(o).sort().reduce<Record<string, unknown>>((acc, k) => { acc[k] = o[k]; return acc; }, {});
  }
  return val;
});

// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
const cleanText = (s: string): string => s.replace(CONTROL_RE, "").normalize("NFC");
const collapseWs = (s: string): string => s.replace(/\s+/g, " ");
const escapeHtml = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const safeLabel = (s: string): string => s.slice(0, 60).replace(/[^\w:/[\]#.%-]/g, "?");

function isElement(n: HtmlNode): n is HTMLElement {
  return n.nodeType === NodeType.ELEMENT_NODE;
}
const tagOf = (el: HTMLElement): string => (el.rawTagName ?? "").toLowerCase();

function attrsOf(el: HTMLElement): Record<string, string> {
  const out: Record<string, string> = {};
  const raw = el.attributes;
  for (const k of Object.keys(raw)) out[k.toLowerCase()] = raw[k] ?? "";
  return out;
}

/** Plain text of an element, without script/style/svg content. */
function plainText(node: HtmlNode): string {
  if (node.nodeType === NodeType.TEXT_NODE) return node.text;
  if (!isElement(node)) return "";
  const t = tagOf(node);
  if (t === "script" || t === "style" || t === "svg" || t === "noscript" || t === "template") return "";
  if (t === "br") return " ";
  return node.childNodes.map(plainText).join("");
}

const cleanPlain = (s: string): string => cleanText(collapseWs(s)).replace(/[<>]/g, "").trim();

// ───────────────────────────── URLs ─────────────────────────────

/** A link target the tree accepts, or null. http(s), mailto, tel, relative paths and #anchors only. */
function safeHref(raw: string | undefined): string | null {
  if (raw === undefined) return null;
  const href = raw.trim();
  if (href.length === 0) return null;
  return isAllowedUrl(href) ? href : null;
}

// ───────────────────────────── inline style -> Tailwind subset ─────────────────────────────

const HEXISH = /^#[0-9a-fA-F]{3,8}$/;
const NUM_UNIT = /^(-?\d+(?:\.\d+)?)(px|rem|em|%|vh|vw)?$/;

function lenClass(prefix: string, value: string, units: readonly string[]): string | null {
  const m = NUM_UNIT.exec(value.trim());
  if (!m) return null;
  const unit = m[2] ?? "";
  if (unit === "" ? Number(m[1]) !== 0 : !units.includes(unit)) return null;
  return `${prefix}-[${m[1]}${unit === "" ? "px" : unit}]`;
}

/** Converts the simple inline declarations that have a Tailwind-subset twin into class names. Never keeps the style text. */
function inlineStyleToClasses(style: string): { classes: string[]; ignoredCount: number } {
  const classes: string[] = [];
  let ignoredCount = 0;
  for (const decl of style.split(";")) {
    const idx = decl.indexOf(":");
    if (idx < 0) continue;
    const prop = decl.slice(0, idx).trim().toLowerCase();
    const value = decl.slice(idx + 1).trim();
    if (!prop || !value) continue;
    if (/url\s*\(|expression|var\s*\(|\\|<|>|@|javascript|!important/i.test(value)) {
      ignoredCount++;
      continue;
    }
    let cls: string | null = null;
    const side = (p: string): string | null => {
      const parts = value.split(/\s+/);
      const px = parts.map((v) => lenClass(p, v, ["px", "rem", "em"]));
      if (px.some((x) => x === null) || parts.length < 1 || parts.length > 4) return null;
      const [t, r, b, l] = [parts[0], parts[1] ?? parts[0], parts[2] ?? parts[0], parts[3] ?? parts[1] ?? parts[0]];
      return [lenClass(`${p}t`, t ?? "", ["px", "rem", "em"]), lenClass(`${p}r`, r ?? "", ["px", "rem", "em"]),
        lenClass(`${p}b`, b ?? "", ["px", "rem", "em"]), lenClass(`${p}l`, l ?? "", ["px", "rem", "em"])].join(" ");
    };
    switch (prop) {
      case "color": cls = HEXISH.test(value) ? `text-[${value}]` : null; break;
      case "background-color": case "background": cls = HEXISH.test(value) ? `bg-[${value}]` : null; break;
      case "font-size": cls = lenClass("text", value, ["px", "rem", "em"]); break;
      case "font-weight": {
        const w = value === "bold" ? "700" : value === "normal" ? "400" : value;
        cls = /^[1-9]00$/.test(w) ? `font-[${w}]` : null;
        break;
      }
      case "text-align": cls = /^(left|center|right|justify)$/.test(value) ? `text-${value}` : null; break;
      case "padding": cls = side("p"); break;
      case "border-radius": cls = lenClass("rounded", value, ["px", "rem", "em"]); break;
      case "gap": cls = lenClass("gap", value, ["px", "rem", "em"]); break;
      case "max-width": cls = lenClass("max-w", value, ["px", "rem", "em", "%"]); break;
      case "width": cls = lenClass("w", value, ["px", "rem", "em", "%", "vw"]); break;
      case "min-height": cls = lenClass("min-h", value, ["px", "rem", "em", "vh"]); break;
      case "line-height": cls = /^\d+(\.\d+)?$/.test(value) ? `leading-[${value}]` : lenClass("leading", value, ["px", "rem"]); break;
      case "letter-spacing": cls = lenClass("tracking", value, ["px", "em"]); break;
      case "opacity": cls = /^(0|1|0?\.\d+)$/.test(value) ? `opacity-${Math.round(Number(value) * 100)}` : null; break;
      case "position": cls = /^(absolute|fixed|sticky)$/.test(value) ? value : null; break;
      case "display": cls = value === "grid" ? "grid" : value === "flex" ? "flex" : value === "none" ? "hidden" : null; break;
      case "flex-direction": cls = value === "column" ? "flex-col" : value === "row" ? "flex-row" : null; break;
      case "transform": cls = "transform"; break;
      default: cls = null;
    }
    if (cls === null || cls.includes("null")) ignoredCount++;
    else classes.push(...cls.split(" "));
  }
  return { classes, ignoredCount };
}

/** Colour names from a `tailwind.config = {...}` script. The script is read as data and never run. */
function extractCustomColors(scripts: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  let count = 0;
  for (const text of scripts) {
    if (!/tailwind/i.test(text)) continue;
    const re = /["']?([A-Za-z][A-Za-z0-9-]{0,40})["']?\s*:\s*["'](#[0-9a-fA-F]{3,8})["']/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null && count < 200) {
      const name = m[1] ?? "";
      const hex = normalizeHex(m[2] ?? "");
      if (hex && !Object.prototype.hasOwnProperty.call(out, name)) {
        out[name] = hex;
        count++;
      }
    }
  }
  return out;
}

// ───────────────────────────── ids ─────────────────────────────

function seededRandom(seed: string): () => number {
  // xmur3 + mulberry32: tiny, deterministic, not for security.
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = Math.imul(h ^ (h >>> 16), 2246822507) ^ Math.imul(h ^ (h >>> 13), 3266489909);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** `count` ids in the tree/ids.ts format, none in `existing`. Deterministic with a seed, CSPRNG without. */
function planIds(count: number, existing: ReadonlySet<string>, seed: string | undefined): NodeId[] {
  if (seed === undefined) return generateNodeIds(count, existing);
  const rng = seededRandom(seed);
  const taken = new Set<string>(Array.from(existing));
  const out: NodeId[] = [];
  for (let i = 0; i < count; i++) {
    let id = "";
    for (let attempt = 0; attempt < 10000; attempt++) {
      id = Math.floor(rng() * 0x10000000).toString(16).padStart(7, "0");
      if (isNodeId(id) && !taken.has(id)) break;
      id = "";
    }
    if (!id) throw new Error("planIds: could not find a free id");
    taken.add(id);
    out.push(id);
  }
  return out;
}

/** An `ApplyPatchOptions.generateId` that hands out the planned ids in insert order (CSPRNG fallback if one is taken). */
export function stitchIdGenerator(planned: readonly NodeId[]): (taken: ReadonlySet<string>) => NodeId {
  let i = 0;
  return (taken) => {
    while (i < planned.length) {
      const id = planned[i++];
      if (id !== undefined && !taken.has(id)) return id;
    }
    return generateNodeId(taken);
  };
}

// ───────────────────────────── converter ─────────────────────────────

type Inherit = Record<Viewport, { color?: string; textAlign?: "start" | "center" | "end" | "justify" }>;
const NO_INHERIT = (): Inherit => ({ mobile: {}, tablet: {}, desktop: {} });

interface Draft {
  node: NewNode;
  children: Draft[];
}

/** What a container was built from, kept so the parent can adjust it (shrink-wrap centring). */
interface BoxInfo {
  props: Record<Viewport, ResolvedProps>;
  styles: Record<Viewport, JsonObject>;
  path: string;
}
const boxInfo = new WeakMap<Draft, BoxInfo>();

class Importer {
  readonly issues: StitchIssue[] = [];
  readonly stats: StitchImportStats = { elementsSeen: 0, nodesCreated: 0, byType: {}, skippedElements: 0, droppedAttributes: 0, maxDepth: 0 };
  readonly pendingImages: { draft: Draft; url: string; alt: string }[] = [];
  readonly rawColors = new Set<string>();
  customColors: Record<string, string> = {};
  nodeCount = 0;
  private readonly seenIssue = new Set<string>();
  private readonly colorToken = new Map<string, string>();
  readonly maxDepth: number;
  readonly maxNodes: number;

  constructor(readonly ctx: StitchImportContext) {
    this.maxDepth = TREE_LIMITS.maxDepth - Math.max(0, ctx.baseDepth ?? 0);
    this.maxNodes = Math.min(ctx.maxNodes ?? MAX_PATCH_OPS - 1, MAX_PATCH_OPS - 1, TREE_LIMITS.maxNodes);
    const ids = Object.keys(ctx.tokens.colors).sort();
    for (const id of ids) {
      const hex = normalizeHex(ctx.tokens.colors[id] ?? "");
      if (hex && !this.colorToken.has(hex)) this.colorToken.set(hex, id);
    }
  }

  issue(code: string, severity: StitchIssueSeverity, message: string, path: string, extra?: { url?: string }): void {
    const key = `${code}|${path}|${message}`;
    if (this.seenIssue.has(key)) return;
    this.seenIssue.add(key);
    this.issues.push(extra?.url ? { code, severity, message, path, url: extra.url } : { code, severity, message, path });
  }

  hasToken(id: string, kind: "colors" | "typography"): boolean {
    return Object.prototype.hasOwnProperty.call(this.ctx.tokens[kind], id);
  }

  /** Applies a colour at `path`: a project token when the value equals a token value, a raw hex otherwise. */
  setColor(node: NewNode, section: "style", key: string, hex: string | undefined): void {
    if (hex === undefined) return;
    const token = this.colorToken.get(hex);
    if (token) {
      node.tokens = { ...(node.tokens ?? {}), [`${section}.${key}`]: token };
      if (node.style) delete node.style[key];
      return;
    }
    this.rawColors.add(hex);
    (node.style ??= {})[key] = hex;
  }

  create(type: string): Draft | null {
    if (this.nodeCount >= this.maxNodes) {
      this.issue("NODE_LIMIT_REACHED", "warning", `The import was cut at ${this.maxNodes} nodes; the rest of the page was not imported.`, "");
      return null;
    }
    this.nodeCount++;
    this.stats.byType[type] = (this.stats.byType[type] ?? 0) + 1;
    return { node: { type, content: {}, style: {}, advanced: {}, responsive: {}, tokens: {}, assets: {} }, children: [] };
  }

  // ── resolution + issues for one element ──
  resolve(el: HTMLElement, attrs: Record<string, string>, path: string): TailwindResolution & { props: Record<Viewport, ResolvedProps> } {
    const classAttr = attrs.class ?? "";
    const classes = classAttr.split(/\s+/).filter(Boolean);
    if (attrs.style !== undefined) {
      const inline = inlineStyleToClasses(attrs.style);
      classes.push(...inline.classes);
      if (inline.ignoredCount > 0) {
        this.stats.droppedAttributes++;
        this.issue("INLINE_STYLE_PARTIAL", "info", `${inline.ignoredCount} inline style declaration(s) are outside the supported subset and were dropped.`, path);
      }
    }
    for (const name of Object.keys(attrs)) {
      if (name.startsWith("on")) {
        this.stats.droppedAttributes++;
        this.issue("EVENT_HANDLER_DROPPED", "warning", "An inline event attribute was removed.", path);
      }
    }
    const res = resolveTailwind(classes, { customColors: this.customColors });
    const byCode = new Map<string, string[]>();
    for (const u of res.unsupported) byCode.set(u.code, [...(byCode.get(u.code) ?? []), safeLabel(u.cls)]);
    for (const code of Array.from(byCode.keys()).sort()) {
      const list = (byCode.get(code) ?? []).slice(0, 8).join(", ");
      const msg = code === "HIDDEN_VARIANT"
        ? `Visibility classes (${list}) are not supported; the element was imported visible.`
        : code === "STATE_VARIANT"
          ? `State/other variants (${list}) are not supported and were ignored.`
          : `Classes (${list}) are not supported; the element was imported in normal flow.`;
      this.issue(code, code === "STATE_VARIANT" ? "info" : "warning", msg, path);
    }
    if (res.unknown.length > 0) {
      this.issue("UNKNOWN_CLASSES", "info", `Classes not in the supported subset: ${res.unknown.slice(0, 10).map(safeLabel).join(", ")}${res.unknown.length > 10 ? " ..." : ""}`, path);
    }
    if (VIEWPORTS.some((vp) => res.effective[vp].marginSet)) {
      this.issue("MARGIN_IGNORED", "info", "Negative margins and auto margins (other than mx-auto) are not mapped; use gap or padding.", path);
    }
    if (res.effective.desktop.opacity !== undefined && res.effective.desktop.opacity < 1) {
      this.issue("OPACITY_IGNORED", "info", "Opacity is not part of the component catalogue and was dropped.", path);
    }
    void el;
    return { ...res, props: res.effective };
  }
}

// ── style assembly ──

const lenObj = (l: Length): JsonObject => ({ value: round4(l.value), unit: l.unit });
const box = (t: number, r: number, b: number, l: number): JsonObject => ({ top: round4(t), right: round4(r), bottom: round4(b), left: round4(l) });

function paddingOf(p: ResolvedProps): JsonObject | undefined {
  if (p.paddingTop === undefined && p.paddingRight === undefined && p.paddingBottom === undefined && p.paddingLeft === undefined) return undefined;
  return box(p.paddingTop ?? 0, p.paddingRight ?? 0, p.paddingBottom ?? 0, p.paddingLeft ?? 0);
}

/**
 * Margin boxes per viewport. Zero everywhere = no margin at all. When any viewport has a non-zero side, every viewport gets
 * a full box (undefined sides = 0) so that `mt-8 md:mt-0` and `lg:mt-8` override correctly.
 */
function marginsOf(props: Record<Viewport, ResolvedProps>): Record<Viewport, JsonObject | undefined> {
  const raw = perViewport((vp) => {
    const p = props[vp];
    return [p.marginTop ?? 0, p.marginRight ?? 0, p.marginBottom ?? 0, p.marginLeft ?? 0] as const;
  });
  const any = VIEWPORTS.some((vp) => raw[vp].some((n) => n !== 0));
  return perViewport((vp) => (any ? box(raw[vp][0], raw[vp][1], raw[vp][2], raw[vp][3]) : undefined));
}

/** Widgets keep margin in `advanced` (base = desktop, tablet/mobile overrides in responsive.<device>.advanced). */
function applyWidgetMargin(draft: Draft, props: Record<Viewport, ResolvedProps>): void {
  const m = marginsOf(props);
  if (!m.desktop) return;
  draft.node.advanced = { ...(draft.node.advanced ?? {}), margin: m.desktop };
  const tab = m.tablet;
  const mob = m.mobile;
  const tabOv = tab && canon(tab) !== canon(m.desktop) ? tab : undefined;
  const mobEff = tabOv ?? m.desktop;
  const mobOv = mob && canon(mob) !== canon(mobEff) ? mob : undefined;
  const resp = (draft.node.responsive ?? {}) as { tablet?: { style?: JsonObject; advanced?: JsonObject }; mobile?: { style?: JsonObject; advanced?: JsonObject } };
  if (tabOv) resp.tablet = { ...(resp.tablet ?? {}), advanced: { ...(resp.tablet?.advanced ?? {}), margin: tabOv } };
  if (mobOv) resp.mobile = { ...(resp.mobile ?? {}), advanced: { ...(resp.mobile?.advanced ?? {}), margin: mobOv } };
  draft.node.responsive = resp as typeof draft.node.responsive;
}

function typographyOf(p: ResolvedProps): JsonObject | undefined {
  const t: JsonObject = {};
  if (p.fontSize !== undefined) t.fontSize = { value: round4(p.fontSize), unit: "px" };
  if (p.fontWeight !== undefined) t.fontWeight = p.fontWeight;
  if (p.lineHeight) t.lineHeight = lenObj(p.lineHeight);
  if (p.letterSpacing) t.letterSpacing = lenObj(p.letterSpacing);
  if (p.textTransform) t.textTransform = p.textTransform;
  if (p.fontStyle) t.fontStyle = p.fontStyle;
  return Object.keys(t).length > 0 ? t : undefined;
}

function borderOf(p: ResolvedProps): { border?: JsonObject; borderColor?: string } {
  if (p.borderWidth === undefined || p.borderWidth <= 0) return {};
  return { border: { style: p.borderStyle ?? "solid", width: round4(p.borderWidth) }, borderColor: p.borderColor ?? "#E5E7EB" };
}

/** Which style keys may carry a tablet/mobile override (the catalogue `r` flag). */
const R_KEYS: Record<string, ReadonlySet<string>> = {
  container: new Set(["boxedWidth", "width", "minHeight", "direction", "justify", "alignItems", "gap", "wrap", "padding", "margin", "radius"]),
  heading: new Set(["align", "typography"]),
  text: new Set(["align", "typography"]),
  button: new Set(["align", "typography", "padding", "radius"]),
  image: new Set(["align", "width", "maxWidth", "height", "fit", "radius"]),
};

/** Base = desktop; tablet/mobile overrides only where the effective value differs (mobile is compared with tablet). */
function applyViewports(imp: Importer, draft: Draft, styles: Record<Viewport, JsonObject>, path: string): void {
  const type = draft.node.type;
  const rKeys = R_KEYS[type] ?? new Set<string>();
  const desk = styles.desktop;
  const tab = styles.tablet;
  const mob = styles.mobile;
  draft.node.style = { ...desk };
  const tabOv: JsonObject = {};
  const mobOv: JsonObject = {};
  const keys = Array.from(new Set(Object.keys(desk).concat(Object.keys(tab), Object.keys(mob)))).sort();
  let notResponsive = false;
  let unset = false;
  for (const key of keys) {
    const d = desk[key];
    const t = tab[key];
    const m = mob[key];
    // alignItems / justify have no class that removes them, so an undefined base is "not set" (CSS default), never "removed".
    const additive = (k: string): boolean => type === "container" && (k === "alignItems" || k === "justify");
    if (t !== undefined && (d === undefined || canon(t) !== canon(d))) {
      if ((d !== undefined || additive(key)) && rKeys.has(key)) tabOv[key] = t;
      else if (d !== undefined) notResponsive = true;
      else unset = true;
    }
    const tabEff = tabOv[key] ?? d;
    if (m !== undefined && (tabEff === undefined || canon(m) !== canon(tabEff))) {
      if ((tabEff !== undefined || additive(key)) && rKeys.has(key)) mobOv[key] = m;
      else if (tabEff !== undefined) notResponsive = true;
      else unset = true;
    }
  }
  // V-032: a row container declares its mobile direction explicitly.
  if (type === "container" && (desk.direction === "row" || desk.direction === "row-reverse")) {
    mobOv.direction = mob.direction ?? desk.direction;
  }
  const resp: { tablet?: { style: JsonObject }; mobile?: { style: JsonObject } } = {};
  if (Object.keys(tabOv).length > 0) resp.tablet = { style: tabOv };
  if (Object.keys(mobOv).length > 0) resp.mobile = { style: mobOv };
  draft.node.responsive = resp;
  if (notResponsive) imp.issue("RESPONSIVE_NOT_SUPPORTED", "info", "Some properties differ per breakpoint but have no responsive override in the tree; the desktop value was kept.", path);
  if (unset) imp.issue("RESPONSIVE_UNSET", "info", "A breakpoint removes a property (for example w-auto); the base value was kept.", path);
}

function perViewport<T>(f: (vp: Viewport) => T): Record<Viewport, T> {
  return { mobile: f("mobile"), tablet: f("tablet"), desktop: f("desktop") };
}

function containerStyle(p: ResolvedProps, boxed: boolean): JsonObject {
  const s: JsonObject = {};
  s.contentWidth = boxed ? "boxed" : "full";
  if (boxed && p.maxWidth) s.boxedWidth = lenObj(p.maxWidth);
  if (!boxed) {
    const w = p.width && !(p.width.unit === "%" && p.width.value === 100) ? p.width : p.width ? undefined : p.maxWidth;
    if (w) s.width = lenObj(w);
  }
  const minH = p.minHeight ?? p.height;
  if (minH) s.minHeight = lenObj(minH);
  s.direction = p.direction ?? (p.flex ? "row" : "column");
  if (p.justify) s.justify = p.justify;
  if (p.alignItems) s.alignItems = p.alignItems;
  if (p.gapRow !== undefined || p.gapColumn !== undefined) s.gap = { row: round4(p.gapRow ?? 0), column: round4(p.gapColumn ?? 0) };
  if (p.wrap) s.wrap = p.wrap;
  const pad = paddingOf(p);
  if (pad) s.padding = pad;
  if (p.background) s.background = p.background;
  const b = borderOf(p);
  if (b.border) s.border = b.border;
  if (b.borderColor) s.borderColor = b.borderColor;
  if (p.radius !== undefined) s.radius = box(p.radius, p.radius, p.radius, p.radius);
  if (p.shadow) s.shadow = { ...p.shadow };
  if (p.overflow) s.overflow = p.overflow;
  return s;
}

const isDefaultContainerStyle = (s: JsonObject): boolean => Object.keys(s).every((k) => (k === "contentWidth" && s[k] === "full") || (k === "direction" && s[k] === "column"));

function isPlain(d: Draft): boolean {
  const n = d.node;
  return n.type === "container" && isDefaultContainerStyle(n.style ?? {}) && Object.keys(n.responsive ?? {}).length === 0
    && Object.keys(n.tokens ?? {}).length === 0 && Object.keys(n.advanced ?? {}).length === 0;
}

function hasDecor(p: ResolvedProps): boolean {
  return Boolean(p.background || (p.borderWidth ?? 0) > 0 || p.shadow || (p.radius ?? 0) > 0 || p.paddingTop || p.paddingRight || p.paddingBottom
    || p.paddingLeft || p.minHeight || p.width || p.flex);
}

// ── inline text ──

function inlineHtml(nodes: HtmlNode[], imp: Importer, path: string): string {
  let out = "";
  const walk = (n: HtmlNode): void => {
    if (n.nodeType === NodeType.TEXT_NODE) {
      out += escapeHtml(cleanText(collapseWs(n.text)));
      return;
    }
    if (!isElement(n)) return;
    const t = tagOf(n);
    if (t === "script" || t === "style" || t === "svg" || t === "noscript" || t === "template") return;
    if (t === "br") {
      out += "<br>";
      return;
    }
    if (t === "strong" || t === "b" || t === "em" || t === "i") {
      const tag = t === "b" ? "strong" : t === "i" ? "em" : t;
      out += `<${tag}>`;
      n.childNodes.forEach(walk);
      out += `</${tag}>`;
      return;
    }
    if (t === "a") {
      const raw = attrsOf(n).href;
      const href = safeHref(raw);
      if (raw !== undefined && href === null && raw.trim() !== "") {
        imp.issue("UNSAFE_URL_SCHEME", "warning", "A link target was dropped because its scheme or format is not allowed.", path);
      }
      const escaped = href === null ? null : href.replace(/&/g, "&amp;");
      if (escaped !== null && isAllowedUrl(escaped, true)) {
        out += `<a href="${escaped}">`;
        n.childNodes.forEach(walk);
        out += "</a>";
      } else n.childNodes.forEach(walk);
      return;
    }
    n.childNodes.forEach(walk);
  };
  nodes.forEach(walk);
  return out.replace(/\s+/g, " ").replace(/^ +| +$/g, "").replace(/(<br>) /g, "$1").replace(/ (<br>)/g, "$1");
}

function safeInline(html: string, fallbackPlain: string, cls: "inline" | "rich"): string {
  if (findTextViolations(html, cls).length === 0) return html;
  return escapeHtml(fallbackPlain);
}

const blankText = (n: HtmlNode): boolean => n.nodeType === NodeType.TEXT_NODE && n.text.trim() === "";

/** True when every descendant is text or inline markup (so the element is one text block). */
function inlineOnly(el: HTMLElement, allowAnchor: boolean): boolean {
  for (const c of el.childNodes) {
    if (c.nodeType === NodeType.TEXT_NODE) continue;
    if (!isElement(c)) continue;
    const t = tagOf(c);
    if (t === "script" || t === "style") continue;
    if (INLINE_TAGS.has(t)) {
      if (!inlineOnly(c, allowAnchor)) return false;
      continue;
    }
    if (t === "a" && allowAnchor) {
      if (!inlineOnly(c, allowAnchor)) return false;
      continue;
    }
    return false;
  }
  return true;
}

function hasDirectText(el: HTMLElement): boolean {
  return el.childNodes.some((c) => c.nodeType === NodeType.TEXT_NODE && c.text.trim() !== "");
}

const hasAnyText = (el: HTMLElement): boolean => cleanPlain(plainText(el)).length > 0;

// ───────────────────────────── element conversion ─────────────────────────────

function nextInherit(inh: Inherit, props: Record<Viewport, ResolvedProps>): Inherit {
  return perViewport((vp) => ({ color: props[vp].color ?? inh[vp].color, textAlign: props[vp].textAlign ?? inh[vp].textAlign }));
}

function alignStyles(props: Record<Viewport, ResolvedProps>, inh: Inherit, allowed: readonly string[]): Record<Viewport, string | undefined> {
  return perViewport((vp) => {
    const a = props[vp].textAlign ?? inh[vp].textAlign;
    return a && allowed.includes(a) ? a : undefined;
  });
}

function defaultTypographyToken(imp: Importer, ids: string[]): string | undefined {
  for (const id of ids) if (imp.hasToken(id, "typography")) return id;
  return undefined;
}

function finishTypography(imp: Importer, d: Draft, styles: Record<Viewport, JsonObject>, tokenIds: string[]): void {
  if (styles.desktop.typography !== undefined) return;
  const token = defaultTypographyToken(imp, tokenIds);
  if (token) d.node.tokens = { ...(d.node.tokens ?? {}), "style.typography": token };
  else for (const vp of VIEWPORTS) styles[vp].typography = {}; // G control: an empty literal keeps the kit default (V-041)
}

function textColorFor(imp: Importer, d: Draft, own: string | undefined, inherited: string | undefined): void {
  const hex = own ?? inherited;
  if (hex) {
    imp.setColor(d.node, "style", "color", hex);
    return;
  }
  if (imp.hasToken("color.text", "colors")) d.node.tokens = { ...(d.node.tokens ?? {}), "style.color": "color.text" };
  else (d.node.style ??= {}).color = "#000000"; // the browser default text colour
}

function makeHeading(imp: Importer, el: HTMLElement, level: number, res: ReturnType<Importer["resolve"]>, inh: Inherit, path: string): Draft | null {
  const html = safeInline(inlineHtml(el.childNodes, imp, path), cleanPlain(plainText(el)), "inline");
  if (html.replace(/<[^>]*>/g, "").trim() === "") {
    imp.issue("EMPTY_ELEMENT", "info", "An empty heading was skipped.", path);
    return null;
  }
  if (html.length > 2000) {
    imp.issue("TEXT_TOO_LONG", "warning", "A heading longer than 2000 characters was skipped.", path);
    return null;
  }
  const d = imp.create("heading");
  if (!d) return null;
  d.node.content = { text: html, tag: `h${level}` };
  const al = alignStyles(res.props, inh, ["start", "center", "end", "justify"]);
  const styles = perViewport((vp) => {
    const s: JsonObject = {};
    if (al[vp]) s.align = al[vp];
    const t = typographyOf(res.props[vp]);
    if (t) s.typography = t;
    return s;
  });
  finishTypography(imp, d, styles, [`type.h${level}`, "type.heading", "type.body"]);
  applyViewports(imp, d, styles, path);
  applyWidgetMargin(d, res.props);
  textColorFor(imp, d, res.props.desktop.color, inh.desktop.color);
  return d;
}

function makeText(imp: Importer, nodes: HtmlNode[], res: ReturnType<Importer["resolve"]> | null, inh: Inherit, path: string, plain: string): Draft | null {
  const html = safeInline(inlineHtml(nodes, imp, path), plain, "inline");
  if (html.replace(/<[^>]*>/g, "").trim() === "") return null;
  const wrapped = `<p>${html}</p>`;
  if (wrapped.length > 20000) {
    imp.issue("TEXT_TOO_LONG", "warning", "A text block longer than 20000 characters was skipped.", path);
    return null;
  }
  const d = imp.create("text");
  if (!d) return null;
  d.node.content = { html: wrapped };
  const props = res ? res.props : perViewport<ResolvedProps>(() => ({}));
  const al = alignStyles(props, inh, ["start", "center", "end", "justify"]);
  const styles = perViewport((vp) => {
    const s: JsonObject = {};
    if (al[vp]) s.align = al[vp];
    const t = typographyOf(props[vp]);
    if (t) s.typography = t;
    return s;
  });
  finishTypography(imp, d, styles, ["type.body"]);
  applyViewports(imp, d, styles, path);
  applyWidgetMargin(d, props);
  textColorFor(imp, d, props.desktop.color, inh.desktop.color);
  return d;
}

function makeButton(imp: Importer, el: HTMLElement, attrs: Record<string, string>, res: ReturnType<Importer["resolve"]>, inh: Inherit, path: string): Draft | null {
  let label = cleanPlain(plainText(el));
  if (label.length === 0) {
    imp.issue("EMPTY_ELEMENT", "info", "A button without a text label was skipped.", path);
    return null;
  }
  if (label.length > 80) {
    imp.issue("TEXT_TRUNCATED", "info", "A button label longer than 80 characters was shortened.", path);
    label = label.slice(0, 80).trim();
  }
  const d = imp.create("button");
  if (!d) return null;
  d.node.content = { text: label };
  if (tagOf(el) === "a") {
    const raw = attrs.href;
    const href = safeHref(raw);
    if (href) {
      const link: JsonObject = { url: href };
      if ((attrs.target ?? "").toLowerCase() === "_blank") link.newTab = true;
      if (/\bnofollow\b/i.test(attrs.rel ?? "")) link.nofollow = true;
      d.node.content.link = link;
    } else if (raw !== undefined && raw.trim() !== "") {
      imp.issue("UNSAFE_URL_SCHEME", "warning", "A link target was dropped because its scheme or format is not allowed.", path);
    }
  }
  const al = alignStyles(res.props, inh, ["start", "center", "end", "justify"]);
  const styles = perViewport((vp) => {
    const p = res.props[vp];
    const s: JsonObject = {};
    if (al[vp]) s.align = al[vp];
    const t = typographyOf(p);
    if (t) s.typography = t;
    const pad = paddingOf(p);
    if (pad) s.padding = pad;
    if (p.radius !== undefined) s.radius = box(p.radius, p.radius, p.radius, p.radius);
    return s;
  });
  finishTypography(imp, d, styles, ["type.button", "type.body"]);
  applyViewports(imp, d, styles, path);
  applyWidgetMargin(d, res.props);
  const p = res.props.desktop;
  imp.setColor(d.node, "style", "background", p.background ?? "#00000000"); // a button has no fill unless a bg class says so
  imp.setColor(d.node, "style", "textColor", p.color ?? inh.desktop.color);
  const b = borderOf(p);
  if (b.border) {
    d.node.style = { ...(d.node.style ?? {}), border: b.border };
    imp.setColor(d.node, "style", "borderColor", b.borderColor);
  }
  return d;
}

function makeImage(imp: Importer, el: HTMLElement, attrs: Record<string, string>, res: ReturnType<Importer["resolve"]>, inh: Inherit, path: string): Draft | null {
  const d = imp.create("image");
  if (!d) return null;
  const rawSrc = (attrs.src ?? "").trim();
  const lowered = rawSrc.toLowerCase();
  let url = "";
  if (rawSrc === "") imp.issue("IMAGE_SRC_MISSING", "warning", "An image has no usable source.", path);
  else if (lowered.startsWith("data:")) imp.issue("IMAGE_DATA_URI_DROPPED", "warning", "An inline (data:) image was dropped; upload the file instead.", path);
  else if (!isAllowedUrl(rawSrc)) imp.issue("UNSAFE_URL_SCHEME", "warning", "An image source with a scheme that is not allowed was dropped.", path);
  else url = rawSrc.length > 2048 ? "" : rawSrc;

  const htmlAlt = cleanPlain(attrs.alt ?? "").slice(0, 250).trim();
  const mappedRaw = url ? imp.ctx.assetIdForUrl?.(url) : undefined;
  const mapped = typeof mappedRaw === "string" ? mappedRaw : mappedRaw?.assetId;
  const assetId = typeof mapped === "string" && ASSET_ID_RE.test(mapped) ? mapped : IMAGE_PLACEHOLDER_ASSET_ID;
  // A library asset carries its own alt and WordPress renders that one, so it wins over the HTML alt.
  let alt = htmlAlt;
  if (assetId !== IMAGE_PLACEHOLDER_ASSET_ID && mappedRaw !== undefined && typeof mappedRaw !== "string" && (mappedRaw.decorative === true || typeof mappedRaw.alt === "string")) {
    alt = mappedRaw.decorative === true ? "" : cleanPlain(mappedRaw.alt ?? "").slice(0, 250).trim();
    if (alt !== htmlAlt) imp.issue("IMAGE_ALT_FROM_LIBRARY", "info", "The image uses the alt text stored in the asset library, not the one written in the HTML.", path);
  }
  const ref: JsonObject = alt ? { assetId, alt } : { assetId, decorative: true };
  if (!alt) imp.issue("IMAGE_ALT_MISSING", "info", "An image has no alt text and was marked decorative; add alt text for content images.", path);
  d.node.content = { size: "large" };
  d.node.assets = { "content.image": ref as { assetId: string; alt?: string; decorative?: boolean } };
  if (assetId === IMAGE_PLACEHOLDER_ASSET_ID) {
    imp.issue("IMAGE_NEEDS_UPLOAD", "warning", "This image must be uploaded to the asset library and attached before the page can ship.", path, url ? { url } : undefined);
    imp.pendingImages.push({ draft: d, url, alt });
  }
  const styles = perViewport((vp) => {
    const p = res.props[vp];
    const s: JsonObject = {};
    const centred = p.mxAuto || inh[vp].textAlign === "center";
    if (centred) s.align = "center";
    else if (inh[vp].textAlign === "end") s.align = "end";
    if (p.width) s.width = lenObj(p.width);
    if (p.maxWidth) s.maxWidth = lenObj(p.maxWidth);
    if (p.height) s.height = lenObj(p.height);
    if (p.objectFit) s.fit = p.objectFit;
    if (p.radius !== undefined) s.radius = box(p.radius, p.radius, p.radius, p.radius);
    return s;
  });
  applyViewports(imp, d, styles, path);
  applyWidgetMargin(d, res.props);
  // A percentage-width image needs the widget itself to hold the full width. Elementor column containers wrap on mobile,
  // and a wrapped flex item is sized from the image's natural width, so a small image stretched by `width: 100%` would
  // overflow its box and overlap the next section (measured on a pushed page at 390px).
  const dw = (d.node.style as { width?: { unit?: string } }).width;
  if (dw && dw.unit === "%") d.node.advanced = { ...(d.node.advanced ?? {}), width: { value: 100, unit: "%" } };
  void el;
  return d;
}

function makeContainer(imp: Importer, el: HTMLElement, res: ReturnType<Importer["resolve"]>, path: string, root: boolean): Draft | null {
  const d = imp.create("container");
  if (!d) return null;
  const tag = tagOf(el);
  d.node.content = HTML_TAGS.has(tag) ? { htmlTag: tag } : {};
  const dp = res.props.desktop;
  const boxed = Boolean(dp.mxAuto && dp.maxWidth && dp.maxWidth.unit !== "%");
  const margins = marginsOf(res.props);
  const styles = perViewport((vp) => {
    const s = containerStyle(res.props[vp], boxed);
    const mg = margins[vp];
    if (mg) s.margin = mg;
    return s;
  });
  applyViewports(imp, d, styles, path);
  boxInfo.set(d, { props: res.props, styles, path });
  imp.setColor(d.node, "style", "background", dp.background);
  imp.setColor(d.node, "style", "borderColor", borderOf(dp).borderColor);
  if (!root && Object.keys(d.node.content).length === 0) delete d.node.content.htmlTag;
  return d;
}

/** Looks like a button when it has a fill or a border plus padding or rounding. */
function looksLikeButton(p: ResolvedProps): boolean {
  const hasFill = p.background !== undefined && p.background !== "#00000000";
  const hasBorder = (p.borderWidth ?? 0) > 0;
  const hasBox = Boolean(p.paddingTop || p.paddingBottom || p.paddingLeft || p.paddingRight || (p.radius ?? 0) > 0);
  return (hasFill || hasBorder) && hasBox;
}

function convertChildren(imp: Importer, el: HTMLElement, path: string, inh: Inherit, depth: number): Draft[] {
  const out: Draft[] = [];
  let run: HtmlNode[] = [];
  const flush = (): void => {
    if (run.length === 0) return;
    const plain = cleanPlain(run.map(plainText).join(""));
    if (plain.length > 0) {
      const t = makeText(imp, run, null, inh, path, plain);
      if (t) out.push(t);
    }
    run = [];
  };
  let idx = 0;
  const counts: Record<string, number> = {};
  for (const c of el.childNodes) {
    if (c.nodeType === NodeType.TEXT_NODE) {
      if (!blankText(c)) run.push(c);
      continue;
    }
    if (!isElement(c)) continue;
    const t = tagOf(c);
    if (INLINE_TAGS.has(t) && t !== "br" && inlineOnly(c, false) && c.getAttribute("class") === undefined && c.getAttribute("style") === undefined) {
      run.push(c);
      continue;
    }
    if (t === "br") {
      if (run.length > 0) run.push(c);
      continue;
    }
    flush();
    const n = counts[t] ?? 0;
    counts[t] = n + 1;
    idx++;
    out.push(...convertElement(imp, c, `${path}/${t}[${n}]`, inh, depth));
  }
  flush();
  return out;
}

function convertElement(imp: Importer, el: HTMLElement, path: string, inh: Inherit, depth: number): Draft[] {
  const tag = tagOf(el);
  imp.stats.elementsSeen++;

  if (tag === "script") {
    imp.stats.skippedElements++;
    imp.issue("CODE_BLOCK_DROPPED", "warning", "An executable code block was removed.", path);
    return [];
  }
  if (tag === "style") {
    imp.stats.skippedElements++;
    imp.issue("STYLE_BLOCK_IGNORED", "info", "A style block was ignored (only Tailwind classes are read).", path);
    return [];
  }
  if (SILENT_SKIP.has(tag)) return [];
  if (tag === "html" || tag === "body") return convertChildren(imp, el, path, inh, depth);
  const skipCode = Object.prototype.hasOwnProperty.call(SKIP_CODES, tag) ? SKIP_CODES[tag] : undefined;
  if (skipCode) {
    imp.stats.skippedElements++;
    imp.issue(skipCode, "warning", `A <${tag}> element is not supported and was skipped.`, path);
    return [];
  }

  const attrs = attrsOf(el);
  const isHeading = HEADING_RE.exec(tag);
  const isBlock = BLOCK_TAGS.has(tag);
  const isTextTag = tag === "p" || INLINE_TAGS.has(tag);
  if (!isHeading && !isBlock && !isTextTag && tag !== "img" && tag !== "button" && tag !== "a") {
    imp.stats.skippedElements++;
    imp.issue("SKIPPED_ELEMENT", "warning", `A <${tag}> element is not supported and was skipped.`, path);
    return [];
  }

  const res = imp.resolve(el, attrs, path);

  if (tag === "img") {
    const d = makeImage(imp, el, attrs, res, inh, path);
    return d ? [d] : [];
  }
  if (isHeading) {
    const d = makeHeading(imp, el, Number(isHeading[1]), res, inh, path);
    return d ? [d] : [];
  }
  if (tag === "button") {
    const d = makeButton(imp, el, attrs, res, inh, path);
    return d ? [d] : [];
  }
  if (tag === "a") {
    const hasBlock = el.childNodes.some((c) => isElement(c) && !INLINE_TAGS.has(tagOf(c)) && tagOf(c) !== "br");
    if (!hasBlock && looksLikeButton(res.props.desktop)) {
      const d = makeButton(imp, el, attrs, res, inh, path);
      return d ? [d] : [];
    }
    if (!hasBlock) {
      const plain = cleanPlain(plainText(el));
      if (plain === "") return [];
      const d = makeText(imp, [el], res, inh, path, plain);
      return d ? [d] : [];
    }
    if (attrs.href !== undefined) imp.issue("LINK_ON_CONTAINER_DROPPED", "info", "A link around block content was dropped (links are kept on text and buttons only).", path);
    // falls through: the anchor is treated as a plain container
  }

  const textLeaf = tag === "p" || (tag !== "a" && inlineOnly(el, hasDirectText(el)) && hasAnyText(el) && (isTextTag || hasDirectText(el)));
  if (textLeaf) {
    const plain = cleanPlain(plainText(el));
    if (plain === "") return [];
    if (!hasDecor(res.props.desktop) || depth + 1 > imp.maxDepth) {
      const t = makeText(imp, el.childNodes, res, inh, path, plain);
      return t ? [t] : [];
    }
    // Styled box around text: container (box styles) + text child.
    const box = makeContainer(imp, el, res, path, false);
    if (!box) return [];
    const childInh = nextInherit(inh, res.props);
    const t = makeText(imp, el.childNodes, null, childInh, path, plain);
    if (t) box.children.push(t);
    return [box];
  }

  // Container.
  if (depth > imp.maxDepth - 1) {
    imp.issue("DEPTH_FLATTENED", "info", "Nesting deeper than the tree allows was flattened into its parent.", path);
    return convertChildren(imp, el, path, nextInherit(inh, res.props), depth);
  }
  const container = makeContainer(imp, el, res, path, false);
  if (!container) return [];
  container.children = convertChildren(imp, el, path, nextInherit(inh, res.props), depth + 1);
  applyShrinkWrap(imp, res.props, container.children);
  return finishContainer(imp, container, path, false);
}

const cssDirection = (p: ResolvedProps): string => p.direction ?? (p.flex ? "row" : "column");

/**
 * A child of a centred (or end-aligned) column shrinks to its content in the browser and sits centred. Every Elementor
 * container is full width, so the child's own content is aligned instead: justify for a row child, alignItems for a column child.
 */
function applyShrinkWrap(imp: Importer, parentProps: Record<Viewport, ResolvedProps>, children: Draft[]): void {
  for (const child of children) {
    if (child.node.type !== "container") continue;
    const info = boxInfo.get(child);
    if (!info) continue;
    let changed = false;
    for (const vp of VIEWPORTS) {
      const pp = parentProps[vp];
      const side = pp.alignItems;
      if ((side !== "center" && side !== "end") || cssDirection(pp) !== "column") continue;
      const cp = info.props[vp];
      if (cp.width || cp.maxWidth) continue;
      const cs = info.styles[vp];
      const prop = cssDirection(cp).startsWith("row") ? "justify" : "alignItems";
      if (cs[prop] !== undefined || cp[prop] !== undefined) continue;
      cs[prop] = side;
      changed = true;
    }
    if (!changed) continue;
    applyViewports(imp, child, info.styles, info.path);
    if (VIEWPORTS.some((vp) => info.props[vp].background || (info.props[vp].borderWidth ?? 0) > 0)) {
      imp.issue("SHRINK_WRAP_APPROXIMATED", "info", "A filled or bordered block that shrinks to its content inside a centred column was imported at full width with its content centred.", info.path);
    }
  }
}

function finishContainer(imp: Importer, c: Draft, path: string, root: boolean): Draft[] {
  if (c.children.length === 0) {
    if (root) return [c];
    imp.issue("EMPTY_ELEMENT", "info", "An empty block was dropped.", path);
    imp.nodeCount--;
    imp.stats.byType.container = (imp.stats.byType.container ?? 1) - 1;
    return [];
  }
  if (c.children.length > TREE_LIMITS.maxChildren) {
    imp.issue("TOO_MANY_CHILDREN", "warning", `A block with more than ${TREE_LIMITS.maxChildren} children was cut.`, path);
    c.children = c.children.slice(0, TREE_LIMITS.maxChildren);
  }
  if (!root && c.children.length === 1 && isPlain(c)) {
    imp.nodeCount--;
    imp.stats.byType.container = (imp.stats.byType.container ?? 1) - 1;
    return [c.children[0] as Draft];
  }
  return [c];
}

// ───────────────────────────── public API ─────────────────────────────

function emptyResult(imp: Importer): StitchImportResult {
  return { nodes: [], issues: imp.issues, stats: imp.stats, idMap: {}, plannedIds: [], pendingImages: [] };
}

function countDraft(d: Draft): number {
  return 1 + d.children.reduce((n, c) => n + countDraft(c), 0);
}

function depthOf(d: Draft): number {
  return 1 + d.children.reduce((m, c) => Math.max(m, depthOf(c)), 0);
}

/**
 * Converts a Stitch HTML export into one new top-level container (a section) as a NewNode subtree.
 * Raw colours: the tree accepts any #RRGGBB(AA) literal (it only warns W-044 when the colour is not in the palette), so a
 * colour that equals a project colour token becomes that token and every other colour stays a raw hex value.
 */
export function importStitchHtml(html: string, ctx: StitchImportContext): StitchImportResult {
  const imp = new Importer(ctx);
  if (typeof html !== "string" || html.trim() === "") {
    imp.issue("EMPTY_INPUT", "error", "The file is empty.", "");
    return emptyResult(imp);
  }
  if (html.length > MAX_HTML_BYTES) {
    imp.issue("HTML_TOO_LARGE", "error", `The file is larger than ${MAX_HTML_BYTES} bytes and was not read.`, "");
    return emptyResult(imp);
  }
  let root: HTMLElement;
  try {
    root = parse(html);
  } catch {
    imp.issue("HTML_UNREADABLE", "error", "The file could not be parsed as HTML.", "");
    return emptyResult(imp);
  }
  imp.customColors = extractCustomColors(root.querySelectorAll("script").map((s) => s.text));
  const body = root.querySelector("body") ?? root;

  const wrapper: Draft | null = imp.create("container");
  if (!wrapper) return emptyResult(imp);
  wrapper.node.content = { htmlTag: "section" };
  wrapper.node.style = { contentWidth: "full", direction: "column" };
  wrapper.children = convertChildren(imp, body, "body", NO_INHERIT(), 2 + Math.max(0, ctx.baseDepth ?? 0) - Math.max(0, ctx.baseDepth ?? 0));
  let top: Draft | null = wrapper;
  const only = wrapper.children.length === 1 ? (wrapper.children[0] as Draft) : null;
  if (only && only.node.type === "container") {
    top = only;
    imp.nodeCount--;
    imp.stats.byType.container = (imp.stats.byType.container ?? 1) - 1;
  }
  if (!top || top.children.length === 0) {
    imp.issue("NO_CONTENT", "warning", "No supported content was found in the file.", "");
    return emptyResult(imp);
  }
  if (top === wrapper) wrapper.node.content = {};
  if (!top.node.content?.htmlTag) top.node.content = { htmlTag: "section" };

  // Ids and temp ids in pre-order.
  const order: Draft[] = [];
  const visit = (d: Draft): void => {
    order.push(d);
    d.children.forEach(visit);
  };
  visit(top);
  const planned = planIds(order.length, ctx.existingIds, ctx.idSeed);
  const idMap: Record<string, NodeId> = {};
  const tempOf = new Map<Draft, string>();
  order.forEach((d, i) => {
    const temp = `${TEMP_PREFIX}${i + 1}`;
    tempOf.set(d, temp);
    idMap[temp] = planned[i] as NodeId;
  });
  const toNode = (d: Draft): StitchNewNode => ({ tempId: tempOf.get(d) as string, node: d.node, children: d.children.map(toNode) });
  const tree = toNode(top);

  if (imp.rawColors.size > 0) {
    const list = Array.from(imp.rawColors).sort();
    imp.issue("COLOR_NOT_IN_TOKENS", "info", `${list.length} colour(s) are not project colour tokens and were kept as raw values: ${list.slice(0, 12).join(", ")}${list.length > 12 ? " ..." : ""}`, "");
  }

  imp.stats.nodesCreated = countDraft(top);
  imp.stats.maxDepth = depthOf(top);
  return {
    nodes: [tree],
    issues: imp.issues,
    stats: imp.stats,
    idMap,
    plannedIds: planned,
    pendingImages: imp.pendingImages.map((p) => ({ tempId: tempOf.get(p.draft) as string, url: p.url, alt: p.alt })),
  };
}

/**
 * One validated-by-applyPatch insert per node, parents before children. Actor "import": unsafe text is removed (W-051)
 * instead of rejected. Pass `generateId: stitchIdGenerator(result.plannedIds)` to applyPatch to use the planned ids.
 */
export function buildStitchPatch(currentDoc: WbDocument, result: StitchImportResult, opts: StitchPatchOptions): WbPatch {
  const top = result.nodes[0];
  if (!top) throw new Error("buildStitchPatch: the import produced no nodes");
  const ops: PatchOp[] = [];
  const visit = (n: StitchNewNode, parent: string | null, index: number): void => {
    ops.push({ op: "insert", tempId: n.tempId, parentId: parent, index, node: n.node });
    n.children.forEach((c, i) => visit(c, n.tempId, i));
  };
  visit(top, opts.parentId, opts.index);
  if (ops.length > MAX_PATCH_OPS) throw new Error(`buildStitchPatch: ${ops.length} operations exceed the patch limit of ${MAX_PATCH_OPS}`);
  return {
    pageId: currentDoc.pageId,
    baseRevision: currentDoc.revision,
    origin: "import",
    reason: (opts.reason ?? "Import from Google Stitch HTML").slice(0, 200),
    ops,
  };
}
