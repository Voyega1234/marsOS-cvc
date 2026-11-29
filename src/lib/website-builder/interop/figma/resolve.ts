/**
 * Tree <-> flat Figma props. `resolveProps` reads a node at one breakpoint (responsive overrides cascade
 * desktop -> tablet -> mobile, tokens resolved to values). `writeProp` is its inverse: it changes one flat
 * prop on a (cloned) node and reports whether the tree can take it.
 */
import type { ResolvedDesignSystem, ResolvedTypography } from "../../elementor/types";
import { fieldTable, getEntry, getField } from "../../tree/catalogue";
import { hasOwn, isRecord } from "../../tree/guards";
import type { JsonObject, WbNodeInput } from "../../tree/types";
import type { Bp, FigmaNodeMeta, FigmaProps, FigmaPropKey } from "./exchange-types";
import { normHex, roundNum } from "./hash";

type Section = "content" | "style" | "advanced";
type ColorProp = "color" | "background" | "borderColor";

interface TypeInfo {
  layout?: true;
  padding?: Section;
  radius?: true;
  border?: true;
  colors?: Partial<Record<ColorProp, string>>;
  typo?: string;
  align?: string;
  text?: { key: string; kind: "direct" | "html" };
  description?: string;
  size?: "container" | "image" | "spacer";
}

/** Catalogue types that have a Figma meaning. Every other type is an opaque placeholder. */
export const FIGMA_TYPES: Readonly<Record<string, TypeInfo>> = {
  container: { layout: true, padding: "style", radius: true, border: true, colors: { background: "background", borderColor: "borderColor" }, size: "container" },
  heading: { padding: "advanced", colors: { color: "color" }, typo: "typography", align: "align", text: { key: "text", kind: "direct" } },
  text: { padding: "advanced", colors: { color: "color" }, typo: "typography", align: "align", text: { key: "html", kind: "html" } },
  image: { padding: "advanced", radius: true, size: "image" },
  button: {
    padding: "style", radius: true, border: true, colors: { color: "textColor", background: "background", borderColor: "borderColor" },
    typo: "typography", text: { key: "text", kind: "direct" },
  },
  "icon-box": { padding: "advanced", colors: { color: "titleColor" }, typo: "titleTypography", align: "textAlign", text: { key: "title", kind: "direct" }, description: "description" },
  spacer: { size: "spacer" },
};

/** Processing order of props (also the key order of exported props). direction comes before gap, widthMode before width. */
export const PROP_ORDER: readonly FigmaPropKey[] = [
  "visible", "direction", "justify", "align", "gap", "wrap",
  "paddingTop", "paddingRight", "paddingBottom", "paddingLeft",
  "widthMode", "heightMode", "width", "height", "minHeight",
  "background", "backgroundToken", "borderColor", "borderColorToken", "borderWidth", "radius", "opacity",
  "text", "description", "fontFamily", "fontSize", "fontWeight", "lineHeight", "letterSpacing", "textAlign",
  "typographyToken", "color", "colorToken",
];
export const isTokenKey = (key: string): boolean => /Token$/.test(key);

export function orderProps(props: FigmaProps): FigmaProps {
  const src = props as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of PROP_ORDER) {
    const v = src[key];
    if (v === undefined) continue;
    out[key] = typeof v === "number" ? roundNum(v) : v;
  }
  return out as FigmaProps;
}

// ---------- tree access ----------

const CHAIN: Record<Bp, Bp[]> = { desktop: ["desktop"], tablet: ["tablet", "desktop"], mobile: ["mobile", "tablet", "desktop"] };
const PAD_SIDES = ["Top", "Right", "Bottom", "Left"] as const;
const TREE_SIDES = ["top", "right", "bottom", "left"] as const;

const pathOf = (bp: Bp, section: Section, key: string): string => (bp === "desktop" ? `${section}.${key}` : `responsive.${bp}.${section}.${key}`);

function bagOf(node: WbNodeInput, bp: Bp, section: Section, create = false): JsonObject | undefined {
  if (bp === "desktop") return node[section];
  let dev = node.responsive[bp];
  if (!dev) {
    if (!create) return undefined;
    dev = {};
    node.responsive[bp] = dev;
  }
  let bag = dev[section];
  if (!bag) {
    if (!create) return undefined;
    bag = {};
    dev[section] = bag;
  }
  return bag;
}

