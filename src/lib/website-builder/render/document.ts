/**
 * Preview renderer: canonical page tree -> HTML + CSS that lays out the way Elementor lays the pushed page out.
 * Pure: no React, no DOM, no Node APIs, no clock, no randomness (same input, same strings).
 *
 * The mapping follows elementor/emitters.ts field by field. The markup uses Elementor's own class vocabulary
 * and the stylesheet uses the same selectors with the same specificity, so every tie in the cascade resolves
 * the way it does on WordPress. Elementor's stylesheets are not bundled (GPL, version coupling): BASE_CSS is
 * written here and reduced to the six widgets and the flex container this module emits.
 *
 * Measured against Elementor 4.4.2 + Hello Elementor 3.5.2:
 *  - a container is driven by custom properties set on the element (`--flex-direction`, `--gap`, `--padding-top`...);
 *    a boxed container keeps its horizontal padding on the element and everything else on `.e-con-inner`
 *  - breakpoints: tablet max-width 1024px, mobile max-width 767px; container width and boxed width use
 *    min-width 768px (desktop value), 768-1024px (tablet value) and max-width 767px (mobile value)
 *  - widgets have no inner wrapper; a widget only gets a width when advanced.width is set
 *  - the kit (global colours, global typography, content width, widget spacing) becomes custom properties on
 *    `.wb-doc` plus the default widget rules Elementor writes into every page sheet
 *  - colours, borders, shadows, overflow, z-index and button size are desktop-only (same as the compiler)
 *
 * Known difference: icons are a Font Awesome glyph here and an inline SVG on WordPress (same 1em box).
 */
import type { ResolvedDesignSystem, ResolvedLength, ResolvedTypography } from "../elementor/types";
import { hasOwn, isRecord } from "../tree/guards";
import { isBundledIcon } from "../tree/icons-fa5";
import { sanitizeText } from "../tree/text";
import type { JsonObject, WbDocument, WbNode } from "../tree/types";
import { youtubeId } from "../tree/video";
import {
  cleanFontName,
  cssBox,
  cssColor,
  cssLength,
  cssNum,
  cssSized,
  esc,
  isGenericFamily,
  safeAssetUrl,
  safeHref,
  safeId,
  safeToken,
} from "./safe";

export interface RenderContext {
  ds: ResolvedDesignSystem;
  assetUrl(assetId: string): { url: string; alt?: string; width?: number; height?: number } | undefined;
  linkUrl(pageId: string): string | undefined;
  mode: "view" | "edit";
}

export interface RenderResult {
  html: string;
  css: string;
  fontFamilies: string[];
}

/** Internal result: also the weights per family (for the Google Fonts links) and icon usage. */
export interface RenderDetail extends RenderResult {
  fontWeights: Record<string, number[]>;
  usesIcons: boolean;
}

type Dev = "desktop" | "tablet" | "mobile";
/** Rule slots: the three devices plus the two media ranges Elementor uses for container widths. */
type Slot = Dev | "minTablet" | "tabletOnly";
type Section = "content" | "style" | "advanced";
const DEVS: readonly Dev[] = ["desktop", "tablet", "mobile"];

interface Decls {
  desktop: Record<string, string>;
  tablet: Record<string, string>;
  mobile: Record<string, string>;
  minTablet: Record<string, string>;
  tabletOnly: Record<string, string>;
}

/** One typography token as custom properties: the slug and which CSS properties it defines. */
interface TypoVar {
  slug: string;
  props: string[];
  family?: string;
  weight?: number;
}

interface State {
  doc: WbDocument;
  ctx: RenderContext;
  edit: boolean;
  rules: Record<string, Decls>;
  order: string[];
  typoVars: Record<string, TypoVar>;
  fontOrder: string[];
  fontWeights: Record<string, number[]>;
  usesIcons: boolean;
  seen: Record<string, true>;
}

const MAX_DEPTH = 24;
const TABLET_MAX = 1024;
const MOBILE_MAX = 767;
const ROOT = ".wb-doc";
/** Elementor appends the kit's generic family to every font-family it writes. */
const GENERIC_SUFFIX = ", Sans-serif";

// ---- rule book ---------------------------------------------------------------------------------

function put(S: State, sel: string, slot: Slot, prop: string, val: string | undefined): void {
  if (val === undefined) return;
  let r: Decls;
  if (hasOwn(S.rules, sel)) r = S.rules[sel] as Decls;
  else {
    r = { desktop: {}, tablet: {}, mobile: {}, minTablet: {}, tabletOnly: {} };
    S.rules[sel] = r;
    S.order.push(sel);
  }
  r[slot][prop] = val;
}

function block(sel: string, decl: Record<string, string>): string {
  const keys = Object.keys(decl);
  if (keys.length === 0) return "";
  return sel + "{" + keys.map((k) => k + ":" + (decl[k] as string)).join(";") + "}";
}

/**
 * Block order is Elementor's: desktop, max-width 1024, max-width 767, min-width 768, 768-1024.
 * A tablet or mobile declaration equal to the value it would inherit is dropped (same selector, later block:
 * dropping it cannot change the cascade).
 */
function emitRules(S: State): string {
  let desktop = "";
  let tablet = "";
  let mobile = "";
  let minTablet = "";
  let tabletOnly = "";
  S.order.forEach((sel) => {
    const r = S.rules[sel] as Decls;
    desktop += block(sel, r.desktop);
    const t: Record<string, string> = {};
    Object.keys(r.tablet).forEach((k) => {
      if (r.tablet[k] !== r.desktop[k]) t[k] = r.tablet[k] as string;
    });
    tablet += block(sel, t);
    const m: Record<string, string> = {};
    Object.keys(r.mobile).forEach((k) => {
      const inherited = hasOwn(r.tablet, k) ? r.tablet[k] : r.desktop[k];
      if (r.mobile[k] !== inherited) m[k] = r.mobile[k] as string;
    });
    mobile += block(sel, m);
    minTablet += block(sel, r.minTablet);
    tabletOnly += block(sel, r.tabletOnly);
  });
  let out = desktop;
  if (tablet) out += "@media (max-width:" + TABLET_MAX + "px){" + tablet + "}";
  if (mobile) out += "@media (max-width:" + MOBILE_MAX + "px){" + mobile + "}";
  if (minTablet) out += "@media (min-width:" + (MOBILE_MAX + 1) + "px){" + minTablet + "}";
  if (tabletOnly) out += "@media (max-width:" + TABLET_MAX + "px) and (min-width:" + (MOBILE_MAX + 1) + "px){" + tabletOnly + "}";
  return out;
}

// ---- field access ------------------------------------------------------------------------------

function rawAt(node: WbNode, section: Section, field: string, dev: Dev): unknown {
  let obj: JsonObject | undefined;
  if (dev === "desktop") obj = node[section];
  else {
    const o = node.responsive ? node.responsive[dev] : undefined;
    obj = o ? o[section] : undefined;
  }
  return obj && isRecord(obj) && hasOwn(obj, field) ? obj[field] : undefined;
}

function tokenAt(node: WbNode, section: Section, field: string, dev: Dev): string | undefined {
  const path = dev === "desktop" ? section + "." + field : "responsive." + dev + "." + section + "." + field;
  return node.tokens && hasOwn(node.tokens, path) ? node.tokens[path] : undefined;
}

function strAt(node: WbNode, section: Section, field: string, dev: Dev, allowed: readonly string[]): string | undefined {
  const v = rawAt(node, section, field, dev);
  return typeof v === "string" && allowed.indexOf(v) !== -1 ? v : undefined;
}

function colorAt(S: State, node: WbNode, section: Section, field: string, dev: Dev): string | undefined {
  const t = tokenAt(node, section, field, dev);
  if (t !== undefined && hasOwn(S.ctx.ds.colors, t)) {
    const c = cssColor(S.ctx.ds.colors[t]);
    if (c !== undefined) return c;
  }
  return cssColor(rawAt(node, section, field, dev));
}

function spaceLength(S: State, token: string): string | undefined {
  if (!hasOwn(S.ctx.ds.spacing, token)) return undefined;
  const sp = S.ctx.ds.spacing[token];
  return sp ? cssSized(sp.value, sp.unit) : undefined;
}

