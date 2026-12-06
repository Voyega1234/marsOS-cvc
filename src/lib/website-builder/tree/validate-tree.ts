/**
 * Tree validator: rules V-001 ... V-053, V-070, V-071 of COMPONENT_SCHEMA §6.
 * Fills the derived fields (el, compat, validation, h) and the document treeHash.
 * Out of P0 scope and not checked here: V-060, V-061, V-072, V-080, V-081, V-090, V-091.
 */
import { computeNodeHash, computeTreeHashes, canonicalJson } from "./canonical";
import type { Catalogue, CatalogueEntry, FieldSpec } from "./catalogue";
import { CATALOGUE, fieldTable, getEntry, getField } from "./catalogue";
import type { FieldCtx, TextMode } from "./fields";
import { DEFAULT_FONTS, FORBIDDEN_KEYS, validateFieldValue } from "./fields";
import { hasOwn, isRecord } from "./guards";
import { isNodeId, repeaterIds } from "./ids";
import { findTextViolations } from "./text";
import { youtubeId } from "./video";
import { parseTokenId } from "./tokens";
import type { TokenKind } from "./tokens";
import type {
  AssetRef, DocumentKind, DocumentSettings, DocumentTemplate, JsonObject, NodeId, Responsive, ResponsiveOverrides,
  Severity, TreeIssue, WbDocument, WbNode, WbNodeInput,
} from "./types";
import { DOCUMENT_KINDS, MIN_ELEMENTOR, SCHEMA_VERSION, TEMPLATES, TREE_LIMITS } from "./types";

export const MAX_ASSET_BYTES = 4 * 1024 * 1024;

export interface ValidateOptions {
  /** Ids used by other documents of the project (V-002 uniqueness is per project). */
  otherIds?: ReadonlySet<string>;
  /** Token ids that exist in the project design system (V-043). Without it only the id format is checked. */
  tokenIds?: ReadonlySet<string>;
  /** Upper-case #RRGGBB(AA) colours of the palette. Any other colour literal gives W-044 (default: empty palette). */
  palette?: ReadonlySet<string>;
  /** Allowed font families (V-045). Default: the Thai and Latin fonts verified in F14. */
  fonts?: ReadonlySet<string>;
  /** Assets of this organisation by id (V-070). Without it only the reference shape is checked. */
  assets?: ReadonlyMap<string, { bytes: number }>;
  /** Where the text came from. editor: E-051, ai/import: W-051, compile: E-052. Default editor. */
  textMode?: TextMode;
  /** Also flag a stored `el` that differs from the catalogue (E-005). A client-sent `el` is otherwise discarded. */
  checkDerived?: boolean;
  /** Header/footer documents with container roots are allowed only when the target has Elementor Pro (V-012). */
  proTemplates?: boolean;
  catalogue?: Catalogue;
}

export interface ValidateResult {
  /** Normalised document with derived fields, or null when the tree is too broken to normalise. */
  doc: WbDocument | null;
  /** Document-level issues; node issues use paths like `nodes.<id>.style.color`. */
  issues: TreeIssue[];
  errorCount: number;
  warningCount: number;
  /** True when there is no error (warnings allowed). */
  ok: boolean;
}

const severityOf = (code: string): Severity => (code.startsWith("W-") ? "warning" : "error");
const ROW = new Set(["row", "row-reverse"]);
const DEVICES = ["tablet", "mobile"] as const;
const SECTIONS = ["style", "advanced", "content"] as const;
type Section = (typeof SECTIONS)[number];
const isSection = (s: string): s is Section => (SECTIONS as readonly string[]).includes(s);
const isKind = (v: unknown): v is DocumentKind => (DOCUMENT_KINDS as readonly unknown[]).includes(v);
const isTemplate = (v: unknown): v is DocumentTemplate => (TEMPLATES as readonly unknown[]).includes(v);
const isDevice = (s: string): s is "tablet" | "mobile" => s === "tablet" || s === "mobile";
const NODE_KEYS = new Set([
  "id", "type", "el", "parentId", "children", "content", "style", "advanced", "responsive", "tokens", "assets",
  "compat", "validation", "h", "opaque",
]);
const SLUG_RE = /^[a-z0-9-]{1,80}$/;
const ASSET_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