function isResponsiveField(node: WbNodeInput, section: Section, key: string): boolean {
  const entry = getEntry(node.type);
  const spec = entry ? getField(fieldTable(entry, section), key) : undefined;
  return !!(spec && spec.r);
}

interface Eff {
  value?: unknown;
  tokenId?: string;
}

/** Effective literal or token at a breakpoint (mobile inherits tablet inherits desktop, for R fields). */
function eff(node: WbNodeInput, bp: Bp, section: Section, key: string): Eff {
  const chain = isResponsiveField(node, section, key) ? CHAIN[bp] : (["desktop"] as Bp[]);
  for (const b of chain) {
    const bag = bagOf(node, b, section);
    if (bag && hasOwn(bag, key) && bag[key] !== undefined) return { value: bag[key] };
    const t = node.tokens[pathOf(b, section, key)];
    if (typeof t === "string") return { tokenId: t };
  }
  return {};
}

function setLiteral(node: WbNodeInput, bp: Bp, section: Section, key: string, value: unknown): void {
  (bagOf(node, bp, section, true) as JsonObject)[key] = value;
  delete node.tokens[pathOf(bp, section, key)];
}

function clearLiteral(node: WbNodeInput, bp: Bp, section: Section, key: string): void {
  const bag = bagOf(node, bp, section);
  if (bag) delete bag[key];
  delete node.tokens[pathOf(bp, section, key)];
}

const px = (l: unknown): number | undefined => (isRecord(l) && l.unit === "px" && typeof l.value === "number" ? l.value : undefined);
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

// ---------- text helpers ----------