function boxAt(S: State, node: WbNode, section: Section, field: string, dev: Dev): string | undefined {
  const t = tokenAt(node, section, field, dev);
  if (t !== undefined) {
    const l = spaceLength(S, t);
    if (l !== undefined) return l + " " + l + " " + l + " " + l;
  }
  return cssBox(rawAt(node, section, field, dev));
}

/** The four sides (top, right, bottom, left) of a box field. */
function sidesAt(S: State, node: WbNode, section: Section, field: string, dev: Dev): string[] | undefined {
  const b = boxAt(S, node, section, field, dev);
  if (b === undefined) return undefined;
  const parts = b.split(" ");
  return parts.length === 4 ? parts : undefined;
}

function gapAt(S: State, node: WbNode, dev: Dev): { row: string; column: string } | undefined {
  const t = tokenAt(node, "style", "gap", dev);
  if (t !== undefined) {
    const l = spaceLength(S, t);
    if (l !== undefined) return { row: l, column: l };
  }
  const raw = rawAt(node, "style", "gap", dev);
  if (!isRecord(raw)) return undefined;
  const unit = raw.unit === undefined ? "px" : raw.unit;
  const row = typeof unit === "string" ? cssSized(raw.row as number, unit) : undefined;
  const column = typeof unit === "string" ? cssSized(raw.column as number, unit) : undefined;
  return row !== undefined && column !== undefined ? { row, column } : undefined;
}

function lenAt(node: WbNode, section: Section, field: string, dev: Dev): string | undefined {
  return cssLength(rawAt(node, section, field, dev));
}

// ---- typography --------------------------------------------------------------------------------

function readLen(v: unknown): ResolvedLength | undefined {
  if (!isRecord(v) || typeof v.value !== "number" || typeof v.unit !== "string") return undefined;
  const u = v.unit;
  if (u !== "px" && u !== "em" && u !== "rem" && u !== "vw") return undefined;
  return { value: v.value, unit: u };
}

function readTypography(raw: unknown): ResolvedTypography | undefined {
  if (!isRecord(raw)) return undefined;
  const out: ResolvedTypography = {};
  if (typeof raw.fontFamily === "string") out.fontFamily = raw.fontFamily;
  if (typeof raw.fontWeight === "number") out.fontWeight = raw.fontWeight;
  const fs = readLen(raw.fontSize);
  if (fs) out.fontSize = fs;
  const lh = readLen(raw.lineHeight);
  if (lh) out.lineHeight = lh;
  const ls = readLen(raw.letterSpacing);
  if (ls) out.letterSpacing = ls;
  const tt = raw.textTransform;
  if (tt === "none" || tt === "uppercase" || tt === "lowercase" || tt === "capitalize") out.textTransform = tt;
  const st = raw.fontStyle;
  if (st === "normal" || st === "italic") out.fontStyle = st;
  return out;
}

function typoAt(S: State, node: WbNode, field: string, dev: Dev): ResolvedTypography | undefined {
  const t = tokenAt(node, "style", field, dev);
  if (t !== undefined && hasOwn(S.ctx.ds.typography, t)) return S.ctx.ds.typography[t];
  return readTypography(rawAt(node, "style", field, dev));
}

function lenCss(l: ResolvedLength | undefined): string | undefined {
  return l ? cssSized(l.value, l.unit) : undefined;
}

function registerFont(S: State, name: string, weight: number | undefined): void {
  if (isGenericFamily(name)) return;
  if (!hasOwn(S.fontWeights, name)) {
    S.fontOrder.push(name);
    S.fontWeights[name] = [];
  }
  const w = Math.min(900, Math.max(100, Math.round((weight === undefined ? 400 : weight) / 100) * 100));
  const list = S.fontWeights[name] as number[];
  if (list.indexOf(w) === -1) list.push(w);
}

/**
 * A typography group that points at a token: one `var()` per property the token defines. `custom` adds
 * letter-spacing and word-spacing unconditionally, which is what Elementor writes for a node linked to a
 * global typography (an undefined variable leaves the property inherited).
 */
function typoRef(S: State, sel: string, token: string, custom: boolean): void {
  const v = hasOwn(S.typoVars, token) ? S.typoVars[token] : undefined;
  if (!v) return;
  const name = "--wb-t-" + v.slug + "-";
  v.props.forEach((prop) => {
    put(S, sel, "desktop", prop, "var(" + name + prop + ")" + (prop === "font-family" ? GENERIC_SUFFIX : ""));
  });
  if (custom) {
    put(S, sel, "desktop", "letter-spacing", "var(" + name + "letter-spacing)");
    put(S, sel, "desktop", "word-spacing", "var(" + name + "word-spacing)");
  }
  if (v.family !== undefined) registerFont(S, v.family, v.weight);
}

/**
 * Same rules as emitters.ts emitTypography. A token with no device override stays linked (variables).
 * Anything else is written out: base fields from desktop, sizes per device.
 */
function applyTypography(S: State, node: WbNode, field: string, sel: string): void {
  const base = typoAt(S, node, field, "desktop");
  if (!base) return;
  const ot = typoAt(S, node, field, "tablet");
  const om = typoAt(S, node, field, "mobile");
  const token = tokenAt(node, "style", field, "desktop");
  if (!ot && !om && token !== undefined && hasOwn(S.typoVars, token)) {
    typoRef(S, sel, token, true);
    return;
  }
  const name = cleanFontName(base.fontFamily);
  if (name !== undefined) {
    registerFont(S, name, base.fontWeight);
    put(S, sel, "desktop", "font-family", '"' + name + '"' + GENERIC_SUFFIX);
  }
  put(S, sel, "desktop", "font-size", lenCss(base.fontSize));
  if (base.fontWeight !== undefined) put(S, sel, "desktop", "font-weight", cssNum(Math.round(base.fontWeight)));
  if (base.textTransform !== undefined) put(S, sel, "desktop", "text-transform", base.textTransform);
  if (base.fontStyle !== undefined) put(S, sel, "desktop", "font-style", base.fontStyle);
  put(S, sel, "desktop", "line-height", lenCss(base.lineHeight));
  put(S, sel, "desktop", "letter-spacing", lenCss(base.letterSpacing));
  if (ot) {
    put(S, sel, "tablet", "font-size", lenCss(ot.fontSizeTablet || ot.fontSize));
    put(S, sel, "tablet", "line-height", lenCss(ot.lineHeightTablet || ot.lineHeight));
    put(S, sel, "tablet", "letter-spacing", lenCss(ot.letterSpacing));
  } else {
    put(S, sel, "tablet", "font-size", lenCss(base.fontSizeTablet));
    put(S, sel, "tablet", "line-height", lenCss(base.lineHeightTablet));
  }
  if (om) {
    put(S, sel, "mobile", "font-size", lenCss(om.fontSizeMobile || om.fontSize));
    put(S, sel, "mobile", "line-height", lenCss(om.lineHeightMobile || om.lineHeight));
    put(S, sel, "mobile", "letter-spacing", lenCss(om.letterSpacing));
  } else {
    const src = ot || base;
    put(S, sel, "mobile", "font-size", lenCss(src.fontSizeMobile));
    put(S, sel, "mobile", "line-height", lenCss(src.lineHeightMobile));
  }
}

// ---- kit ---------------------------------------------------------------------------------------

/** Kit system colours (elementor/kit.ts): Elementor slot -> design-system token. */
const KIT_COLORS: ReadonlyArray<readonly [string, string]> = [
  ["primary", "color.primary"],
  ["secondary", "color.muted"],
  ["text", "color.text"],
  ["accent", "color.accent"],
];
const KIT_PRIMARY_TYPE = "type.h1";
const KIT_TEXT_TYPE = "type.body";
const KIT_ACCENT_TYPE = "type.button";

function slugOf(token: string, used: Record<string, true>): string {
  const base = token.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "t";
  let slug = base;
  let n = 2;
  while (hasOwn(used, slug)) slug = base + "-" + n++;
  used[slug] = true;
  return slug;
}

