/**
 * Pure helpers of the inspector and the add palette: reading and writing one field of a node as patch ops,
 * token lookup, and the nodes the palette inserts. No React, no I/O.
 */
import { CATALOGUE, fieldTable, getEntry, getField, type FieldSpec } from "@/lib/website-builder/tree/catalogue";
import type { NewNode, PatchOp } from "@/lib/website-builder/tree/patch-types";
import type { AssetRef, JsonObject, WbDocument, WbNode } from "@/lib/website-builder/tree/types";
import type { Device, EditorAsset, EditorRenderContext } from "./editor-types";
import type { ResolvedTypography } from "@/lib/website-builder/elementor/types";

/** Same pattern as tree/tokens.ts (not imported: that module pulls node:crypto into the browser bundle). */
const TOKEN_ID_RE = /^(color|type|space)\.([A-Za-z][A-Za-z0-9]{0,39})$/;

export type Section = "content" | "style" | "advanced";

export interface FieldReading {
  value: unknown;
  tokenId: string | undefined;
  /** True when a tablet/mobile read fell back to a wider value. */
  inherited: boolean;
}

/** The spec of a field of a node, or undefined when the type or key is unknown. */
export function specOf(node: WbNode, section: Section, key: string): FieldSpec | undefined {
  const entry = getEntry(node.type);
  if (!entry) return undefined;
  return getField(fieldTable(entry, section), key);
}

/** The device a write for this field lands on: tablet/mobile only for fields marked `r`. */
function effectiveDevice(spec: FieldSpec, device: Device): Device {
  return spec.r && device !== "desktop" ? device : "desktop";
}

export function pathOf(section: Section, key: string, device: Device): string {
  return device === "desktop" ? `${section}.${key}` : `responsive.${device}.${section}.${key}`;
}

function bagOf(node: WbNode, section: Section, device: Device): JsonObject | undefined {
  if (section === "content" || section === "style" || section === "advanced") {
    if (device === "desktop") return node[section];
    return node.responsive[device]?.[section];
  }
  return undefined;
}

function own(bag: JsonObject | undefined, key: string): unknown {
  return bag && Object.prototype.hasOwnProperty.call(bag, key) ? bag[key] : undefined;
}

function tokenAt(node: WbNode, path: string): string | undefined {
  return Object.prototype.hasOwnProperty.call(node.tokens, path) ? node.tokens[path] : undefined;
}

/**
 * Value (or token) of a field as the given device shows it. Tablet and mobile fall back to the next wider
 * device (mobile -> tablet -> desktop) with `inherited: true`. Fields without `r` always read the base.
 * An asset field reads the AssetRef from `node.assets`.
 */
export function readField(node: WbNode, section: Section, key: string, device: Device): FieldReading {
  const spec = specOf(node, section, key);
  if (spec && spec.kind.k === "asset") {
    const ref = Object.prototype.hasOwnProperty.call(node.assets, `${section}.${key}`) ? node.assets[`${section}.${key}`] : undefined;
    return { value: ref, tokenId: undefined, inherited: false };
  }
  const eff: Device = spec ? effectiveDevice(spec, device) : "desktop";
  const chain: Device[] = eff === "mobile" ? ["mobile", "tablet", "desktop"] : eff === "tablet" ? ["tablet", "desktop"] : ["desktop"];
  for (const d of chain) {
    const value = own(bagOf(node, section, d), key);
    const tokenId = tokenAt(node, pathOf(section, key, d));
    if (value !== undefined || tokenId !== undefined) return { value, tokenId, inherited: d !== eff };
  }
  return { value: undefined, tokenId: undefined, inherited: false };
}

/** True when the field has an own value or token for this device (not only an inherited one). */
export function hasOwnOverride(node: WbNode, section: Section, key: string, device: Device): boolean {
  const spec = specOf(node, section, key);
  if (!spec) return false;
  const eff = effectiveDevice(spec, device);
  const path = pathOf(section, key, eff);
  return own(bagOf(node, section, eff), key) !== undefined || tokenAt(node, path) !== undefined;
}