const ENTITIES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&nbsp;": " " };
export function plainText(html: string): string {
  const withBreaks = html.replace(/<\/p>\s*/gi, "\n").replace(/<br\s*\/?>/gi, "\n");
  const stripped = withBreaks.replace(/<[^>]*>/g, "");
  return stripped.replace(/&(?:amp|lt|gt|quot|#39|nbsp);/g, (m) => ENTITIES[m] ?? m).replace(/\n+$/, "");
}
const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const SIMPLE_HTML = /^(?:\s*<p>[^<&]*<\/p>)+\s*$/;
const isSimpleText = (s: string): boolean => !/[<&]/.test(s);

// ---------- typography ----------

type TypoObj = Record<string, unknown>;
const TYPO_BASE_KEYS = ["fontFamily", "fontWeight", "fontSize", "lineHeight", "letterSpacing", "textTransform", "fontStyle"] as const;

function typoFromResolved(rt: ResolvedTypography): TypoObj {
  const out: TypoObj = {};
  const src = rt as unknown as Record<string, unknown>;
  for (const k of TYPO_BASE_KEYS) if (src[k] !== undefined) out[k] = JSON.parse(JSON.stringify(src[k])) as unknown;
  return out;
}

/** Typography of a style key at a breakpoint: token base, token's tablet/mobile sizes, then literal overrides. */
function readTypo(node: WbNodeInput, bp: Bp, key: string, ds: ResolvedDesignSystem): TypoObj {
  const out: TypoObj = {};
  let desktopRT: ResolvedTypography | undefined;
  for (const b of CHAIN[bp].slice().reverse()) {
    if (b !== "desktop" && desktopRT) {
      const rt = desktopRT as unknown as Record<string, unknown>;
      const dev = b === "tablet" ? "Tablet" : "Mobile";
      if (rt[`fontSize${dev}`] !== undefined) out.fontSize = rt[`fontSize${dev}`];
      if (rt[`lineHeight${dev}`] !== undefined) out.lineHeight = rt[`lineHeight${dev}`];
    }
    const lit = bagOf(node, b, "style")?.[key];
    const tid = node.tokens[pathOf(b, "style", key)];
    if (isRecord(lit)) Object.assign(out, lit);
    else if (typeof tid === "string") {
      const rt = hasOwn(ds.typography, tid) ? ds.typography[tid] : undefined;
      if (rt) {
        Object.assign(out, typoFromResolved(rt));
        if (b === "desktop") desktopRT = rt;
      }
    }
  }
  return out;
}

function fontSizePx(t: TypoObj): number | undefined {
  const l = t.fontSize;
  if (!isRecord(l) || typeof l.value !== "number") return undefined;
  return l.unit === "px" ? l.value : l.unit === "rem" ? l.value * 16 : undefined;
}

function relLen(l: unknown, fs: number | undefined): number | undefined {
  if (!isRecord(l) || typeof l.value !== "number") return undefined;
  if (l.unit === "px") return l.value;
  if (l.unit === "rem") return l.value * 16;
  if (l.unit === "em" && fs !== undefined) return l.value * fs;
  return undefined;
}

// ---------- reading ----------

function directionOf(node: WbNodeInput, bp: Bp): "row" | "column" {
  const v = str(eff(node, bp, "style", "direction").value);
  return v === "row" || v === "row-reverse" ? "row" : "column";
}

function readBox(node: WbNodeInput, bp: Bp, section: Section, key: string, ds: ResolvedDesignSystem): number[] | null {
  const e = eff(node, bp, section, key);
  if (e.tokenId) {
    const s = hasOwn(ds.spacing, e.tokenId) ? ds.spacing[e.tokenId] : undefined;
    if (!s || (s.unit !== undefined && s.unit !== "px")) return null;
    return [s.value, s.value, s.value, s.value];
  }
  if (e.value === undefined) return [0, 0, 0, 0];
  const v = e.value;
  if (!isRecord(v) || (v.unit !== undefined && v.unit !== "px")) return null;
  const nums = TREE_SIDES.map((s) => v[s]);
  return nums.every((n) => typeof n === "number") ? (nums as number[]) : null;
}

function colorOf(node: WbNodeInput, key: string, ds: ResolvedDesignSystem): { value?: string; token?: string } {
  const e = eff(node, "desktop", "style", key);
  if (e.tokenId) {
    const v = hasOwn(ds.colors, e.tokenId) ? ds.colors[e.tokenId] : undefined;
    return v ? { value: normHex(v), token: e.tokenId } : { token: e.tokenId };
  }
  const lit = str(e.value);
  return lit ? { value: normHex(lit) } : {};
}

function readSize(node: WbNodeInput, bp: Bp, kind: "container" | "image" | "spacer", p: FigmaProps): void {
  const width = eff(node, bp, "style", "width").value;
  const height = eff(node, bp, "style", "height").value;
  const wpx = px(width);
  const isPct = isRecord(width) && width.unit === "%";
  if (kind === "container") {
    if (wpx !== undefined) {
      p.widthMode = "fixed";
      p.width = wpx;
    } else p.widthMode = "fill";
    p.heightMode = "hug";
    const mh = eff(node, bp, "style", "minHeight").value;
    if (mh === undefined) p.minHeight = 0;
    else if (px(mh) !== undefined) p.minHeight = px(mh);
  } else if (kind === "image") {
    if (wpx !== undefined) {
      p.widthMode = "fixed";
      p.width = wpx;
    } else p.widthMode = isPct ? "fill" : "hug";
    const hpx = px(height);
    if (hpx !== undefined) {
      p.heightMode = "fixed";
      p.height = hpx;
    } else p.heightMode = "hug";
  } else {
    p.widthMode = "fill";
    p.heightMode = "fixed";
    p.height = height === undefined ? 20 : px(height);
  }
}

export interface ResolvedNode {
  props: FigmaProps;
  meta?: FigmaNodeMeta;
  opaque: boolean;
  name: string;
}

export function resolveProps(node: WbNodeInput, bp: Bp, ds: ResolvedDesignSystem): ResolvedNode {
  const info = hasOwn(FIGMA_TYPES, node.type) ? FIGMA_TYPES[node.type] : undefined;
  if (!info) return { props: {}, opaque: true, name: node.type };
  const p: FigmaProps = { visible: node.responsive.hidden?.[bp] !== true };

  if (info.layout) {
    p.direction = directionOf(node, bp);
    const j = str(eff(node, bp, "style", "justify").value) ?? "start";
    p.justify = j === "space-around" || j === "space-evenly" ? "space-between" : (j as FigmaProps["justify"]);
    p.align = (str(eff(node, bp, "style", "alignItems").value) ?? "stretch") as FigmaProps["align"];
    const g = eff(node, bp, "style", "gap");
    if (g.tokenId) {
      const s = hasOwn(ds.spacing, g.tokenId) ? ds.spacing[g.tokenId] : undefined;
      if (s && (s.unit === undefined || s.unit === "px")) p.gap = s.value;
    } else if (g.value === undefined) p.gap = 0;
    else if (isRecord(g.value) && (g.value.unit === undefined || g.value.unit === "px")) {
      const n = p.direction === "row" ? g.value.column : g.value.row;
      if (typeof n === "number") p.gap = n;
    }
    p.wrap = str(eff(node, bp, "style", "wrap").value) === "wrap";
  }
  if (info.padding) {
    const box = readBox(node, bp, info.padding, "padding", ds);
    if (box) PAD_SIDES.forEach((s, i) => ((p as Record<string, unknown>)[`padding${s}`] = box[i]));
  }
  if (info.size) readSize(node, bp, info.size, p);
  if (info.radius) {
    const box = readBox(node, bp, "style", "radius", ds);
    if (box && box.every((n) => n === box[0])) p.radius = box[0];
  }
  if (info.colors) {
    for (const prop of ["background", "borderColor", "color"] as ColorProp[]) {
      const key = info.colors[prop];
      if (!key) continue;
      const c = colorOf(node, key, ds);
      const rec = p as Record<string, unknown>;
      if (c.value) rec[prop] = c.value;
      if (c.token) rec[`${prop}Token`] = c.token;
    }
  }
  if (info.border) {
    const b = node.style.border;
    if (!isRecord(b)) p.borderWidth = 0;
    else if (typeof b.width === "number") p.borderWidth = b.width;
    else if (isRecord(b.width) && TREE_SIDES.every((s) => (b.width as JsonObject)[s] === (b.width as JsonObject).top) && typeof b.width.top === "number") p.borderWidth = b.width.top;
  }
  let name = node.type;
  const meta: FigmaNodeMeta = {};
  if (info.text) {
    const raw = str(node.content[info.text.key]) ?? "";
    p.text = info.text.kind === "html" ? plainText(raw) : isSimpleText(raw) ? raw : plainText(raw);
  }
  if (info.description) p.description = plainText(str(node.content[info.description]) ?? "");
  if (info.align) p.textAlign = (str(eff(node, bp, "style", info.align).value) ?? "start") as FigmaProps["textAlign"];
  if (info.typo) {
    const t = readTypo(node, bp, info.typo, ds);
    const fs = fontSizePx(t);
    if (str(t.fontFamily)) p.fontFamily = str(t.fontFamily);
    if (typeof t.fontWeight === "number") p.fontWeight = t.fontWeight;
    if (fs !== undefined) p.fontSize = fs;
    const lh = relLen(t.lineHeight, fs);
    if (lh !== undefined) p.lineHeight = lh;
    const ls = relLen(t.letterSpacing, fs);
    if (ls !== undefined) p.letterSpacing = ls;
    const tok = node.tokens[`style.${info.typo}`];
    if (typeof tok === "string") p.typographyToken = tok;
  }

  const plain = (s: unknown): string => plainText(str(s) ?? "").slice(0, 40);
  if (node.type === "container") name = str(node.content.htmlTag) ?? "div";
  else if (node.type === "heading") {
    const tag = str(node.content.tag) ?? "h2";
    meta.tag = tag;
    name = `${tag.toUpperCase()}: ${plain(node.content.text)}`;
  } else if (node.type === "text") name = `Text: ${plain(node.content.html)}`;
  else if (node.type === "button") name = `Button: ${plain(node.content.text)}`;
  else if (node.type === "icon-box") {
    name = `Icon box: ${plain(node.content.title)}`;
    const icon = node.content.icon;
    if (isRecord(icon) && typeof icon.value === "string") meta.icon = icon.value;
    meta.tag = str(node.content.titleTag) ?? "h3";
  } else if (node.type === "image") {
    name = "Image";
    const ref = node.assets["content.image"];
    if (ref) {
      meta.assetId = ref.assetId;
      if (ref.alt !== undefined) meta.alt = ref.alt;
    }
  } else if (node.type === "spacer") name = "Spacer";
  const hasMeta = Object.keys(meta).length > 0;
  return { props: orderProps(p), ...(hasMeta ? { meta } : {}), opaque: false, name };
}

// ---------- writing ----------

export type WriteResult = { ok: true; note?: string; flag?: string } | { ok: false; reason: string };
const OK: WriteResult = { ok: true };
const no = (reason: string): WriteResult => ({ ok: false, reason });

/** Colour value -> design token id with the same value. Prefers the hinted id, then the node's current token. */
export function tokenForColor(hex: string, ds: ResolvedDesignSystem, prefer: (string | undefined)[]): string | undefined {
  const want = normHex(hex);
  for (const id of prefer) if (id && hasOwn(ds.colors, id) && normHex(ds.colors[id] as string) === want) return id;
  return Object.keys(ds.colors).sort().find((id) => normHex(ds.colors[id] as string) === want);
}

function writeColor(work: WbNodeInput, bp: Bp, key: string, value: unknown, ds: ResolvedDesignSystem, hint?: string): WriteResult {
  if (bp !== "desktop") return no("NOT_RESPONSIVE");
  if (typeof value !== "string" || !/^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/.test(normHex(value))) return no("BAD_VALUE");
  const hex = normHex(value);
  const cur = node_token(work, key);
  const id = tokenForColor(hex, ds, [hint, cur]);
  if (id) {
    work.tokens[`style.${key}`] = id;
    delete work.style[key];
    return OK;
  }
  work.style[key] = hex.toUpperCase();
  delete work.tokens[`style.${key}`];
  return { ok: true, flag: "COLOR_NOT_TOKEN" };
}
const node_token = (n: WbNodeInput, key: string): string | undefined => {
  const t = n.tokens[`style.${key}`];
  return typeof t === "string" ? t : undefined;
};

function writeBox(work: WbNodeInput, bp: Bp, section: Section, key: string, ds: ResolvedDesignSystem, change: (b: number[]) => void): WriteResult {
  const box = readBox(work, bp, section, key, ds);
  if (!box) return no("UNIT_NOT_PX");
  change(box);
  setLiteral(work, bp, section, key, { top: box[0], right: box[1], bottom: box[2], left: box[3] });
  return OK;
}

const isNum = (v: unknown, min = 0): v is number => typeof v === "number" && isFinite(v) && v >= min;

function writeTypo(work: WbNodeInput, bp: Bp, key: string, prop: FigmaPropKey, value: unknown, ds: ResolvedDesignSystem): WriteResult {
  let next: unknown;
  if (prop === "fontFamily") {
    if (typeof value !== "string" || value.length === 0) return no("BAD_VALUE");
    next = value;
  } else if (prop === "fontWeight") {
    if (typeof value !== "number" || !Number.isInteger(value) || value < 100 || value > 900 || value % 100 !== 0) return no("BAD_VALUE");
    next = value;
  } else {
    const min = prop === "fontSize" ? 1 : prop === "lineHeight" ? 0.1 : -100;
    if (typeof value !== "number" || !isFinite(value) || value < min) return no("BAD_VALUE");
    next = { value: roundNum(value as number), unit: "px" };
  }
  let note: string | undefined;
  let obj: TypoObj;
  if (bp === "desktop") {
    const e = eff(work, "desktop", "style", key);
    if (e.tokenId) {
      const rt = hasOwn(ds.typography, e.tokenId) ? ds.typography[e.tokenId] : undefined;
      if (!rt) return no("TOKEN_UNKNOWN");
      obj = typoFromResolved(rt);
      note = "TOKEN_DETACH";
      // keep the token's tablet/mobile sizes alive as overrides
      const rec = rt as unknown as Record<string, unknown>;
      for (const dev of ["tablet", "mobile"] as const) {
        const D = dev === "tablet" ? "Tablet" : "Mobile";
        const existing = bagOf(work, dev, "style")?.[key];
        const add: TypoObj = isRecord(existing) ? { ...existing } : {};
        let touched = false;
        for (const k of ["fontSize", "lineHeight"]) {
          if (rec[`${k}${D}`] !== undefined && add[k] === undefined) {
            add[k] = JSON.parse(JSON.stringify(rec[`${k}${D}`])) as unknown;
            touched = true;
          }
        }
        if (touched) (bagOf(work, dev, "style", true) as JsonObject)[key] = add;
      }
    } else obj = isRecord(e.value) ? { ...e.value } : {};
    obj[prop] = next;
    setLiteral(work, "desktop", "style", key, obj);
  } else {
    const existing = bagOf(work, bp, "style")?.[key];
    obj = isRecord(existing) ? { ...existing } : {};
    obj[prop] = next;
    setLiteral(work, bp, "style", key, obj);
  }
  return { ok: true, ...(note ? { note } : {}), ...(prop === "fontFamily" ? { flag: "FONT_FAMILY" } : {}) };
}

function writeText(work: WbNodeInput, info: TypeInfo, value: unknown): WriteResult {
  if (typeof value !== "string") return no("BAD_VALUE");
  const t = info.text as NonNullable<TypeInfo["text"]>;
  const cur = str(work.content[t.key]) ?? "";
  if (t.kind === "html") {
    if (cur !== "" && !SIMPLE_HTML.test(cur)) return no("RICH_TEXT_LOSSY");
    work.content[t.key] = value.split("\n").map((l) => `<p>${esc(l)}</p>`).join("");
  } else {
    if (!isSimpleText(cur)) return no("RICH_TEXT_LOSSY");
    work.content[t.key] = value;
  }
  return OK;
}

/**
 * Applies one flat prop to `work` (already a private clone). `figma` is the full prop set read from Figma
 * for the same node/breakpoint (needed for sizing modes and token hints).
 */
export function writeProp(work: WbNodeInput, bp: Bp, prop: FigmaPropKey, value: unknown, ds: ResolvedDesignSystem, figma: FigmaProps): WriteResult {
  const info = hasOwn(FIGMA_TYPES, work.type) ? FIGMA_TYPES[work.type] : undefined;
  if (!info) return no("OPAQUE_NODE");
  const p = prop as string;

  if (prop === "visible") {
    if (typeof value !== "boolean") return no("BAD_VALUE");
    const hidden = { ...work.responsive.hidden };
    if (value) delete hidden[bp];
    else hidden[bp] = true;
    if (Object.keys(hidden).length === 0) delete work.responsive.hidden;
    else work.responsive.hidden = hidden;
    return OK;
  }

  if (info.layout && (prop === "direction" || prop === "justify" || prop === "align" || prop === "wrap")) {
    const key = prop === "align" ? "alignItems" : p;
    if (prop === "wrap") {
      if (typeof value !== "boolean") return no("BAD_VALUE");
      setLiteral(work, bp, "style", "wrap", value ? "wrap" : "nowrap");
      return OK;
    }
    const allowed = prop === "direction" ? ["row", "column"] : prop === "justify" ? ["start", "center", "end", "space-between"] : ["start", "center", "end", "stretch"];
    if (typeof value !== "string" || allowed.indexOf(value) < 0) return no("BAD_VALUE");
    setLiteral(work, bp, "style", key, value);
    return OK;
  }
  if (info.layout && prop === "gap") {
    if (!isNum(value)) return no("BAD_VALUE");
    const e = eff(work, bp, "style", "gap");
    let base = { row: 0, column: 0 };
    let unit: unknown;
    if (e.tokenId) {
      const s = hasOwn(ds.spacing, e.tokenId) ? ds.spacing[e.tokenId] : undefined;
      if (!s || (s.unit !== undefined && s.unit !== "px")) return no("UNIT_NOT_PX");
      base = { row: s.value, column: s.value };
    } else if (isRecord(e.value)) {
      if (e.value.unit !== undefined && e.value.unit !== "px") return no("UNIT_NOT_PX");
      base = { row: Number(e.value.row ?? 0), column: Number(e.value.column ?? 0) };
      unit = e.value.unit;
    }
    base[directionOf(work, bp) === "row" ? "column" : "row"] = roundNum(value);
    setLiteral(work, bp, "style", "gap", unit === undefined ? base : { ...base, unit });
    return OK;
  }

  const side = PAD_SIDES.findIndex((s) => `padding${s}` === p);
  if (side >= 0) {
    if (!info.padding) return no("NO_TREE_FIELD");
    if (!isNum(value)) return no("BAD_VALUE");
    return writeBox(work, bp, info.padding, "padding", ds, (b) => {
      b[side] = roundNum(value);
    });
  }
  if (prop === "radius") {
    if (!info.radius) return no("NO_TREE_FIELD");
    if (!isNum(value)) return no("BAD_VALUE");
    return writeBox(work, bp, "style", "radius", ds, (b) => {
      b.fill(roundNum(value));
    });
  }

  if (prop === "widthMode" || prop === "width" || prop === "heightMode" || prop === "height" || prop === "minHeight") {
    return writeSize(work, bp, info, prop, value, figma);
  }

  if (prop === "background" || prop === "borderColor" || prop === "color") {
    const key = info.colors?.[prop];
    if (!key) return no("NO_TREE_FIELD");
    const hintKey = `${prop}Token` as "colorToken";
    return writeColor(work, bp, key, value, ds, figma[hintKey]);
  }
  if (prop === "borderWidth") {
    if (!info.border) return no("NO_TREE_FIELD");
    if (bp !== "desktop") return no("NOT_RESPONSIVE");
    if (!isNum(value)) return no("BAD_VALUE");
    if (value === 0) delete work.style.border;
    else {
      const cur = work.style.border;
      work.style.border = { ...(isRecord(cur) ? cur : { style: "solid" }), width: roundNum(value) };
    }
    return OK;
  }

  if (prop === "text") {
    if (!info.text) return no("NO_TREE_FIELD");
    if (bp !== "desktop") return no("NOT_RESPONSIVE");
    return writeText(work, info, value);
  }
  if (prop === "description") {
    if (!info.description) return no("NO_TREE_FIELD");
    if (bp !== "desktop") return no("NOT_RESPONSIVE");
    if (typeof value !== "string") return no("BAD_VALUE");
    if (!isSimpleText(str(work.content[info.description]) ?? "")) return no("RICH_TEXT_LOSSY");
    work.content[info.description] = value;
    return OK;
  }
  if (prop === "textAlign") {
    if (!info.align) return no("NO_TREE_FIELD");
    if (typeof value !== "string" || ["start", "center", "end", "justify"].indexOf(value) < 0) return no("BAD_VALUE");
    setLiteral(work, bp, "style", info.align, value);
    return OK;
  }
  if (prop === "fontFamily" || prop === "fontSize" || prop === "fontWeight" || prop === "lineHeight" || prop === "letterSpacing") {
    if (!info.typo) return no("NO_TREE_FIELD");
    return writeTypo(work, bp, info.typo, prop, value, ds);
  }
  return no("NO_TREE_FIELD"); // opacity, token keys, anything else
}

function writeSize(work: WbNodeInput, bp: Bp, info: TypeInfo, prop: FigmaPropKey, value: unknown, figma: FigmaProps): WriteResult {
  const kind = info.size;
  if (!kind) return no("NO_TREE_FIELD");
  const setPx = (key: string, v: unknown): WriteResult => {
    if (!isNum(v)) return no("BAD_VALUE");
    setLiteral(work, bp, "style", key, { value: roundNum(v), unit: "px" });
    return OK;
  };
  if (prop === "width") return kind === "spacer" ? no("NO_TREE_FIELD") : setPx("width", value);
  if (prop === "height") return kind === "container" ? no("NO_TREE_FIELD") : setPx("height", value);
  if (prop === "minHeight") {
    if (kind !== "container") return no("NO_TREE_FIELD");
    if (!isNum(value)) return no("BAD_VALUE");
    if (value === 0) clearLiteral(work, bp, "style", "minHeight");
    else return setPx("minHeight", value);
    return OK;
  }
  if (prop === "widthMode") {
    if (kind === "spacer") return no("NO_TREE_FIELD");
    if (value === "fixed") return setPx("width", figma.width);
    if (value === "fill") {
      if (kind === "image") setLiteral(work, bp, "style", "width", { value: 100, unit: "%" });
      else if (px(eff(work, bp, "style", "width").value) !== undefined) clearLiteral(work, bp, "style", "width");
      return OK;
    }
    if (value === "hug" && kind === "image") {
      clearLiteral(work, bp, "style", "width");
      return OK;
    }
    return no("NO_TREE_FIELD");
  }
  // heightMode
  if (kind === "image") {
    if (value === "fixed") return setPx("height", figma.height);
    if (value === "hug") {
      clearLiteral(work, bp, "style", "height");
      return OK;
    }
  }
  if (kind === "spacer" && value === "fixed") return OK;
  return no("NO_TREE_FIELD");
}