/** Global colours and global typography as custom properties on the document wrapper. */
function kitVariables(S: State): void {
  const ds = S.ctx.ds;
  KIT_COLORS.forEach((pair) => {
    if (hasOwn(ds.colors, pair[1])) put(S, ROOT, "desktop", "--wb-c-" + pair[0], cssColor(ds.colors[pair[1]]));
  });
  const used: Record<string, true> = {};
  Object.keys(ds.typography).forEach((token) => {
    const t = ds.typography[token];
    if (!t) return;
    const v: TypoVar = { slug: slugOf(token, used), props: [] };
    const name = "--wb-t-" + v.slug + "-";
    const def = (prop: string, val: string | undefined): void => {
      if (val === undefined) return;
      put(S, ROOT, "desktop", name + prop, val);
      v.props.push(prop);
    };
    const family = cleanFontName(t.fontFamily);
    if (family !== undefined) {
      def("font-family", '"' + family + '"');
      v.family = family;
      v.weight = t.fontWeight;
    }
    def("font-size", lenCss(t.fontSize));
    if (t.fontWeight !== undefined) def("font-weight", cssNum(Math.round(t.fontWeight)));
    if (t.textTransform !== undefined) def("text-transform", t.textTransform);
    if (t.fontStyle !== undefined) def("font-style", t.fontStyle);
    def("line-height", lenCss(t.lineHeight));
    def("letter-spacing", lenCss(t.letterSpacing));
    put(S, ROOT, "tablet", name + "font-size", lenCss(t.fontSizeTablet));
    put(S, ROOT, "tablet", name + "line-height", lenCss(t.lineHeightTablet));
    put(S, ROOT, "mobile", name + "font-size", lenCss(t.fontSizeMobile));
    put(S, ROOT, "mobile", name + "line-height", lenCss(t.lineHeightMobile));
    S.typoVars[token] = v;
  });
}

/**
 * The rules Elementor derives from the kit: content width per device, widget spacing, and the default look of
 * every widget type (system colours and system typography). Elementor writes the colour references even when
 * the kit has no such colour, so they are written unconditionally here as well.
 */
function kitRules(S: State): void {
  const ds = S.ctx.ds;
  const cw = typeof ds.contentWidth === "number" && ds.contentWidth > 0 ? ds.contentWidth : 1200;
  put(S, ".e-con", "desktop", "--container-max-width", cssSized(cw, "px"));
  put(S, ".e-con", "tablet", "--container-max-width", TABLET_MAX + "px");
  put(S, ".e-con", "mobile", "--container-max-width", MOBILE_MAX + "px");
  const gap = typeof ds.defaultGap === "number" ? cssSized(ds.defaultGap, "px") : undefined;
  if (gap !== undefined) {
    put(S, ".elementor-widget:not(:last-child)", "desktop", "--kit-widget-spacing", gap);
    put(S, ".elementor-element", "desktop", "--widgets-spacing", gap + " " + gap);
    put(S, ".elementor-element", "desktop", "--widgets-spacing-row", gap);
    put(S, ".elementor-element", "desktop", "--widgets-spacing-column", gap);
  }
  const primary = "var(--wb-c-primary)";
  const text = "var(--wb-c-text)";
  let sel = ".elementor-widget-heading .elementor-heading-title";
  typoRef(S, sel, KIT_PRIMARY_TYPE, false);
  put(S, sel, "desktop", "color", primary);
  sel = ".elementor-widget-text-editor";
  typoRef(S, sel, KIT_TEXT_TYPE, false);
  put(S, sel, "desktop", "color", text);
  sel = ".elementor-widget-button .elementor-button";
  typoRef(S, sel, KIT_ACCENT_TYPE, false);
  put(S, sel, "desktop", "background-color", "var(--wb-c-accent)");
  sel = ".elementor-widget-image .widget-image-caption";
  put(S, sel, "desktop", "color", text);
  typoRef(S, sel, KIT_TEXT_TYPE, false);
  sel = ".elementor-widget-icon-box.elementor-view-framed .elementor-icon,.elementor-widget-icon-box.elementor-view-default .elementor-icon";
  put(S, sel, "desktop", "fill", primary);
  put(S, sel, "desktop", "color", primary);
  put(S, sel, "desktop", "border-color", primary);
  typoRef(S, ".elementor-widget-icon-box .elementor-icon-box-title,.elementor-widget-icon-box .elementor-icon-box-title a", KIT_PRIMARY_TYPE, false);
  put(S, ".elementor-widget-icon-box .elementor-icon-box-title", "desktop", "color", primary);
  sel = ".elementor-widget-icon-box .elementor-icon-box-description";
  typoRef(S, sel, KIT_TEXT_TYPE, false);
  put(S, sel, "desktop", "color", text);

  const bodyToken = S.doc.settings ? S.doc.settings.bodyBackgroundToken : undefined;
  let bg = bodyToken !== undefined && hasOwn(ds.colors, bodyToken) ? cssColor(ds.colors[bodyToken]) : undefined;
  if (bg === undefined && hasOwn(ds.colors, "color.background")) bg = cssColor(ds.colors["color.background"]);
  put(S, "body", "desktop", "background-color", bg);
}

// ---- small value helpers -----------------------------------------------------------------------

const TEXT_ALIGN: readonly string[] = ["start", "center", "end", "justify"];
const DIRS: readonly string[] = ["row", "column", "row-reverse", "column-reverse"];
const FLEX_MAP: Readonly<Record<string, string>> = { start: "flex-start", end: "flex-end" };
const BUTTON_ALIGN_MAP: Readonly<Record<string, string>> = { start: "left", end: "right" };
const HTML_TAGS: readonly string[] = ["div", "section", "header", "footer", "main", "article", "aside", "nav"];
const TEXT_TAGS: readonly string[] = ["h1", "h2", "h3", "h4", "h5", "h6", "p", "div", "span"];

function inlineText(v: unknown): string {
  return typeof v === "string" ? sanitizeText(v, "inline").value : "";
}

function richText(v: unknown): string {
  return typeof v === "string" ? sanitizeText(v, "rich").value : "";
}

interface Link {
  attrs: string;
}

function linkOf(S: State, raw: unknown): Link | undefined {
  if (!isRecord(raw)) return undefined;
  let url: unknown;
  if (typeof raw.pageId === "string") url = S.ctx.linkUrl(raw.pageId);
  else url = raw.url;
  const href = safeHref(url);
  if (href === undefined) return undefined;
  const rel: string[] = [];
  if (raw.newTab === true) rel.push("noopener", "noreferrer");
  if (raw.nofollow === true) rel.push("nofollow");
  let attrs = ' href="' + esc(href) + '"';
  if (raw.newTab === true) attrs += ' target="_blank"';
  if (rel.length > 0) attrs += ' rel="' + rel.join(" ") + '"';
  return { attrs };
}

function iconHtml(S: State, raw: unknown): string {
  if (!isRecord(raw) || typeof raw.value !== "string" || !isBundledIcon(raw.value)) return "";
  S.usesIcons = true;
  return '<i class="' + esc(raw.value) + '" aria-hidden="true"></i>';
}

function editAttr(S: State, field: string): string {
  return S.edit ? ' data-wb-edit="' + field + '"' : "";
}

function assetOf(S: State, node: WbNode, path: string): { url: string; alt: string; width?: number; height?: number } | undefined {
  const ref = hasOwn(node.assets, path) ? node.assets[path] : undefined;
  if (!ref || typeof ref.assetId !== "string") return undefined;
  const a = S.ctx.assetUrl(ref.assetId);
  const url = a ? safeAssetUrl(a.url) : undefined;
  if (!a || url === undefined) return undefined;
  const alt = ref.decorative === true ? "" : ref.alt !== undefined ? ref.alt : a.alt !== undefined ? a.alt : "";
  return { url, alt, width: a.width, height: a.height };
}

function assetAlt(node: WbNode, path: string): string {
  const ref = hasOwn(node.assets, path) ? node.assets[path] : undefined;
  return ref && ref.decorative !== true && typeof ref.alt === "string" ? ref.alt : "";
}