function isEmptyValue(value: unknown): boolean {
  if (value === undefined || value === null || value === "") return true;
  if (Array.isArray(value) && value.length === 0) return true;
  return false;
}

/**
 * Ops that set a literal. `set` removes a token at the same path (V-042), so no extra op is needed.
 * An empty value becomes `unset`. Fields without `r` are not written on tablet/mobile (returns []).
 */
export function writeFieldOps(node: WbNode, section: Section, key: string, device: Device, value: unknown): PatchOp[] {
  const spec = specOf(node, section, key);
  if (!spec) return [];
  if (device !== "desktop" && !spec.r) return [];
  const path = pathOf(section, key, effectiveDevice(spec, device));
  if (isEmptyValue(value)) return [{ op: "unset", id: node.id, path, expectHash: node.h }];
  return [{ op: "set", id: node.id, path, value, expectHash: node.h }];
}

/** `setToken` clears the literal at the same path; `tokenId: null` removes the token. */
export function writeTokenOps(node: WbNode, section: Section, key: string, device: Device, tokenId: string | null): PatchOp[] {
  const spec = specOf(node, section, key);
  if (!spec) return [];
  if (device !== "desktop" && !spec.r) return [];
  const path = pathOf(section, key, effectiveDevice(spec, device));
  return [{ op: "setToken", id: node.id, path, tokenId, expectHash: node.h }];
}

/** Removes the own override of a field for the device (literal and token). Used by the reset button. */
export function resetFieldOps(node: WbNode, section: Section, key: string, device: Device): PatchOp[] {
  const spec = specOf(node, section, key);
  if (!spec) return [];
  const eff = effectiveDevice(spec, device);
  const path = pathOf(section, key, eff);
  const ops: PatchOp[] = [];
  if (own(bagOf(node, section, eff), key) !== undefined) ops.push({ op: "unset", id: node.id, path, expectHash: node.h });
  if (tokenAt(node, path) !== undefined) ops.push({ op: "setToken", id: node.id, path, tokenId: null, expectHash: node.h });
  return ops;
}

/** Asset slot ops: `ref: null` removes the reference. */
export function writeAssetOps(node: WbNode, section: Section, key: string, ref: AssetRef | null): PatchOp[] {
  return [{ op: "setAsset", id: node.id, path: `${section}.${key}`, ref, expectHash: node.h }];
}

/** `responsive.hidden.<device>`: set true, or unset. */
export function hiddenOps(node: WbNode, device: Device, hidden: boolean): PatchOp[] {
  const path = `responsive.hidden.${device}`;
  return hidden
    ? [{ op: "set", id: node.id, path, value: true, expectHash: node.h }]
    : [{ op: "unset", id: node.id, path, expectHash: node.h }];
}

export function isHidden(node: WbNode, device: Device): boolean {
  return node.responsive.hidden?.[device] === true;
}

/** Token ids that fit a field: colour fields take color.*, typography fields type.*, `space` fields space.*. */
export function tokensFor(spec: FieldSpec, tokenIds: readonly string[]): string[] {
  const prefix = spec.kind.k === "color" ? "color." : spec.kind.k === "typography" ? "type." : spec.space ? "space." : null;
  if (!prefix) return [];
  return tokenIds.filter((id) => id.indexOf(prefix) === 0 && TOKEN_ID_RE.test(id)).sort();
}

// ---------- values ----------