class IssueSink {
  readonly list: TreeIssue[] = [];
  private readonly seen = new Set<string>();
  report(code: string, path: string): void {
    const key = `${code}|${path}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    this.list.push({ code, path, severity: severityOf(code) });
  }
}

interface PathRef {
  device: "tablet" | "mobile" | null;
  section: Section;
  key: string;
}

/** "style.color" or "responsive.mobile.style.typography". */
function parsePropertyPath(path: string): PathRef | null {
  const parts = path.split(".");
  let device: "tablet" | "mobile" | null = null;
  if (parts[0] === "responsive") {
    const dev = parts[1] ?? "";
    if (!isDevice(dev)) return null;
    device = dev;
    parts.splice(0, 2);
  }
  const [section, key, ...rest] = parts;
  if (section === undefined || key === undefined || rest.length > 0) return null;
  if (!isSection(section) || !/^[A-Za-z][A-Za-z0-9]*$/.test(key)) return null;
  return { device, section, key };
}

function valueAt(node: WbNodeInput, ref: PathRef): unknown {
  let cur: unknown = ref.device ? node.responsive[ref.device] : node;
  if (ref.device) {
    if (!isRecord(cur)) return undefined;
    cur = hasOwn(cur, ref.section) ? cur[ref.section] : undefined;
  } else {
    cur = node[ref.section];
  }
  if (!isRecord(cur)) return undefined;
  return hasOwn(cur, ref.key) ? cur[ref.key] : undefined;
}

function tokenKindOf(spec: FieldSpec): TokenKind | null {
  if (spec.kind.k === "color") return "color";
  if (spec.kind.k === "typography") return "type";
  if (spec.space) return "space";
  return null;
}

function strRecord(value: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (isRecord(value)) {
    for (const key of Object.keys(value)) {
      const v = value[key];
      if (typeof v === "string") Object.defineProperty(out, key, { value: v, enumerable: true, writable: true, configurable: true });
    }
  }
  return out;
}

function toAssetRefs(value: unknown): Record<string, AssetRef> {
  const out: Record<string, AssetRef> = {};
  if (!isRecord(value)) return out;
  for (const key of Object.keys(value)) {
    const v = value[key];
    if (!isRecord(v) || typeof v.assetId !== "string") continue;
    const ref: AssetRef = { assetId: v.assetId };
    if (typeof v.alt === "string") ref.alt = v.alt;
    if (typeof v.decorative === "boolean") ref.decorative = v.decorative;
    Object.defineProperty(out, key, { value: ref, enumerable: true, writable: true, configurable: true });
  }
  return out;
}

function toResponsive(value: unknown): Responsive {
  const out: Responsive = {};
  if (!isRecord(value)) return out;
  for (const dev of DEVICES) {
    const o = value[dev];
    if (!isRecord(o)) continue;
    const ov: ResponsiveOverrides = {};
    for (const sec of SECTIONS) {
      const s = o[sec];
      if (isRecord(s)) ov[sec] = s;
    }
    out[dev] = ov;
  }
  const hidden = value.hidden;
  if (isRecord(hidden)) {
    const h: NonNullable<Responsive["hidden"]> = {};
    if (hidden.desktop === true) h.desktop = true;
    if (hidden.tablet === true) h.tablet = true;
    if (hidden.mobile === true) h.mobile = true;
    out.hidden = h;
  }
  return out;
}

function scanForbidden(value: unknown, path: string, sink: (code: string, path: string) => void, depth = 0): void {
  if (depth > 12) return;
  if (Array.isArray(value)) {
    value.forEach((v, i) => scanForbidden(v, `${path}[${i}]`, sink, depth + 1));
  } else if (isRecord(value)) {
    for (const key of Object.keys(value)) {
      const here = path ? `${path}.${key}` : key;
      if (FORBIDDEN_KEYS.has(key) && !(key.toLowerCase().includes("custom_attributes") && value[key] === "")) sink("E-050", here);
      scanForbidden(value[key], here, sink, depth + 1);
    }
  }
}

interface NodeContext {
  entry: CatalogueEntry;
  opts: ValidateOptions;
  fieldCtx: FieldCtx;
  sink: IssueSink;
}

function checkSection(node: WbNodeInput, section: Section, ctx: NodeContext): void {
  const table = fieldTable(ctx.entry, section);
  const values = node[section];
  for (const key of Object.keys(values)) {
    if (FORBIDDEN_KEYS.has(key)) continue; // reported by the E-050 scan
    const spec = getField(table, key);
    const path = `${section}.${key}`;
    if (!spec) ctx.sink.report("E-020", path);
    else if (values[key] !== undefined) validateFieldValue(spec, values[key], path, ctx.fieldCtx);
  }
  if (section === "advanced") return;
  for (const [key, spec] of Object.entries(table)) {
    if (spec.required && spec.kind.k !== "asset" && values[key] === undefined) ctx.sink.report("E-020", `${section}.${key}`);
  }
}

function checkResponsive(raw: unknown, ctx: NodeContext): void {
  if (raw === undefined) return;
  if (!isRecord(raw)) {
    ctx.sink.report("E-031", "responsive");
    return;
  }
  const { sink } = ctx;
  for (const key of Object.keys(raw)) {
    if (key !== "tablet" && key !== "mobile" && key !== "hidden") sink.report("E-031", `responsive.${key}`);
  }
  for (const dev of DEVICES) {
    const ov = raw[dev];
    if (ov === undefined) continue;
    if (!isRecord(ov)) {
      sink.report("E-031", `responsive.${dev}`);
      continue;
    }
    for (const sec of Object.keys(ov)) {
      const secPath = `responsive.${dev}.${sec}`;
      if (!isSection(sec)) {
        sink.report("E-031", secPath);
        continue;
      }
      const secValue = ov[sec];
      if (!isRecord(secValue)) {
        sink.report("E-031", secPath);
        continue;
      }
      const table = fieldTable(ctx.entry, sec);
      for (const key of Object.keys(secValue)) {
        if (FORBIDDEN_KEYS.has(key)) continue;
        const spec = getField(table, key);
        const path = `${secPath}.${key}`;
        if (!spec) sink.report("E-020", path);
        else if (!spec.r) sink.report("E-031", path);
        else validateFieldValue(spec, secValue[key], path, ctx.fieldCtx);
      }
    }
  }
  const hidden = raw.hidden;
  if (hidden !== undefined) {
    if (!isRecord(hidden)) {
      sink.report("E-031", "responsive.hidden");
    } else {
      for (const key of Object.keys(hidden)) {
        if (key !== "desktop" && key !== "tablet" && key !== "mobile") sink.report("E-031", `responsive.hidden.${key}`);
        else if (hidden[key] !== true) sink.report("E-020", `responsive.hidden.${key}`);
      }
      if (hidden.desktop === true && hidden.tablet === true && hidden.mobile === true) sink.report("E-033", "responsive.hidden");
    }
  }
}

/** V-032: a row container must declare its mobile direction (F7). */
function checkRowDirection(node: WbNodeInput, ctx: NodeContext): void {
  const baseDir = hasOwn(node.style, "direction") ? node.style.direction : undefined;
  if (typeof baseDir === "string" && ROW.has(baseDir) && getField(ctx.entry.style, "direction")) {
    const mobile = node.responsive.mobile?.style;
    if (!mobile || mobile.direction === undefined) ctx.sink.report("E-032", "responsive.mobile.style.direction");
  }
}

/** V-034: a tablet/mobile override equal to the inherited value. */
function checkRedundantOverrides(node: WbNodeInput, ctx: NodeContext): void {
  const rowBase = typeof node.style.direction === "string" && ROW.has(node.style.direction);
  for (const dev of DEVICES) {
    const ov = node.responsive[dev];
    if (!ov) continue;
    for (const sec of SECTIONS) {
      const values = ov[sec];
      if (!values) continue;
      for (const key of Object.keys(values)) {
        if (sec === "style" && key === "direction" && rowBase) continue; // required by V-032, not redundant
        const own = values[key];
        const baseValue = hasOwn(node[sec], key) ? node[sec][key] : undefined;
        const tablet = dev === "mobile" ? node.responsive.tablet?.[sec] : undefined;
        const inherited = tablet && hasOwn(tablet, key) ? tablet[key] : baseValue;
        if (own === undefined || inherited === undefined) continue;
        if (canonicalJson(own) === canonicalJson(inherited)) ctx.sink.report("W-034", `responsive.${dev}.${sec}.${key}`);
      }
    }
  }
}

function checkTokens(node: WbNodeInput, rawTokens: unknown, ctx: NodeContext): void {
  if (rawTokens === undefined) return;
  if (!isRecord(rawTokens)) {
    ctx.sink.report("E-020", "tokens");
    return;
  }
  const { sink, opts } = ctx;
  for (const path of Object.keys(rawTokens)) {
    const tokenPath = `tokens.${path}`;
    const id = rawTokens[path];
    const ref = parsePropertyPath(path);
    if (!ref) {
      sink.report("E-020", tokenPath);
      continue;
    }
    const table = fieldTable(ctx.entry, ref.section);
    const spec = getField(table, ref.key);
    if (!spec) {
      sink.report("E-020", tokenPath);
      continue;
    }
    if (ref.device && !spec.r) sink.report("E-031", tokenPath);
    const wanted = tokenKindOf(spec);
    if (!wanted) {
      sink.report("E-020", tokenPath);
      continue;
    }
    const parsed = parseTokenId(id);
    if (!parsed) sink.report("E-043", tokenPath);
    else {
      if (parsed.kind !== wanted) sink.report("E-043", tokenPath);
      if (opts.tokenIds && typeof id === "string" && !opts.tokenIds.has(id)) sink.report("E-043", tokenPath);
    }
    // V-042: token and literal at the same path.
    if (valueAt(node, ref) !== undefined) sink.report("E-042", path);
  }
}

function hasToken(rawTokens: JsonObject | undefined, path: string): boolean {
  return rawTokens !== undefined && hasOwn(rawTokens, path) && typeof rawTokens[path] === "string";
}

function checkGlobals(node: WbNodeInput, rawTokens: JsonObject | undefined, ctx: NodeContext): void {
  // V-041: a G control must carry a token or a literal; empty falls back to the kit default (F2).
  for (const [key, spec] of Object.entries(ctx.entry.style)) {
    if (!spec.g) continue;
    const literal = hasOwn(node.style, key) ? node.style[key] : undefined;
    if (literal === undefined && !hasToken(rawTokens, `style.${key}`)) ctx.sink.report("E-041", `style.${key}`);
  }
}

function checkAssets(rawAssets: unknown, ctx: NodeContext): void {
  const { sink, opts } = ctx;
  const present = new Set<string>();
  if (rawAssets !== undefined && !isRecord(rawAssets)) {
    sink.report("E-020", "assets");
    return;
  }
  for (const path of Object.keys(rawAssets ?? {})) {
    const assetPath = `assets.${path}`;
    const ref = parsePropertyPath(path);
    const spec = ref && !ref.device && ref.section !== "advanced" ? getField(fieldTable(ctx.entry, ref.section), ref.key) : undefined;
    if (!ref || !spec || spec.kind.k !== "asset") {
      sink.report(ref?.device ? "E-031" : "E-020", assetPath);
      continue;
    }
    present.add(path);
    const value = isRecord(rawAssets) ? rawAssets[path] : undefined;
    if (!isRecord(value)) {
      sink.report("E-020", assetPath);
      continue;
    }
    for (const k of Object.keys(value)) {
      if (!["assetId", "alt", "decorative"].includes(k)) sink.report("E-020", `${assetPath}.${k}`);
    }
    const assetId = value.assetId;
    if (typeof assetId !== "string" || !ASSET_ID_RE.test(assetId)) {
      sink.report("E-070", `${assetPath}.assetId`);
    } else if (opts.assets) {
      const found = opts.assets.get(assetId);
      if (!found || found.bytes > MAX_ASSET_BYTES) sink.report("E-070", `${assetPath}.assetId`);
    }
    const alt = value.alt;
    const decorative = value.decorative;
    if (alt !== undefined) {
      if (typeof alt !== "string") sink.report("E-020", `${assetPath}.alt`);
      else {
        if (alt.length > 250 || alt !== alt.normalize("NFC")) sink.report("E-021", `${assetPath}.alt`);
        if (findTextViolations(alt, "plain").length > 0) {
          sink.report(ctx.opts.textMode === "compile" ? "E-052" : ctx.opts.textMode === "ai" || ctx.opts.textMode === "import" ? "W-051" : "E-051", `${assetPath}.alt`);
        }
      }
    }
    if (decorative !== undefined && typeof decorative !== "boolean") sink.report("E-020", `${assetPath}.decorative`);
    if (spec.kind.altRequired) {
      const hasAlt = typeof alt === "string" && alt.trim().length > 0;
      if (decorative === true ? hasAlt : !hasAlt) sink.report("E-071", assetPath);
    }
  }
  for (const [key, spec] of Object.entries(ctx.entry.content)) {
    if (spec.kind.k === "asset" && spec.required && !present.has(`content.${key}`)) sink.report("E-070", `assets.content.${key}`);
  }
  for (const [key, spec] of Object.entries(ctx.entry.style)) {
    if (spec.kind.k === "asset" && spec.required && !present.has(`style.${key}`)) sink.report("E-070", `assets.style.${key}`);
  }
}

/** A video node needs a YouTube URL with an 11-character id (E-020 on content.youtubeUrl). */
function checkVideoUrl(node: WbNodeInput, sink: IssueSink): void {
  if (node.type !== "video") return;
  const url = node.content.youtubeUrl;
  if (typeof url === "string" && url.length > 0 && youtubeId(url) === null) sink.report("E-020", "content.youtubeUrl");
}

function validateNodeBody(node: WbNodeInput, raw: JsonObject, entry: CatalogueEntry, opts: ValidateOptions, sink: IssueSink): void {
  const fieldCtx: FieldCtx = {
    report: (code, path) => sink.report(code, path),
    fonts: opts.fonts ?? DEFAULT_FONTS,
    palette: opts.palette ?? new Set<string>(),
    textMode: opts.textMode ?? "editor",
  };
  const ctx: NodeContext = { entry, opts, fieldCtx, sink };
  for (const section of SECTIONS) checkSection(node, section, ctx);
  checkResponsive(raw.responsive, ctx);
  checkRowDirection(node, ctx);
  checkRedundantOverrides(node, ctx);
  const rawTokens = isRecord(raw.tokens) ? raw.tokens : undefined;
  checkTokens(node, raw.tokens, ctx);
  checkGlobals(node, rawTokens, ctx);
  checkAssets(raw.assets, ctx);
  checkVideoUrl(node, sink);
  for (const section of SECTIONS) scanForbidden(node[section], section, (c, p) => sink.report(c, p));
  scanForbidden(raw.responsive, "responsive", (c, p) => sink.report(c, p));
}

function validateSettings(raw: unknown, kind: DocumentKind, opts: ValidateOptions, sink: IssueSink): DocumentSettings {
  const out: DocumentSettings = { title: "", slug: "", template: "elementor_header_footer", hideTitle: true };
  if (!isRecord(raw)) {
    sink.report("E-001", "settings");
    return out;
  }
  for (const key of Object.keys(raw)) {
    if (!["title", "slug", "template", "hideTitle", "bodyBackgroundToken"].includes(key)) sink.report("E-020", `settings.${key}`);
  }
  const { title, slug, template, hideTitle, bodyBackgroundToken } = raw;
  if (typeof title !== "string" || title.length < 1 || title.length > 120) sink.report("E-021", "settings.title");
  else {
    out.title = title;
    if (title !== title.normalize("NFC")) sink.report("E-021", "settings.title");
    if (findTextViolations(title, "plain").length > 0) {
      sink.report(opts.textMode === "compile" ? "E-052" : opts.textMode === "ai" || opts.textMode === "import" ? "W-051" : "E-051", "settings.title");
    }
  }
  if (kind === "page") {
    if (typeof slug !== "string" || !SLUG_RE.test(slug)) sink.report("E-020", "settings.slug");
    else out.slug = slug;
  } else if (slug !== undefined && slug !== "") sink.report("E-020", "settings.slug");
  if (!isTemplate(template)) sink.report("E-020", "settings.template");
  else out.template = template;
  if (typeof hideTitle !== "boolean") sink.report("E-020", "settings.hideTitle");
  else out.hideTitle = hideTitle;
  if (bodyBackgroundToken !== undefined) {
    const parsed = parseTokenId(bodyBackgroundToken);
    if (!parsed || parsed.kind !== "color") sink.report("E-043", "settings.bodyBackgroundToken");
    else if (typeof bodyBackgroundToken === "string") {
      out.bodyBackgroundToken = bodyBackgroundToken;
      if (opts.tokenIds && !opts.tokenIds.has(bodyBackgroundToken)) sink.report("E-043", "settings.bodyBackgroundToken");
    }
  }
  return out;
}

interface ParsedNode {
  input: WbNodeInput;
  raw: JsonObject;
}

/** Builds a WbNodeInput from untrusted JSON. Shape problems are reported; the node is still returned. */
function readNode(key: string, raw: JsonObject, sink: IssueSink): ParsedNode {
  const at = (field: string) => `nodes.${key}.${field}`;
  for (const k of Object.keys(raw)) {
    if (!NODE_KEYS.has(k)) sink.report("E-020", at(k));
  }
  if (raw.opaque !== undefined) sink.report("E-020", at("opaque")); // opaque nodes are P1
  const recordField = (field: string): JsonObject => {
    const v = raw[field];
    if (v === undefined) return {};
    if (!isRecord(v)) {
      sink.report("E-020", at(field));
      return {};
    }
    return v;
  };
  let children: NodeId[] = [];
  if (raw.children !== undefined) {
    if (!Array.isArray(raw.children) || raw.children.some((c) => typeof c !== "string")) sink.report("E-020", at("children"));
    else children = raw.children.filter((c): c is string => typeof c === "string");
  }
  let parentId: NodeId | null = null;
  if (raw.parentId === null) parentId = null;
  else if (typeof raw.parentId === "string") parentId = raw.parentId;
  else sink.report("E-003", at("parentId"));
  const input: WbNodeInput = {
    id: typeof raw.id === "string" ? raw.id : key,
    type: typeof raw.type === "string" ? raw.type : "",
    parentId,
    children,
    content: recordField("content"),
    style: recordField("style"),
    advanced: recordField("advanced"),
    responsive: toResponsive(raw.responsive),
    tokens: strRecord(raw.tokens),
    assets: toAssetRefs(raw.assets),
  };
  return { input, raw };
}

export function validateDocument(input: unknown, opts: ValidateOptions = {}): ValidateResult {
  const sink = new IssueSink();
  const finish = (doc: WbDocument | null): ValidateResult => {
    const issues = sink.list;
    const errorCount = issues.filter((i) => i.severity === "error").length;
    return { doc, issues, errorCount, warningCount: issues.length - errorCount, ok: errorCount === 0 };
  };

  // V-010: serialised size, measured on the input as received.
  let serialised: string | undefined;
  try {
    serialised = JSON.stringify(input);
  } catch {
    serialised = undefined;
  }
  if (serialised === undefined) {
    sink.report("E-001", "$");
    return finish(null);
  }
  if (Buffer.byteLength(serialised, "utf8") > TREE_LIMITS.maxDocumentBytes) {
    sink.report("E-010", "$");
    return finish(null);
  }
  const rawDoc: unknown = JSON.parse(serialised); // a private copy; the caller's object is never touched

  // V-001: envelope.
  if (!isRecord(rawDoc)) {
    sink.report("E-001", "$");
    return finish(null);
  }
  if (rawDoc.schemaVersion !== SCHEMA_VERSION) sink.report("E-001", "schemaVersion");
  const kind = isKind(rawDoc.kind) ? rawDoc.kind : null;
  if (!kind) sink.report("E-001", "kind");
  if (typeof rawDoc.pageId !== "string" || rawDoc.pageId.length < 1 || rawDoc.pageId.length > 64) sink.report("E-001", "pageId");
  if (typeof rawDoc.revision !== "number" || !Number.isInteger(rawDoc.revision) || rawDoc.revision < 0) sink.report("E-001", "revision");
  if (!Array.isArray(rawDoc.roots)) sink.report("E-001", "roots");
  if (!isRecord(rawDoc.nodes)) sink.report("E-001", "nodes");
  if (sink.list.length > 0 || !kind || !Array.isArray(rawDoc.roots) || !isRecord(rawDoc.nodes)) {
    validateSettings(rawDoc.settings, kind ?? "page", opts, sink);
    return finish(null);
  }
  const catalogue = opts.catalogue ?? CATALOGUE;
  const settings = validateSettings(rawDoc.settings, kind, opts, sink);
  let fatal = false;

  // Parse nodes (sorted keys keep the issue order deterministic).
  const nodeKeys = Object.keys(rawDoc.nodes).sort();
  if (nodeKeys.length > TREE_LIMITS.maxNodes) sink.report("E-010", "nodes");
  const parsed = new Map<NodeId, ParsedNode>();
  for (const key of nodeKeys) {
    const rawNode = rawDoc.nodes[key];
    if (!isNodeId(key)) {
      sink.report("E-002", `nodes.${key}`);
      fatal = true;
      continue;
    }
    if (!isRecord(rawNode)) {
      sink.report("E-020", `nodes.${key}`);
      fatal = true;
      continue;
    }
    if (rawNode.id !== key) {
      sink.report("E-002", `nodes.${key}.id`);
      fatal = true;
    }
    parsed.set(key, readNode(key, rawNode, sink));
  }
  const nodes = new Map<NodeId, WbNodeInput>(Array.from(parsed).map(([id, p]) => [id, p.input]));

  // V-002: uniqueness across the project, repeater ids included.
  const seenIds = new Map<string, string>(); // id -> first path
  const claimId = (id: string, path: string): void => {
    if (!isNodeId(id)) {
      sink.report("E-002", path);
      fatal = true;
      return;
    }
    if ((opts.otherIds && opts.otherIds.has(id)) || seenIds.has(id)) {
      sink.report("E-002", path);
      fatal = true;
      return;
    }
    seenIds.set(id, path);
  };
  for (const [id, n] of Array.from(nodes)) {
    claimId(id, `nodes.${id}.id`);
    repeaterIds(n.content).forEach((rid, i) => claimId(rid, `nodes.${id}.content.items[${i}].id`));
  }

  // V-003: parent/child links and single appearance.
  const roots = rawDoc.roots;
  const appearances = new Map<string, number>();
  const bump = (id: string): void => void appearances.set(id, (appearances.get(id) ?? 0) + 1);
  roots.forEach((r) => typeof r === "string" && bump(r));
  nodes.forEach((n) => n.children.forEach(bump));
  const rootIds: NodeId[] = [];
  roots.forEach((r, i) => {
    const path = `roots[${i}]`;
    if (typeof r !== "string" || !isNodeId(r)) {
      sink.report("E-002", path);
      fatal = true;
      return;
    }
    rootIds.push(r);
    const n = nodes.get(r);
    if (!n) sink.report("E-003", path);
    else if (n.parentId !== null) sink.report("E-003", path);
    if (!n || n.parentId !== null || (appearances.get(r) ?? 0) !== 1) {
      sink.report("E-003", path);
      fatal = true;
    }
  });
  for (const [id, n] of Array.from(nodes)) {
    n.children.forEach((c, i) => {
      const path = `nodes.${id}.children[${i}]`;
      const child = nodes.get(c);
      if (!isNodeId(c)) {
        sink.report("E-002", path);
        fatal = true;
      } else if (!child || child.parentId !== id || (appearances.get(c) ?? 0) !== 1) {
        sink.report("E-003", path);
        fatal = true;
      }
    });
    if (n.parentId !== null) {
      const parent = nodes.get(n.parentId);
      if (!parent || !parent.children.includes(id)) {
        sink.report("E-003", `nodes.${id}.parentId`);
        fatal = true;
      }
    }
  }

  // V-004: cycles (colour DFS over every node) and orphans (not reachable from roots).
  const colour = new Map<NodeId, 1 | 2>();
  for (const start of Array.from(nodes.keys())) {
    if (colour.has(start)) continue;
    const stack: { id: NodeId; next: number }[] = [{ id: start, next: 0 }];
    colour.set(start, 1);
    while (stack.length > 0) {
      const top = stack[stack.length - 1];
      if (!top) break;
      const kids = nodes.get(top.id)?.children ?? [];
      if (top.next >= kids.length) {
        colour.set(top.id, 2);
        stack.pop();
        continue;
      }
      const c = kids[top.next++];
      if (c === undefined || !nodes.has(c)) continue;
      const state = colour.get(c);
      if (state === 1) {
        sink.report("E-004", `nodes.${top.id}.children`);
        fatal = true;
      } else if (state === undefined) {
        colour.set(c, 1);
        stack.push({ id: c, next: 0 });
      }
    }
  }
  const depth = new Map<NodeId, number>();
  const walk: NodeId[] = [];
  for (const r of rootIds) {
    if (nodes.has(r) && !depth.has(r)) {
      depth.set(r, 1);
      walk.push(r);
    }
  }
  while (walk.length > 0) {
    const id = walk.pop();
    if (id === undefined) break;
    const d = depth.get(id) ?? 1;
    for (const c of nodes.get(id)?.children ?? []) {
      if (nodes.has(c) && !depth.has(c)) {
        depth.set(c, d + 1);
        walk.push(c);
      }
    }
  }
  for (const id of Array.from(nodes.keys())) {
    if (!depth.has(id)) {
      sink.report("E-004", `nodes.${id}`);
      fatal = true;
    }
  }

  // V-010 depth and children count; V-005 type; V-011 children rule; V-012 roots.
  const entries = new Map<NodeId, CatalogueEntry>();
  for (const [id, n] of Array.from(nodes)) {
    const entry = getEntry(n.type, catalogue);
    if (!entry) {
      sink.report("E-005", `nodes.${id}.type`);
      if (n.type === "html") sink.report("E-050", `nodes.${id}.type`);
      fatal = true;
    } else entries.set(id, entry);
    if ((depth.get(id) ?? 0) === TREE_LIMITS.maxDepth + 1) sink.report("E-010", `nodes.${id}`);
    if (n.children.length > TREE_LIMITS.maxChildren) sink.report("E-010", `nodes.${id}.children`);
    if (entry) {
      if (entry.children === "none" && n.children.length > 0) sink.report("E-011", `nodes.${id}.children`);
      if (entry.children === "items") {
        const items = n.content.items;
        if (!Array.isArray(items) || items.length !== n.children.length) sink.report("E-011", `nodes.${id}.children`);
        for (const c of n.children) {
          if (nodes.get(c)?.type !== "container") sink.report("E-011", `nodes.${id}.children`);
        }
      }
      if (opts.checkDerived) {
        const rawEl = parsed.get(id)?.raw.el;
        if (rawEl !== undefined && canonicalJson(rawEl) !== canonicalJson(entry.el)) sink.report("E-005", `nodes.${id}.el`);
      }
    }
  }
  const rootTypes = rootIds.map((r) => nodes.get(r)?.type);
  if (kind === "page" || kind === "section-template") {
    rootTypes.forEach((t, i) => {
      if (t !== "container") sink.report("E-012", `roots[${i}]`);
    });
    if (kind === "section-template" && rootIds.length !== 1) sink.report("E-012", "roots");
  } else {
    const hello = kind === "header" ? "hello-header" : "hello-footer";
    const freeOk = rootIds.length === 1 && rootTypes[0] === hello;
    const proOk = opts.proTemplates === true && rootIds.length > 0 && rootTypes.every((t) => t === "container");
    if (!freeOk && !proOk) sink.report("E-012", "roots");
  }

  // Per-node rules.
  const finalNodes: Record<NodeId, WbNode> = {};
  const nodeIssues = new Map<NodeId, TreeIssue[]>();
  for (const [id, n] of Array.from(nodes)) {
    const entry = entries.get(id);
    const nodeSink = new IssueSink();
    const p = parsed.get(id);
    if (entry && p) validateNodeBody(n, p.raw, entry, opts, nodeSink);
    nodeIssues.set(id, nodeSink.list);
    for (const issue of nodeSink.list) sink.report(issue.code, `nodes.${id}.${issue.path}`);
  }
  if (fatal) return finish(null);

  for (const [id, n] of Array.from(nodes)) {
    const entry = entries.get(id);
    if (!entry) return finish(null);
    const issues = nodeIssues.get(id) ?? [];
    const status = issues.some((i) => i.severity === "error") ? "error" : issues.length > 0 ? "warning" : "ok";
    const full: WbNode = {
      ...n,
      el: { ...entry.el },
      compat: { requires: [...entry.requires], minElementor: MIN_ELEMENTOR },
      validation: { status, issues: issues.slice(0, TREE_LIMITS.maxIssuesPerNode) },
      h: "",
    };
    full.h = computeNodeHash(full);
    finalNodes[id] = full;
  }
  const doc: WbDocument = {
    schemaVersion: SCHEMA_VERSION,
    pageId: String(rawDoc.pageId),
    kind,
    revision: Number(rawDoc.revision),
    roots: rootIds,
    nodes: finalNodes,
    settings,
    treeHash: "",
  };
  doc.treeHash = computeTreeHashes(doc).treeHash;
  return finish(doc);
}