function dimAttr(n: number | undefined): number | undefined {
  return typeof n === "number" && isFinite(n) && n > 0 && n <= 20000 ? Math.round(n) : undefined;
}

// ---- node scaffolding --------------------------------------------------------------------------

/** Same weight as Elementor's `.elementor-<post> .elementor-element.elementor-element-<id>` (three classes). */
function selOf(node: WbNode): string {
  return ROOT + ' .elementor-element[data-wb-id="' + safeId(node.id) + '"]';
}

function cssClassesOf(node: WbNode): string[] {
  const raw = rawAt(node, "advanced", "cssClasses", "desktop");
  const out: string[] = [];
  if (Array.isArray(raw)) {
    raw.forEach((c) => {
      const t = safeToken(c);
      if (t !== undefined) out.push(t);
    });
  }
  return out;
}

function hiddenClasses(node: WbNode): string[] {
  const h = node.responsive ? node.responsive.hidden : undefined;
  const out: string[] = [];
  if (!h) return out;
  DEVS.forEach((dev) => {
    if (h[dev] === true) out.push("elementor-hidden-" + dev);
  });
  return out;
}

function openTag(node: WbNode, tag: string, classes: string[], attrs: string): string {
  const idRaw = rawAt(node, "advanced", "cssId", "desktop");
  const cssId = safeToken(idRaw);
  return (
    "<" + tag + ' class="' + esc(classes.join(" ")) + '"' + (cssId !== undefined ? ' id="' + esc(cssId) + '"' : "") +
    ' data-wb-id="' + esc(safeId(node.id)) + '" data-wb-type="' + esc(safeId(node.type)) + '"' + attrs + ">"
  );
}

/**
 * The element of a widget: custom width, margin, padding, z-index, classes. A widget has no inner wrapper.
 * Margin: Elementor adds the kit widget spacing to the bottom side.
 */
function widgetOpen(S: State, node: WbNode, widgetType: string, extra: string[], attrs: string): string {
  const sel = selOf(node);
  // Same rule as the compiler (guardPercentImage in elementor/emitters.ts): a percentage-width image without a
  // desktop widget width makes the widget 100% wide, so the picture is sized from its box on every device.
  const guard =
    node.type === "image" &&
    lenAt(node, "advanced", "width", "desktop") === undefined &&
    DEVS.some((dev) => {
      const w = lenAt(node, "style", "width", dev);
      return w !== undefined && w.charAt(w.length - 1) === "%";
    });
  let sized = false;
  DEVS.forEach((dev) => {
    let w = lenAt(node, "advanced", "width", dev);
    if (w === undefined && guard && dev === "desktop") w = "100%";
    if (w !== undefined) {
      sized = true;
      put(S, sel, dev, "width", "var( --container-widget-width, " + w + " )");
      put(S, sel, dev, "max-width", w);
      put(S, sel, dev, "--container-widget-width", w);
      put(S, sel, dev, "--container-widget-flex-grow", "0");
    }
    const m = sidesAt(S, node, "advanced", "margin", dev);
    if (m) put(S, sel, dev, "margin", m[0] + " " + m[1] + " calc(var(--kit-widget-spacing, 0px) + " + m[2] + ") " + m[3]);
    put(S, sel, dev, "padding", boxAt(S, node, "advanced", "padding", dev));
  });
  put(S, sel, "desktop", "z-index", cssNum(rawAt(node, "advanced", "zIndex", "desktop")));
  const classes = ["elementor-element"].concat(cssClassesOf(node));
  if (sized) classes.push("elementor-widget__width-initial");
  return openTag(
    node,
    "div",
    classes.concat(extra, hiddenClasses(node), ["elementor-widget", "elementor-widget-" + widgetType]),
    attrs,
  );
}

function alignDecl(S: State, node: WbNode, sel: string, allowed: readonly string[]): void {
  DEVS.forEach((dev) => put(S, sel, dev, "text-align", strAt(node, "style", "align", dev, allowed)));
}

// ---- widgets -----------------------------------------------------------------------------------

function renderHeading(S: State, node: WbNode): string {
  const sel = selOf(node);
  alignDecl(S, node, sel, TEXT_ALIGN);
  const open = widgetOpen(S, node, "heading", [], "");
  const tagRaw = rawAt(node, "content", "tag", "desktop");
  const tag = typeof tagRaw === "string" && TEXT_TAGS.indexOf(tagRaw) !== -1 ? tagRaw : "h2";
  const text = inlineText(rawAt(node, "content", "text", "desktop"));
  const lk = linkOf(S, rawAt(node, "content", "link", "desktop"));
  const inner = lk ? "<a" + lk.attrs + ">" + text + "</a>" : text;
  const titleSel = sel + " .elementor-heading-title";
  applyTypography(S, node, "typography", titleSel);
  put(S, titleSel, "desktop", "color", colorAt(S, node, "style", "color", "desktop"));
  return (
    open + "<" + tag + ' class="elementor-heading-title elementor-size-default"' + editAttr(S, "text") + ">" + inner +
    "</" + tag + "></div>"
  );
}

function renderText(S: State, node: WbNode): string {
  const sel = selOf(node);
  alignDecl(S, node, sel, TEXT_ALIGN);
  applyTypography(S, node, "typography", sel);
  put(S, sel, "desktop", "color", colorAt(S, node, "style", "color", "desktop"));
  const open = widgetOpen(S, node, "text-editor", [], editAttr(S, "html"));
  put(S, sel + " a", "desktop", "color", colorAt(S, node, "style", "linkColor", "desktop"));
  return open + richText(rawAt(node, "content", "html", "desktop")) + "</div>";
}

const FITS: readonly string[] = ["fill", "cover", "contain"];
/** WordPress "large" image size: the picture fits a 1024 x 1024 box. */
const LARGE_EDGE = 1024;

function renderImage(S: State, node: WbNode): string {
  const sel = selOf(node);
  alignDecl(S, node, sel, ["start", "center", "end"]);
  const open = widgetOpen(S, node, "image", [], "");
  const imgSel = sel + " img";
  const asset = assetOf(S, node, "content.image");
  const size = rawAt(node, "content", "size", "desktop") === "full" ? "full" : "large";
  let body: string;
  if (asset) {
    let w = dimAttr(asset.width);
    let h = dimAttr(asset.height);
    if (size === "large" && w !== undefined && h !== undefined && (w > LARGE_EDGE || h > LARGE_EDGE)) {
      const k = Math.min(LARGE_EDGE / w, LARGE_EDGE / h);
      w = Math.max(1, Math.round(w * k));
      h = Math.max(1, Math.round(h * k));
    }
    body =
      '<img decoding="async" loading="lazy"' + (w !== undefined ? ' width="' + w + '"' : "") +
      (h !== undefined ? ' height="' + h + '"' : "") + ' src="' + esc(asset.url) + '" class="attachment-' + size +
      " size-" + size + '" alt="' + esc(asset.alt) + '">';
  } else {
    const alt = assetAlt(node, "content.image");
    body = '<div class="wb-placeholder" role="img" aria-label="' + esc(alt) + '">' + esc(alt) + "</div>";
  }
  const lk = linkOf(S, rawAt(node, "content", "link", "desktop"));
  if (lk) body = "<a" + lk.attrs + ">" + body + "</a>";
  const capRaw = rawAt(node, "content", "caption", "desktop");
  const caption = typeof capRaw === "string" && capRaw.length > 0 ? esc(capRaw) : "";
  const inner = caption
    ? '<figure class="wp-caption">' + body + '<figcaption class="widget-image-caption wp-caption-text">' + caption + "</figcaption></figure>"
    : body;
  const desktopHeight = lenAt(node, "style", "height", "desktop");
  DEVS.forEach((dev) => {
    const height = lenAt(node, "style", "height", dev);
    put(S, imgSel, dev, "width", lenAt(node, "style", "width", dev));
    put(S, imgSel, dev, "max-width", lenAt(node, "style", "maxWidth", dev));
    put(S, imgSel, dev, "height", height);
    // Elementor only writes object-fit when a height is set (this device's, else the desktop one).
    const fit = strAt(node, "style", "fit", dev, FITS);
    if (fit !== undefined && (height !== undefined || desktopHeight !== undefined)) {
      put(S, imgSel, dev, "object-fit", fit);
      if (dev === "desktop" && fit !== "fill") put(S, imgSel, dev, "object-position", "center center");
    }
    put(S, imgSel, dev, "border-radius", boxAt(S, node, "style", "radius", dev));
    if (!asset) {
      put(S, sel + " .wb-placeholder", dev, "width", lenAt(node, "style", "width", dev));
      put(S, sel + " .wb-placeholder", dev, "height", height);
    }
  });
  return open + inner + "</div>";
}