/** A sensible literal for a field that has none yet. */
export function defaultValueFor(spec: FieldSpec): unknown {
  if (spec.default !== undefined) return spec.default;
  const k = spec.kind;
  switch (k.k) {
    case "enum": return k.values[0];
    case "text": return "";
    case "length": return { value: k.min && k.min > 0 ? k.min : 0, unit: k.units[0] };
    case "box": return { top: 0, right: 0, bottom: 0, left: 0, unit: k.units[0] };
    case "gap": return { row: 0, column: 0, unit: "px" };
    case "color": return "#000000";
    case "typography": return { fontFamily: "Kanit", fontSize: { value: 16, unit: "px" } };
    case "border": return { style: "solid", width: 1 };
    case "shadow": return { x: 0, y: 4, blur: 12, spread: 0, color: "#00000033" };
    case "link": return { url: "#" };
    case "icon": return { value: "fas fa-check-circle", library: "fa-solid" };
    case "boolean": return false;
    case "number": return Math.min(Math.max(0, k.min), k.max);
    case "cssId": return "";
    case "cssClasses": return [];
    case "items": return [];
    case "asset": return undefined;
  }
}

function lengthOf(l: { value: number; unit: string } | undefined, units: readonly string[]): { value: number; unit: string } | undefined {
  return l && units.indexOf(l.unit) >= 0 ? { value: l.value, unit: l.unit } : undefined;
}

/** The literal a token stands for in the design system, or undefined when it cannot be written as a literal. */
export function tokenToLiteral(spec: FieldSpec, tokenId: string, ctx: Pick<EditorRenderContext, "ds">): unknown {
  const k = spec.kind;
  if (k.k === "color") return has(ctx.ds.colors, tokenId) ? ctx.ds.colors[tokenId] : undefined;
  if (k.k === "typography") {
    if (!has(ctx.ds.typography, tokenId)) return undefined;
    const t: ResolvedTypography = ctx.ds.typography[tokenId] as ResolvedTypography;
    const out: JsonObject = {};
    if (t.fontFamily) out.fontFamily = t.fontFamily;
    if (t.fontWeight) out.fontWeight = t.fontWeight;
    const size = lengthOf(t.fontSize, ["px", "em", "rem", "vw"]);
    if (size) out.fontSize = size;
    const lh = lengthOf(t.lineHeight, ["em", "px", "rem"]);
    if (lh) out.lineHeight = lh;
    const ls = lengthOf(t.letterSpacing, ["px", "em"]);
    if (ls) out.letterSpacing = ls;
    if (t.textTransform) out.textTransform = t.textTransform;
    if (t.fontStyle) out.fontStyle = t.fontStyle;
    return out;
  }
  if (spec.space && has(ctx.ds.spacing, tokenId)) {
    const s = ctx.ds.spacing[tokenId];
    if (!s) return undefined;
    const unit = s.unit ?? "px";
    if (k.k === "box") return k.units.indexOf(unit) >= 0 ? { top: s.value, right: s.value, bottom: s.value, left: s.value, unit } : undefined;
    if (k.k === "gap") return unit === "px" ? { row: s.value, column: s.value, unit } : undefined;
  }
  return undefined;
}

function has(obj: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

// ---------- text <-> editor strings ----------

/** Escapes & < > for stored inline text. */
export function escapeText(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function unescapeText(s: string): string {
  return s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");
}

/** Stored rich html -> plain text: tags removed, paragraphs and line breaks become newlines. */
export function htmlToPlain(html: string): string {
  const withBreaks = html.replace(/<\/p>\s*<p[^>]*>/gi, "\n\n").replace(/<br\s*\/?>/gi, "\n").replace(/<\/(li|blockquote|h3|h4)>/gi, "\n");
  return unescapeText(withBreaks.replace(/<[^>]*>/g, "")).replace(/\n+$/, "");
}

/** Plain text -> `<p>` paragraphs (blank line = new paragraph, single newline = <br />), all text escaped. */
export function plainToHtml(text: string): string {
  const paras = text.replace(/\r\n?/g, "\n").split(/\n{2,}/).map((p) => p.trim()).filter((p) => p.length > 0);
  return paras.map((p) => `<p>${p.split("\n").map(escapeText).join("<br />")}</p>`).join("").normalize("NFC");
}

/** Text a user typed -> the stored value for a text field class. */
export function encodeText(cls: "plain" | "inline" | "rich", text: string): string {
  if (cls === "rich") return plainToHtml(text);
  if (cls === "inline") return escapeText(text).normalize("NFC");
  return text.replace(/[<>]/g, "").normalize("NFC");
}

export function decodeText(cls: "plain" | "inline" | "rich", stored: string): string {
  if (cls === "rich") return htmlToPlain(stored);
  if (cls === "inline") return unescapeText(stored.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]*>/g, ""));
  return stored;
}