const VIDEO_RATIOS: Readonly<Record<string, string>> = { "16:9": "16 / 9", "4:3": "4 / 3", "1:1": "1 / 1" };

/** Preview block for a YouTube video: no iframe and no thumbnail (the canvas CSP allows neither). */
function renderVideo(S: State, node: WbNode): string {
  const sel = selOf(node);
  const open = widgetOpen(S, node, "video", [], "");
  const aspectRaw = rawAt(node, "content", "aspect", "desktop");
  const ratio = typeof aspectRaw === "string" && hasOwn(VIDEO_RATIOS, aspectRaw) ? (VIDEO_RATIOS[aspectRaw] ?? "16 / 9") : "16 / 9";
  const urlRaw = rawAt(node, "content", "youtubeUrl", "desktop");
  const id = typeof urlRaw === "string" ? youtubeId(urlRaw) : null;
  const box = sel + " .wb-video";
  put(S, box, "desktop", "aspect-ratio", ratio);
  const play =
    '<svg class="wb-video-play" viewBox="0 0 24 24" width="64" height="64" aria-hidden="true" focusable="false">' +
    '<circle cx="12" cy="12" r="11" fill="none" stroke="currentColor" stroke-width="1.5"></circle>' +
    '<path d="M9.5 7.5v9l7-4.5z" fill="currentColor"></path></svg>';
  const label = id ? "youtube.com " + id : "youtube.com";
  return (
    open + '<div class="wb-video" role="img" aria-label="' + esc(label) + '">' + play +
    '<span class="wb-video-id">' + esc(label) + "</span></div></div>"
  );
}

const BUTTON_SIZES: readonly string[] = ["xs", "sm", "md", "lg", "xl"];
const BORDER_STYLES: readonly string[] = ["solid", "dashed", "dotted", "double", "none"];

interface Border {
  style: string;
  widths?: string[];
  color?: string;
}

/** `style.border` + `style.borderColor` (desktop only). The colour and the widths only count when a border style is set. */
function borderOf(S: State, node: WbNode): Border | undefined {
  const b = rawAt(node, "style", "border", "desktop");
  if (!isRecord(b) || typeof b.style !== "string" || BORDER_STYLES.indexOf(b.style) === -1) return undefined;
  const out: Border = { style: b.style };
  if (b.style === "none") return out;
  const w = b.width;
  if (typeof w === "number") {
    const l = cssSized(w, "px");
    if (l !== undefined) out.widths = [l, l, l, l];
  } else {
    const box = cssBox(w);
    if (box !== undefined) out.widths = box.split(" ");
  }
  out.color = colorAt(S, node, "style", "borderColor", "desktop");
  return out;
}

/** Device classes for a prefix-class control, with the compiler's pruning: a device value equal to the inherited one adds no class. */
function deviceClasses(values: Array<string | undefined>, prefix: string, suffix: string): string[] {
  const out: string[] = [];
  let eff = values[0];
  if (values[0] !== undefined) out.push(prefix + "-" + suffix + "-" + values[0]);
  if (values[1] !== undefined && values[1] !== eff) {
    out.push(prefix + "-tablet-" + suffix + "-" + values[1]);
    eff = values[1];
  }
  if (values[2] !== undefined && values[2] !== eff) out.push(prefix + "-mobile-" + suffix + "-" + values[2]);
  return out;
}

function renderButton(S: State, node: WbNode): string {
  const sel = selOf(node);
  const aligns = DEVS.map((dev) => {
    const raw = strAt(node, "style", "align", dev, TEXT_ALIGN);
    return raw === undefined ? undefined : BUTTON_ALIGN_MAP[raw] || raw;
  });
  const alignClasses = deviceClasses(aligns, "elementor", "align");
  const open = widgetOpen(S, node, "button", alignClasses, "");
  const btnSel = sel + " .elementor-button";
  const sizeRaw = rawAt(node, "style", "size", "desktop");
  const size = typeof sizeRaw === "string" && BUTTON_SIZES.indexOf(sizeRaw) !== -1 ? sizeRaw : "sm";
  const textRaw = rawAt(node, "content", "text", "desktop");
  const text = typeof textRaw === "string" ? esc(textRaw) : "";
  const lk = linkOf(S, rawAt(node, "content", "link", "desktop"));
  const icon = iconHtml(S, rawAt(node, "content", "icon", "desktop"));
  if (icon) {
    const reverse = rawAt(node, "content", "iconPosition", "desktop") === "row-reverse";
    put(S, sel + " .elementor-button-content-wrapper", "desktop", "flex-direction", reverse ? "row-reverse" : "row");
  }
  const content =
    '<span class="elementor-button-content-wrapper">' +
    (icon ? '<span class="elementor-button-icon">' + icon + "</span>" : "") +
    '<span class="elementor-button-text"' + editAttr(S, "text") + ">" + text + "</span></span>";
  // Elementor: a button with a link is `.elementor-button-link`; without one it is `role="button"` and has no href.
  const anchor = lk
    ? '<a class="elementor-button elementor-button-link elementor-size-' + size + '"' + lk.attrs + ">" + content + "</a>"
    : '<a class="elementor-button elementor-size-' + size + '" role="button">' + content + "</a>";
  applyTypography(S, node, "typography", btnSel);
  const textColor = colorAt(S, node, "style", "textColor", "desktop");
  put(S, btnSel, "desktop", "fill", textColor);
  put(S, btnSel, "desktop", "color", textColor);
  put(S, btnSel, "desktop", "background-color", colorAt(S, node, "style", "background", "desktop"));
  const border = borderOf(S, node);
  if (border) {
    put(S, btnSel, "desktop", "border-style", border.style);
    if (border.widths) put(S, btnSel, "desktop", "border-width", border.widths.join(" "));
    put(S, btnSel, "desktop", "border-color", border.color);
  }
  DEVS.forEach((dev) => {
    put(S, btnSel, dev, "border-radius", boxAt(S, node, "style", "radius", dev));
    put(S, btnSel, dev, "padding", boxAt(S, node, "style", "padding", dev));
  });
  const hoverSel = btnSel + ":hover," + btnSel + ":focus";
  put(S, hoverSel, "desktop", "color", colorAt(S, node, "style", "hoverText", "desktop"));
  put(S, hoverSel, "desktop", "background-color", colorAt(S, node, "style", "hoverBackground", "desktop"));
  return open + anchor + "</div>";
}

const ICON_POSITIONS: readonly string[] = ["block-start", "inline-start", "inline-end"];

function renderIconBox(S: State, node: WbNode): string {
  const sel = selOf(node);
  const wrapSel = sel + " .elementor-icon-box-wrapper";
  const titleSel = sel + " .elementor-icon-box-title";
  const descSel = sel + " .elementor-icon-box-description";
  const tagRaw = rawAt(node, "content", "titleTag", "desktop");
  const tag = typeof tagRaw === "string" && TEXT_TAGS.indexOf(tagRaw) !== -1 ? tagRaw : "h3";
  const lk = linkOf(S, rawAt(node, "content", "link", "desktop"));
  const iconInner = iconHtml(S, rawAt(node, "content", "icon", "desktop"));
  const title = inlineText(rawAt(node, "content", "title", "desktop"));
  const desc = inlineText(rawAt(node, "content", "description", "desktop"));

  // Everything about the icon (position classes, view class, gap, vertical alignment, colour, size) exists only
  // when the widget has an icon: Elementor hides those controls behind "icon is not empty".
  const extra: string[] = [];
  let iconBlock = "";
  if (iconInner) {
    const pos = strAt(node, "style", "position", "desktop", ICON_POSITIONS) || "block-start";
    const posTablet = strAt(node, "style", "position", "tablet", ICON_POSITIONS);
    // Elementor's own mobile default is block-start: without a mobile value the icon goes back on top.
    const posMobile = strAt(node, "style", "position", "mobile", ICON_POSITIONS) || "block-start";
    extra.push("elementor-view-default", "elementor-position-" + pos);
    if (posTablet !== undefined) extra.push("elementor-tablet-position-" + posTablet);
    extra.push("elementor-mobile-position-" + posMobile);
    if (pos !== "block-start") put(S, wrapSel, "desktop", "align-items", "start");
    put(S, wrapSel, "desktop", "gap", "15px");
    DEVS.forEach((dev) => {
      put(S, wrapSel, dev, "gap", lenAt(node, "style", "iconSpace", dev));
      put(S, sel + " .elementor-icon", dev, "font-size", lenAt(node, "style", "iconSize", dev));
    });
    const iconColor = colorAt(S, node, "style", "iconColor", "desktop");
    const colorSel = sel + ".elementor-view-framed .elementor-icon," + sel + ".elementor-view-default .elementor-icon";
    put(S, colorSel, "desktop", "fill", iconColor);
    put(S, colorSel, "desktop", "color", iconColor);
    put(S, colorSel, "desktop", "border-color", iconColor);
    const holder = lk
      ? "<a" + lk.attrs + ' class="elementor-icon" tabindex="-1" aria-label="' + esc(title.replace(/<[^>]*>/g, "")) + '">' + iconInner + "</a>"
      : '<span class="elementor-icon">' + iconInner + "</span>";
    iconBlock = '<div class="elementor-icon-box-icon">' + holder + "</div>";
  }
  DEVS.forEach((dev) => {
    put(S, wrapSel, dev, "text-align", strAt(node, "style", "textAlign", dev, TEXT_ALIGN));
    put(S, titleSel, dev, "margin-block-end", lenAt(node, "style", "titleSpace", dev));
  });
  put(S, titleSel, "desktop", "color", colorAt(S, node, "style", "titleColor", "desktop"));
  applyTypography(S, node, "titleTypography", titleSel + "," + titleSel + " a");
  applyTypography(S, node, "descriptionTypography", descSel);
  put(S, descSel, "desktop", "color", colorAt(S, node, "style", "descriptionColor", "desktop"));

  const open = widgetOpen(S, node, "icon-box", extra, "");
  let content = "";
  if (title || desc) {
    content = '<div class="elementor-icon-box-content">';
    if (title) {
      content +=
        "<" + tag + ' class="elementor-icon-box-title">' + (lk ? "<a" + lk.attrs + ">" + title + "</a>" : "<span>" + title + "</span>") +
        "</" + tag + ">";
    }
    if (desc) content += '<p class="elementor-icon-box-description">' + desc + "</p>";
    content += "</div>";
  }
  return open + '<div class="elementor-icon-box-wrapper">' + iconBlock + content + "</div></div>";
}

function renderSpacer(S: State, node: WbNode): string {
  const sel = selOf(node);
  put(S, sel, "desktop", "--spacer-size", "20px");
  DEVS.forEach((dev) => put(S, sel, dev, "--spacer-size", lenAt(node, "style", "height", dev)));
  const open = widgetOpen(S, node, "spacer", [], "");
  return open + '<div class="elementor-spacer"><div class="elementor-spacer-inner"></div></div></div>';
}

// ---- container ---------------------------------------------------------------------------------

/** What Elementor writes next to align-items: widgets size themselves from the grow factor of the direction. */
const ALIGN_WIDGET_WIDTH = "calc( ( 1 - var( --container-widget-flex-grow ) ) * 100% )";

function renderContainer(S: State, node: WbNode, child: boolean, depth: number): string {
  const sel = selOf(node);
  const tagRaw = rawAt(node, "content", "htmlTag", "desktop");
  const tag = typeof tagRaw === "string" && HTML_TAGS.indexOf(tagRaw) !== -1 ? tagRaw : "div";
  const boxed = rawAt(node, "style", "contentWidth", "desktop") !== "full";

  put(S, sel, "desktop", "--display", "flex");
  // align-items is pruned by the compiler when equal to the inherited value; the widget-width line travels with it.
  let alignEff: string | undefined;
  DEVS.forEach((dev) => {
    put(S, sel, dev, "--min-height", lenAt(node, "style", "minHeight", dev));
    const dir = strAt(node, "style", "direction", dev, DIRS);
    if (dir !== undefined) {
      const row = dir.indexOf("row") === 0;
      put(S, sel, dev, "--flex-direction", dir);
      put(S, sel, dev, "--container-widget-width", row ? "initial" : "100%");
      put(S, sel, dev, "--container-widget-height", row ? "100%" : "initial");
      put(S, sel, dev, "--container-widget-flex-grow", row ? "1" : "0");
      put(S, sel, dev, "--container-widget-align-self", row ? "stretch" : "initial");
      put(S, sel, dev, "--flex-wrap-mobile", dir === "row-reverse" ? "wrap-reverse" : "wrap");
    }
    const j = strAt(node, "style", "justify", dev, ["start", "center", "end", "space-between", "space-around", "space-evenly"]);
    put(S, sel, dev, "--justify-content", j !== undefined ? FLEX_MAP[j] || j : undefined);
    const a = strAt(node, "style", "alignItems", dev, ["start", "center", "end", "stretch"]);
    if (a !== undefined && a !== alignEff) {
      put(S, sel, dev, "--container-widget-width", ALIGN_WIDGET_WIDTH);
      put(S, sel, dev, "--align-items", FLEX_MAP[a] || a);
      alignEff = a;
    }
    const gap = gapAt(S, node, dev) || (dev === "desktop" ? { row: "0px", column: "0px" } : undefined);
    if (gap) {
      put(S, sel, dev, "--gap", gap.row + " " + gap.column);
      put(S, sel, dev, "--row-gap", gap.row);
      put(S, sel, dev, "--column-gap", gap.column);
    }
    put(S, sel, dev, "--flex-wrap", strAt(node, "style", "wrap", dev, ["nowrap", "wrap"]));
    put(S, sel, dev, "--border-radius", boxAt(S, node, "style", "radius", dev));
    const m = sidesAt(S, node, "style", "margin", dev);
    if (m) {
      put(S, sel, dev, "--margin-top", m[0]);
      put(S, sel, dev, "--margin-bottom", m[2]);
      put(S, sel, dev, "--margin-left", m[3]);
      put(S, sel, dev, "--margin-right", m[1]);
    }
    const p = sidesAt(S, node, "style", "padding", dev) || (dev === "desktop" ? ["0px", "0px", "0px", "0px"] : undefined);
    if (p) {
      put(S, sel, dev, "--padding-top", p[0]);
      put(S, sel, dev, "--padding-bottom", p[2]);
      put(S, sel, dev, "--padding-left", p[3]);
      put(S, sel, dev, "--padding-right", p[1]);
    }
    // Width of a full-width container, content width of a boxed one. Elementor scopes the desktop value to
    // min-width 768 and the tablet value to 768-1024, so neither reaches a phone.
    const w = lenAt(node, "style", boxed ? "boxedWidth" : "width", dev);
    const slot: Slot = dev === "desktop" ? "minTablet" : dev === "tablet" ? "tabletOnly" : "mobile";
    put(S, sel, slot, boxed ? "--content-width" : "--width", w);
  });
  put(S, sel, "desktop", "--overflow", strAt(node, "style", "overflow", "desktop", ["visible", "hidden", "auto"]));
  put(S, sel, "desktop", "--z-index", cssNum(rawAt(node, "advanced", "zIndex", "desktop")));
  put(S, sel, "desktop", "background-color", colorAt(S, node, "style", "background", "desktop"));
  const bg = assetOf(S, node, "style.backgroundImage");
  if (bg) {
    put(S, sel, "desktop", "background-image", 'url("' + bg.url + '")');
    put(S, sel, "desktop", "background-position", "center center");
    put(S, sel, "desktop", "background-size", "cover");
  }
  const border = borderOf(S, node);
  if (border) {
    put(S, sel, "desktop", "border-style", border.style);
    put(S, sel, "desktop", "--border-style", border.style);
    if (border.widths) {
      const bw = border.widths;
      put(S, sel, "desktop", "border-width", bw.join(" "));
      put(S, sel, "desktop", "--border-top-width", bw[0]);
      put(S, sel, "desktop", "--border-right-width", bw[1]);
      put(S, sel, "desktop", "--border-bottom-width", bw[2]);
      put(S, sel, "desktop", "--border-left-width", bw[3]);
    }
    put(S, sel, "desktop", "border-color", border.color);
    put(S, sel, "desktop", "--border-color", border.color);
  }
  const sh = rawAt(node, "style", "shadow", "desktop");
  if (isRecord(sh)) {
    const x = cssSized(sh.x as number, "px");
    const y = cssSized(sh.y as number, "px");
    const blur = cssSized(sh.blur as number, "px");
    const spread = cssSized(sh.spread as number, "px");
    const color = cssColor(sh.color);
    if (x && y && blur && spread && color) put(S, sel, "desktop", "box-shadow", [x, y, blur, spread, color].join(" "));
  }

  const classes = ["elementor-element"].concat(cssClassesOf(node), hiddenClasses(node), [
    boxed ? "e-con-boxed" : "e-con-full",
    "e-flex",
    "e-con",
    child ? "e-child" : "e-parent",
  ]);
  let kids = "";
  node.children.forEach((cid) => {
    kids += renderNode(S, cid, true, depth + 1);
  });
  return openTag(node, tag, classes, "") + (boxed ? '<div class="e-con-inner">' + kids + "</div>" : kids) + "</" + tag + ">";
}