// ---------- palette: new nodes ----------

export type NodeType = keyof typeof CATALOGUE;
export const WIDGET_AND_CONTAINER_TYPES: readonly string[] = Object.keys(CATALOGUE);

function firstOf(ids: readonly string[], prefix: string): string | undefined {
  return ids.filter((id) => id.indexOf(prefix) === 0).sort()[0];
}

/** First preferred id that exists, else (when `any`) the first id of the family. */
function pickToken(ctx: Pick<EditorRenderContext, "tokenIds">, prefs: readonly string[], any: boolean): string | undefined {
  for (const id of prefs) if (ctx.tokenIds.indexOf(id) >= 0) return id;
  if (!any) return undefined;
  const prefix = prefs[0] ? prefs[0].split(".")[0] + "." : "";
  return prefix ? firstOf(ctx.tokenIds, prefix) : undefined;
}

type Draft = Required<Pick<NewNode, "content" | "style" | "tokens">> & NewNode;

/** A required-global (G) field: a token when the design system has one of that family, else a literal. */
function globalColor(n: Draft, key: string, prefs: readonly string[], ctx: Pick<EditorRenderContext, "tokenIds" | "ds">): void {
  const id = pickToken(ctx, prefs, true);
  if (id) n.tokens[`style.${key}`] = id;
  else {
    const first = Object.keys(ctx.ds.colors)[0];
    n.style[key] = first ? ctx.ds.colors[first] : "#1B2B3A";
  }
}

function globalType(n: Draft, key: string, prefs: readonly string[], ctx: Pick<EditorRenderContext, "tokenIds" | "ds">, size: number): void {
  const id = pickToken(ctx, prefs, true);
  if (id) n.tokens[`style.${key}`] = id;
  else n.style[key] = { fontFamily: "Kanit", fontSize: { value: size, unit: "px" } };
}

function optionalToken(n: Draft, key: string, prefs: readonly string[], ctx: Pick<EditorRenderContext, "tokenIds">): void {
  const id = pickToken(ctx, prefs, false);
  if (id) n.tokens[`style.${key}`] = id;
}

function draft(type: string): Draft {
  return { type, content: {}, style: {}, tokens: {} };
}

function stripExt(name: string): string {
  return name.replace(/\.[A-Za-z0-9]{2,5}$/, "").replace(/[-_]+/g, " ").trim();
}

export function firstImageAsset(assets: readonly EditorAsset[]): EditorAsset | undefined {
  return assets.filter((a) => a.mimeType.indexOf("image/") === 0)[0];
}

type BuildCtx = Pick<EditorRenderContext, "tokenIds" | "ds" | "assets">;

interface ContainerOpts {
  /** "section": full page section (boxed, centred column, section padding). "row": a row that stacks on mobile. "column": a plain column. */
  role: "section" | "row" | "column";
}

function buildContainer(ctx: BuildCtx, o: ContainerOpts): NewNode {
  const n = draft("container");
  if (o.role === "section") {
    n.content.htmlTag = "section";
    n.style = { contentWidth: "boxed", direction: "column", alignItems: "center", justify: "center" };
    optionalToken(n, "gap", ["space.gap"], ctx);
    optionalToken(n, "padding", ["space.section"], ctx);
    const mobilePad = pickToken(ctx, ["space.block"], false);
    if (mobilePad && n.tokens["style.padding"]) n.tokens["responsive.mobile.style.padding"] = mobilePad;
  } else if (o.role === "row") {
    n.style = { contentWidth: "boxed", direction: "row", alignItems: "stretch" };
    n.responsive = { mobile: { style: { direction: "column" } } };
    optionalToken(n, "gap", ["space.gap"], ctx);
  } else {
    n.style = { contentWidth: "full", direction: "column", alignItems: "stretch" };
    optionalToken(n, "gap", ["space.gap"], ctx);
  }
  return n;
}