function renderUnknown(node: WbNode): string {
  return openTag(node, "div", ["elementor-element", "wb-unknown"], "") + '<div class="wb-placeholder">' + esc(node.type) + "</div></div>";
}

function renderNode(S: State, id: string, child: boolean, depth: number): string {
  if (depth > MAX_DEPTH || !hasOwn(S.doc.nodes, id) || hasOwn(S.seen, id)) return "";
  S.seen[id] = true;
  const node = S.doc.nodes[id];
  if (!node) return "";
  switch (node.type) {
    case "container":
      return renderContainer(S, node, child, depth);
    case "heading":
      return renderHeading(S, node);
    case "text":
      return renderText(S, node);
    case "image":
      return renderImage(S, node);
    case "video":
      return renderVideo(S, node);
    case "button":
      return renderButton(S, node);
    case "icon-box":
      return renderIconBox(S, node);
    case "spacer":
      return renderSpacer(S, node);
    default:
      return renderUnknown(node);
  }
}

// ---- base stylesheet ---------------------------------------------------------------------------

const ICON_BOX = ".elementor-widget-icon-box";
const ICON_WRAP = " .elementor-icon-box-wrapper";

/** The four icon positions of the icon box for one device prefix ("", "tablet-", "mobile-"). */
function iconPositionRules(device: string): string {
  const at = (pos: string): string => ICON_BOX + ".elementor-" + device + "position-" + pos + ICON_WRAP;
  return (
    at("inline-end") + "{flex-direction:row-reverse;text-align:end}" +
    at("inline-start") + "{flex-direction:row;text-align:start}" +
    at("block-start") + "{flex-direction:column;text-align:center;align-items:unset!important}" +
    at("block-end") + "{flex-direction:column-reverse;text-align:center;align-items:unset!important}"
  );
}

/** Button alignment classes for one device prefix. */
function alignRules(device: string): string {
  const c = (v: string): string => ".elementor-" + device + "align-" + v;
  return (
    c("center") + "{text-align:center}" + c("right") + "{text-align:right}" + c("left") + "{text-align:left}" +
    c("center") + " .elementor-button," + c("left") + " .elementor-button," + c("right") + " .elementor-button{width:auto}" +
    c("justify") + " .elementor-button{width:100%}"
  );
}

const SPACER_IN_CON = [".e-con-inner>.elementor-widget-spacer", ".e-con>.elementor-widget-spacer"];
function spacerSel(suffix: string): string {
  return SPACER_IN_CON.map((s) => s + suffix).join(",");
}

/**
 * Layout defaults of the flex container and of the six widgets. Selector weights match Elementor's sheets
 * (frontend, then heading, spacer, image, icon box), because the generated rules above rely on those weights.
 */
export const BASE_CSS: string =
  // document scope
  ".elementor *,.elementor :after,.elementor :before{box-sizing:border-box}" +
  ".elementor a{text-decoration:none;box-shadow:none}" +
  ".elementor img{max-width:100%;height:auto;border:none;border-radius:0;box-shadow:none}" +
  ".elementor .elementor-widget:not(.elementor-widget-text-editor):not(.wb-unknown) figure{margin:0}" +
  ".elementor-heading-title{margin:0;padding:0;line-height:1}" +
  // every element is a flex item driven by custom properties
  ".elementor-element{--flex-direction:initial;--flex-wrap:initial;--justify-content:initial;--align-items:initial;" +
  "--align-content:initial;--gap:initial;--flex-basis:initial;--flex-grow:initial;--flex-shrink:initial;--order:initial;" +
  "--align-self:initial;flex-basis:var(--flex-basis);flex-grow:var(--flex-grow);flex-shrink:var(--flex-shrink);" +
  "order:var(--order);align-self:var(--align-self)}" +
  ".elementor-element:where(.e-con-full,.elementor-widget){flex-direction:var(--flex-direction);flex-wrap:var(--flex-wrap);" +
  "justify-content:var(--justify-content);align-items:var(--align-items);align-content:var(--align-content);" +
  "gap:var(--row-gap) var(--column-gap)}" +
  // button alignment classes
  alignRules("") +
  "@media (max-width:" + TABLET_MAX + "px){" + alignRules("tablet-") + "}" +
  "@media (max-width:" + MOBILE_MAX + "px){" + alignRules("mobile-") + "}" +
  // widgets
  ".elementor-widget{position:relative}" +
  ".elementor-widget:not(:last-child){margin-block-end:var(--kit-widget-spacing,20px)}" +
  ".elementor-widget:not(:last-child).elementor-widget__width-initial{margin-block-end:0}" +
  // flex container: defaults, then the mapping from custom properties to real properties
  ".e-con{--border-radius:0;--border-top-width:0px;--border-right-width:0px;--border-bottom-width:0px;--border-left-width:0px;" +
  "--border-style:initial;--border-color:initial;--container-widget-width:100%;--container-widget-height:initial;" +
  "--container-widget-flex-grow:0;--container-widget-align-self:initial;" +
  "--content-width:min(100%,var(--container-max-width,1140px));--width:100%;--min-height:initial;--height:auto;" +
  "--text-align:initial;--margin-top:0px;--margin-right:0px;--margin-bottom:0px;--margin-left:0px;" +
  "--padding-top:var(--container-default-padding-top,10px);--padding-right:var(--container-default-padding-right,10px);" +
  "--padding-bottom:var(--container-default-padding-bottom,10px);--padding-left:var(--container-default-padding-left,10px);" +
  "--position:relative;--z-index:revert;--overflow:visible;--gap:var(--widgets-spacing,20px);" +
  "--row-gap:var(--widgets-spacing-row,20px);--column-gap:var(--widgets-spacing-column,20px);--flex-wrap-mobile:wrap;" +
  "position:var(--position);width:var(--width);min-width:0;height:var(--height);min-height:var(--min-height);" +
  "border-radius:var(--border-radius);overflow:var(--overflow);z-index:var(--z-index)}" +
  ".e-con{--margin-block-start:var(--margin-top);--margin-block-end:var(--margin-bottom);" +
  "--margin-inline-start:var(--margin-left);--margin-inline-end:var(--margin-right);" +
  "--padding-inline-start:var(--padding-left);--padding-inline-end:var(--padding-right);" +
  "--padding-block-start:var(--padding-top);--padding-block-end:var(--padding-bottom);" +
  "--border-block-start-width:var(--border-top-width);--border-block-end-width:var(--border-bottom-width);" +
  "--border-inline-start-width:var(--border-left-width);--border-inline-end-width:var(--border-right-width)}" +
  ".e-con{margin-block-start:var(--margin-block-start);margin-block-end:var(--margin-block-end);" +
  "margin-inline-start:var(--margin-inline-start);margin-inline-end:var(--margin-inline-end);" +
  "padding-inline-start:var(--padding-inline-start);padding-inline-end:var(--padding-inline-end)}" +
  ".e-con.e-flex{--flex-direction:column;--flex-basis:auto;--flex-grow:0;--flex-shrink:1;" +
  "flex:var(--flex-grow) var(--flex-shrink) var(--flex-basis)}" +
  ".e-con-full,.e-con>.e-con-inner{padding-block-start:var(--padding-block-start);padding-block-end:var(--padding-block-end);" +
  "text-align:var(--text-align)}" +
  ".e-con-full.e-flex,.e-con.e-flex>.e-con-inner{flex-direction:var(--flex-direction)}" +
  ".e-con,.e-con>.e-con-inner{display:var(--display)}" +
  ".e-con-boxed.e-flex{flex-direction:column;flex-wrap:nowrap;justify-content:normal;align-items:normal;align-content:normal}" +
  ".e-con-boxed{text-align:initial;gap:initial}" +
  ".e-con.e-flex>.e-con-inner{flex-wrap:var(--flex-wrap);justify-content:var(--justify-content);align-items:var(--align-items);" +
  "align-content:var(--align-content);flex-basis:auto;flex-grow:1;flex-shrink:1;align-self:auto}" +
  ".e-con>.e-con-inner{gap:var(--row-gap) var(--column-gap);width:100%;max-width:var(--content-width);margin:0 auto;" +
  "padding-inline-start:0;padding-inline-end:0;height:100%}" +
  ":is(.elementor-section-wrap,[data-elementor-id])>.e-con{--margin-left:auto;--margin-right:auto;max-width:min(100%,var(--width))}" +
  ".e-con .elementor-widget.elementor-widget{margin-block-end:0}" +
  ".e-con .elementor-widget{min-width:0}" +
  ".e-con.e-con>.e-con-inner>.elementor-widget,.elementor.elementor .e-con>.elementor-widget{max-width:100%}" +
  ".e-con .elementor-widget:not(:last-child){--kit-widget-spacing:0px}" +
  "@media (max-width:" + MOBILE_MAX + "px){.e-con.e-flex{--width:100%;--flex-wrap:var(--flex-wrap-mobile)}}" +
  // button
  ".elementor-button{display:inline-block;padding:12px 24px;border-radius:3px;background-color:#69727d;color:#fff;fill:#fff;" +
  "font-size:15px;line-height:1;text-align:center;transition:all .3s}" +
  ".elementor-button:focus,.elementor-button:hover,.elementor-button:visited{color:#fff}" +
  ".elementor-button-content-wrapper{display:flex;flex-direction:row;justify-content:center;gap:5px}" +
  ".elementor-button-icon{display:flex;align-items:center}" +
  ".elementor-button-icon i{display:block;width:1em;height:1em;line-height:1;text-align:center}" +
  ".elementor-button-text{display:inline-block}" +
  ".elementor-button.elementor-size-xs{padding:10px 20px;border-radius:2px;font-size:13px}" +
  ".elementor-button.elementor-size-md{padding:15px 30px;border-radius:4px;font-size:16px}" +
  ".elementor-button.elementor-size-lg{padding:20px 40px;border-radius:5px;font-size:18px}" +
  ".elementor-button.elementor-size-xl{padding:25px 50px;border-radius:6px;font-size:20px}" +
  ".elementor-button span{text-decoration:inherit}" +
  // icon
  ".elementor-icon{display:inline-block;color:#69727d;font-size:50px;line-height:1;text-align:center;transition:all .3s}" +
  ".elementor-icon:hover{color:#69727d}" +
  ".elementor-icon i,.elementor-icon svg{display:block;position:relative;width:1em;height:1em}" +
  ".elementor-icon i:before,.elementor-icon svg:before{position:absolute;left:50%;transform:translateX(-50%)}" +
  // hidden per device
  "@media (max-width:" + MOBILE_MAX + "px){.elementor .elementor-hidden-mobile{display:none}}" +
  "@media (min-width:" + (MOBILE_MAX + 1) + "px) and (max-width:" + TABLET_MAX + "px){.elementor .elementor-hidden-tablet{display:none}}" +
  "@media (min-width:" + (TABLET_MAX + 1) + "px) and (max-width:99999px){.elementor .elementor-hidden-desktop{display:none}}" +
  // heading
  ".elementor-widget-heading .elementor-heading-title[class*=elementor-size-]>a{color:inherit;font-size:inherit;line-height:inherit}" +
  // spacer
  ".e-con{--container-widget-width:100%}" +
  spacerSel("") + "{width:var(--container-widget-width,var(--spacer-size));--align-self:var(--container-widget-align-self,initial);--flex-shrink:0}" +
  spacerSel(">.elementor-spacer") + "{height:100%}" +
  spacerSel(">.elementor-spacer>.elementor-spacer-inner") + "{height:var(--container-widget-height,var(--spacer-size))}" +
  // image
  ".elementor-widget-image{text-align:center}" +
  ".elementor-widget-image a{display:inline-block}" +
  ".elementor-widget-image img{display:inline-block;vertical-align:middle}" +
  // icon box
  ICON_BOX + ICON_WRAP + "{display:flex;flex-direction:column;text-align:center}" +
  ICON_BOX + " .elementor-icon-box-icon{display:inline-block;flex:0 0 auto;line-height:0}" +
  ICON_BOX + " .elementor-icon-box-content{flex-grow:1;width:100%}" +
  ICON_BOX + " .elementor-icon-box-title a{color:inherit}" +
  ICON_BOX + " .elementor-icon-box-description{margin:0}" +
  iconPositionRules("") +
  "@media (max-width:" + TABLET_MAX + "px){" + iconPositionRules("tablet-") + "}" +
  "@media (max-width:" + MOBILE_MAX + "px){" + iconPositionRules("mobile-") + "}" +
  ".wb-video{position:relative;display:flex;align-items:center;justify-content:center;width:100%;" +
  "background:color-mix(in srgb,var(--wb-c-text,currentColor) 10%,transparent);color:var(--wb-c-text,currentColor);overflow:hidden}" +
  ".wb-video-play{opacity:.8}" +
  ".wb-video-id{position:absolute;left:8px;bottom:6px;font:12px/1.2 sans-serif;opacity:.7}" +
  // preview-only placeholder (missing picture, unknown node type)
  ".wb-placeholder{display:flex;align-items:center;justify-content:center;width:100%;min-height:160px;padding:12px;" +
  "background:#E5E7EB;border:1px dashed #9CA3AF;color:#6B7280;font:14px/1.4 sans-serif;text-align:center}";

// ---- entry points ------------------------------------------------------------------------------

/** Like renderDocument, plus the font weights per family and icon usage (used by renderPageHtml). */
export function renderDocumentDetail(doc: WbDocument, ctx: RenderContext): RenderDetail {
  const S: State = {
    doc,
    ctx,
    edit: ctx.mode === "edit",
    rules: {},
    order: [],
    typoVars: {},
    fontOrder: [],
    fontWeights: {},
    usesIcons: false,
    seen: {},
  };
  kitVariables(S);
  kitRules(S);
  let html = "";
  doc.roots.forEach((id) => {
    html += renderNode(S, id, false, 1);
  });
  return {
    html,
    css: BASE_CSS + emitRules(S),
    fontFamilies: S.fontOrder.slice(),
    fontWeights: S.fontWeights,
    usesIcons: S.usesIcons,
  };
}

export function renderDocument(doc: WbDocument, ctx: RenderContext): RenderResult {
  const r = renderDocumentDetail(doc, ctx);
  return { html: r.html, css: r.css, fontFamilies: r.fontFamilies };
}