/** Plain default container as the palette's "กล่อง" button inserts it. */
function buildPlainContainer(ctx: BuildCtx): NewNode {
  const n = draft("container");
  n.style = { contentWidth: "boxed", direction: "column", alignItems: "stretch" };
  optionalToken(n, "gap", ["space.gap"], ctx);
  return n;
}

function buildHeading(ctx: BuildCtx, text = "หัวข้อใหม่", tag: "h1" | "h2" | "h3" = "h2"): NewNode {
  const n = draft("heading");
  n.content = { text: escapeText(text), tag };
  n.style = { align: "start" };
  globalColor(n, "color", ["color.primary", "color.text"], ctx);
  globalType(n, "typography", [tag === "h1" ? "type.h1" : tag === "h3" ? "type.h3" : "type.h2", "type.h1", "type.h2"], ctx, tag === "h1" ? 40 : 28);
  return n;
}

function buildText(ctx: BuildCtx, text = "พิมพ์ข้อความของคุณที่นี่"): NewNode {
  const n = draft("text");
  n.content = { html: plainToHtml(text) };
  n.style = { align: "start" };
  globalColor(n, "color", ["color.text"], ctx);
  globalType(n, "typography", ["type.body"], ctx, 16);
  return n;
}

function buildButton(ctx: BuildCtx, text = "กดที่นี่"): NewNode {
  const n = draft("button");
  n.content = { text: encodeText("plain", text) };
  n.style = { align: "start", size: "md" };
  globalColor(n, "background", ["color.accent", "color.primary"], ctx);
  globalType(n, "typography", ["type.button", "type.body"], ctx, 16);
  optionalToken(n, "textColor", ["color.accentText"], ctx);
  optionalToken(n, "radius", ["space.radius"], ctx);
  return n;
}

function buildIconBox(ctx: BuildCtx, title = "หัวข้อ", description = "คำอธิบายสั้น ๆ"): NewNode {
  const n = draft("icon-box");
  n.content = { icon: { value: "fas fa-check-circle", library: "fa-solid" }, title: escapeText(title), description: escapeText(description), titleTag: "h3" };
  n.style = { position: "block-start", textAlign: "start", iconSize: { value: 32, unit: "px" } };
  globalColor(n, "iconColor", ["color.accent", "color.primary"], ctx);
  globalColor(n, "titleColor", ["color.primary", "color.text"], ctx);
  globalType(n, "titleTypography", ["type.h3"], ctx, 22);
  globalColor(n, "descriptionColor", ["color.text"], ctx);
  globalType(n, "descriptionTypography", ["type.body"], ctx, 16);
  return n;
}

function buildImage(ctx: BuildCtx): NewNode {
  const n = draft("image");
  n.content = { size: "large" };
  n.style = { align: "center", width: { value: 100, unit: "%" } };
  optionalToken(n, "radius", ["space.radius"], ctx);
  const asset = firstImageAsset(ctx.assets);
  if (asset) {
    const alt = (asset.alt && asset.alt.trim()) || stripExt(asset.name) || "รูปภาพ";
    n.assets = { "content.image": { assetId: asset.id, alt: alt.slice(0, 200) } };
  }
  return n;
}

/** Sample URL a new video widget starts with. Nothing marks it as a sample, so the user must replace it with their own video. */
const SAMPLE_VIDEO_URL = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

function buildVideo(): NewNode {
  return { type: "video", content: { youtubeUrl: SAMPLE_VIDEO_URL, aspect: "16:9" } };
}

function buildSpacer(): NewNode {
  return { type: "spacer", style: { height: { value: 40, unit: "px" } } };
}

/** A valid NewNode of a catalogue type with Thai placeholder content. Image: uses the first image asset of `ctx.assets`. */
export function newNodeFor(type: string, ctx: BuildCtx): NewNode {
  switch (type) {
    case "container": return buildPlainContainer(ctx);
    case "heading": return buildHeading(ctx);
    case "text": return buildText(ctx);
    case "image": return buildImage(ctx);
    case "video": return buildVideo();
    case "button": return buildButton(ctx);
    case "icon-box": return buildIconBox(ctx);
    case "spacer": return buildSpacer();
    default: throw new Error(`unknown node type ${type}`);
  }
}

export interface InsertPosition {
  parentId: string | null;
  index: number;
}

/** Inside a selected container (at its end), after a selected widget (same parent), else the end of the roots. */
export function insertPosition(doc: Pick<WbDocument, "roots" | "nodes">, selectedId: string | null): InsertPosition {
  const sel = selectedId !== null && has(doc.nodes, selectedId) ? doc.nodes[selectedId] : undefined;
  if (!sel) return { parentId: null, index: doc.roots.length };
  if (sel.type === "container") return { parentId: sel.id, index: sel.children.length };
  const siblings = sel.parentId === null ? doc.roots : has(doc.nodes, sel.parentId) ? (doc.nodes[sel.parentId] as WbNode).children : doc.roots;
  const at = siblings.indexOf(sel.id);
  return { parentId: sel.parentId, index: at >= 0 ? at + 1 : siblings.length };
}

/**
 * Ops for one new node. A widget cannot be a root (E-012), so at the end of the page it is wrapped in a new
 * plain container: two inserts, the widget naming the container's tempId as its parent.
 */
export function insertOps(type: string, pos: InsertPosition, ctx: BuildCtx): PatchOp[] {
  const node = newNodeFor(type, ctx);
  if (type === "container" || pos.parentId !== null) return [{ op: "insert", tempId: "newNode", parentId: pos.parentId, index: pos.index, node }];
  return [
    { op: "insert", tempId: "newWrap", parentId: null, index: pos.index, node: buildContainer(ctx, { role: "section" }) },
    { op: "insert", tempId: "newNode", parentId: "newWrap", index: 0, node },
  ];
}

// ---------- palette: ready-made blocks ----------

export type BlockKind = "hero" | "columns3" | "cta";

/**
 * Several inserts in one patch. A child names the tempId of its parent's insert as `parentId`; the patch engine
 * resolves a tempId whose insert already ran, so parents must come before children (they do here).
 */
export function blockOps(kind: BlockKind, pos: InsertPosition, ctx: BuildCtx): PatchOp[] {
  const ops: PatchOp[] = [];
  let n = 0;
  const add = (parentId: string | null, index: number, node: NewNode): string => {
    n += 1;
    const tempId = `blk${n}`;
    ops.push({ op: "insert", tempId, parentId, index, node });
    return tempId;
  };
  if (kind === "hero") {
    const root = add(pos.parentId, pos.index, buildContainer(ctx, { role: "section" }));
    add(root, 0, buildHeading(ctx, "หัวข้อหลักของหน้า", "h1"));
    add(root, 1, buildText(ctx, "อธิบายสิ่งที่คุณนำเสนอใน 1-2 ประโยค"));
    add(root, 2, buildButton(ctx, "ติดต่อเรา"));
  } else if (kind === "columns3") {
    const row = add(pos.parentId, pos.index, buildContainer(ctx, { role: "row" }));
    ["จุดเด่นที่ 1", "จุดเด่นที่ 2", "จุดเด่นที่ 3"].forEach((title, i) => {
      const col = add(row, i, buildContainer(ctx, { role: "column" }));
      add(col, 0, buildIconBox(ctx, title));
    });
  } else {
    const root = add(pos.parentId, pos.index, buildContainer(ctx, { role: "section" }));
    add(root, 0, buildHeading(ctx, "คุยกับเรา", "h2"));
    add(root, 1, buildButton(ctx, "ติดต่อเรา"));
  }
  return ops;
}
