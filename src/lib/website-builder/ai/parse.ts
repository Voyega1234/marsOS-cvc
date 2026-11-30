/**
 * Strict JSON extraction and one validator per operation.
 * A validator returns a typed value or a list of problems. Unknown keys are dropped, strings are trimmed and
 * capped, enums are checked. Nothing here knows about a document: node-level checks live in operations.ts.
 */
import type { DesignOverrides } from "../design-library-types";
import { DESIGN_FONT_CHOICES } from "../design-library-types";
import { stripDecorationIn } from "../humanizer";
import type { BrandColor, CompanyProfileDto } from "../types";

export type Validated<T> = { ok: true; value: T; dropped: string[] } | { ok: false; problems: string[] };

const fail = (...problems: string[]): { ok: false; problems: string[] } => ({ ok: false, problems });

export const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

const HEX_RE = /^#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?$/;
export const isHexColor = (v: unknown): v is string => typeof v === "string" && HEX_RE.test(v);

/** Trimmed string capped at `max`; anything that is not a string becomes "". */
export function capStr(v: unknown, max: number): string {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

function strList(v: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const x of v) {
    const s = capStr(x, maxLen);
    if (s && out.indexOf(s) < 0) out.push(s);
    if (out.length >= maxItems) break;
  }
  return out;
}

/** Accepts one fenced ```json block or a bare object. Prose around it, arrays and other values are rejected. */
export function parseJsonObject(text: string): { ok: true; value: Record<string, unknown> } | { ok: false; problem: string } {
  const t = typeof text === "string" ? text.trim() : "";
  if (!t) return { ok: false, problem: "empty answer" };
  let body = t;
  if (t.startsWith("```")) {
    const m = /^```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n?```$/i.exec(t);
    if (!m) return { ok: false, problem: "unterminated or malformed code fence" };
    body = (m[1] ?? "").trim();
  }
  if (!body.startsWith("{") || !body.endsWith("}")) return { ok: false, problem: "answer is not a single JSON object" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch (e) {
    return { ok: false, problem: `invalid JSON: ${e instanceof Error ? e.message.slice(0, 120) : "parse error"}` };
  }
  if (!isObj(parsed)) return { ok: false, problem: "answer is not a JSON object" };
  return { ok: true, value: parsed };
}

// ---------- company analysis ----------

export type CompanyAnalysisFields = Partial<
  Pick<CompanyProfileDto, "businessSummary" | "services" | "targetAudience" | "toneOfVoice" | "sellingPoints" | "brandColors" | "brandFonts">
>;
export interface CompanyAnalysis extends CompanyAnalysisFields {
  /** What the text did not say. */
  unknown: string[];
}

export function validateCompanyAnalysis(data: unknown): Validated<CompanyAnalysis> {
  if (!isObj(data)) return fail("answer is not an object");
  const out: CompanyAnalysis = { unknown: strList(data.unknown, 20, 120) };
  const dropped: string[] = [];
  const text = (key: "businessSummary" | "targetAudience" | "toneOfVoice", min: number, max: number): void => {
    const s = capStr(stripDecorationIn(data[key]), max);
    if (s.length >= min) out[key] = s;
    else if (data[key] !== undefined) dropped.push(key);
  };
  text("businessSummary", 10, 1500);
  text("targetAudience", 3, 600);
  text("toneOfVoice", 3, 300);
  const lists: Array<["services" | "sellingPoints" | "brandFonts", number, number]> = [
    ["services", 20, 120],
    ["sellingPoints", 10, 200],
    ["brandFonts", 4, 60],
  ];
  for (const [key, n, len] of lists) {
    // Font names are identifiers and stay as they are; services and selling points are copy.
    const raw = key !== "brandFonts" && Array.isArray(data[key]) ? (data[key] as unknown[]).map((x) => stripDecorationIn(x)) : data[key];
    const l = strList(raw, n, len);
    if (l.length) out[key] = l;
    else if (data[key] !== undefined) dropped.push(key);
  }
  if (Array.isArray(data.brandColors)) {
    const colors: BrandColor[] = [];
    for (const c of data.brandColors) {
      if (!isObj(c) || !isHexColor(c.value)) continue;
      colors.push({ name: capStr(c.name, 40) || "Colour", value: c.value.toUpperCase() });
      if (colors.length >= 8) break;
    }
    if (colors.length) out.brandColors = colors;
    else dropped.push("brandColors");
  }
  return { ok: true, value: out, dropped };
}

// ---------- design direction ----------

export interface DesignPick {
  libraryId: string;
  reason: string;
  overrides?: DesignOverrides;
}

const COLOR_ROLES = ["background", "surface", "text", "mutedText", "accent", "accentText", "border"] as const;

export function validateDesignDirection(data: unknown, candidateIds: ReadonlySet<string>): Validated<DesignPick[]> {
  if (!isObj(data) || !Array.isArray(data.picks)) return fail("missing 'picks' array");
  const dropped: string[] = [];
  const picks: DesignPick[] = [];
  for (const p of data.picks) {
    if (!isObj(p)) {
      dropped.push("pick: not an object");
      continue;
    }
    const id = capStr(p.libraryId, 64);
    if (!id || !candidateIds.has(id)) {
      dropped.push(`pick: libraryId '${id.slice(0, 40)}' is not a candidate`);
      continue;
    }
    if (picks.some((x) => x.libraryId === id)) continue;
    const pick: DesignPick = { libraryId: id, reason: capStr(p.reason, 300) };
    if (isObj(p.overrides)) {
      const o: DesignOverrides = {};
      const fonts = DESIGN_FONT_CHOICES as readonly string[];
      for (const key of ["headingFont", "bodyFont"] as const) {
        const f = capStr(p.overrides[key], 60);
        if (f && fonts.indexOf(f) >= 0) o[key] = f;
      }
      if (isObj(p.overrides.colors)) {
        const colors: NonNullable<DesignOverrides["colors"]> = {};
        for (const role of COLOR_ROLES) {
          const v = (p.overrides.colors as Record<string, unknown>)[role];
          if (isHexColor(v)) colors[role] = v.toUpperCase();
        }
        if (Object.keys(colors).length) o.colors = colors;
      }
      if (Object.keys(o).length) pick.overrides = o;
    }
    picks.push(pick);
    if (picks.length >= 3) break;
  }
  return { ok: true, value: picks, dropped };
}

// ---------- site copy ----------

export interface CopyUpdate {
  nodeId: string;
  field: string;
  text: string;
}

export function validateCopyList(data: unknown): Validated<CopyUpdate[]> {
  if (!isObj(data) || !Array.isArray(data.updates)) return fail("missing 'updates' array");
  const dropped: string[] = [];
  const out: CopyUpdate[] = [];
  for (const u of data.updates.slice(0, 200)) {
    if (!isObj(u) || typeof u.nodeId !== "string" || typeof u.field !== "string" || typeof u.text !== "string") {
      dropped.push("update: malformed");
      continue;
    }
    // Text is not trimmed or capped here: operations.ts checks it against the catalogue limit of the field.
    out.push({ nodeId: u.nodeId.trim().slice(0, 16), field: u.field.trim().slice(0, 40), text: u.text });
  }
  return { ok: true, value: out, dropped };
}

// ---------- critique ----------

export const SEVERITIES = ["low", "medium", "high"] as const;
export const AREAS = ["copy", "design", "seo", "accessibility", "structure", "conversion", "mobile"] as const;
export type Severity = (typeof SEVERITIES)[number];
export type Area = (typeof AREAS)[number];

export interface Finding {
  nodeId?: string;
  severity: Severity;
  area: Area;
  message: string;
  suggestion: string;
}
export interface Critique {
  score: number;
  findings: Finding[];
}

export function validateCritique(data: unknown, nodeIds: ReadonlySet<string>): Validated<Critique> {
  if (!isObj(data)) return fail("answer is not an object");
  const score = data.score;
  if (typeof score !== "number" || !Number.isFinite(score)) return fail("'score' must be a number from 0 to 100");
  const dropped: string[] = [];
  const findings: Finding[] = [];
  const raw = Array.isArray(data.findings) ? data.findings : [];
  for (const f of raw) {
    if (!isObj(f)) continue;
    const severity = (SEVERITIES as readonly string[]).indexOf(String(f.severity)) >= 0 ? (f.severity as Severity) : null;
    const area = (AREAS as readonly string[]).indexOf(String(f.area)) >= 0 ? (f.area as Area) : null;
    const message = capStr(f.message, 300);
    if (!severity || !area || !message) {
      dropped.push("finding: bad severity, area or message");
      continue;
    }
    const finding: Finding = { severity, area, message, suggestion: capStr(f.suggestion, 300) };
    const nodeId = capStr(f.nodeId, 16);
    if (nodeId) {
      if (nodeIds.has(nodeId)) finding.nodeId = nodeId;
      else dropped.push(`finding: unknown nodeId '${nodeId}' removed`);
    }
    findings.push(finding);
    if (findings.length >= 30) break;
  }
  return { ok: true, value: { score: Math.max(0, Math.min(100, Math.round(score))), findings }, dropped };
}

// ---------- seo meta ----------

export interface SeoMeta {
  title: string;
  metadesc: string;
  focuskw: string;
}

const plain = (v: unknown, max: number): string => capStr(typeof v === "string" ? v.replace(/[<>]/g, "").replace(/\s+/g, " ") : v, max);

export function validateSeoMeta(data: unknown): Validated<SeoMeta> {
  if (!isObj(data)) return fail("answer is not an object");
  const title = plain(stripDecorationIn(data.title, { dash: "title" }), 60);
  const metadesc = plain(stripDecorationIn(data.metadesc), 155);
  const focuskw = plain(stripDecorationIn(data.focuskw), 60);
  const problems: string[] = [];
  if (!title) problems.push("'title' is missing");
  if (!metadesc) problems.push("'metadesc' is missing");
  if (problems.length) return { ok: false, problems };
  return { ok: true, value: { title, metadesc, focuskw }, dropped: [] };
}

// ---------- chat edit ----------

export const MAX_CHAT_EDITS = 40;
export const MAX_INSERT_NODES = 40;

export interface InsertSpec {
  type: string;
  content?: Record<string, unknown>;
  style?: Record<string, unknown>;
  tokens?: Record<string, string>;
  assetId?: string;
  alt?: string;
  children?: InsertSpec[];
}

export type ChatEdit =
  | { kind: "setText"; nodeId: string; field: string; text: string }
  | { kind: "setStyle"; nodeId: string; field: string; token?: string; value?: unknown }
  | {
      kind: "setSpacing";
      nodeId: string;
      target: "padding" | "margin" | "gap";
      token?: string;
      all?: number;
      top?: number;
      right?: number;
      bottom?: number;
      left?: number;
      row?: number;
      column?: number;
    }
  | { kind: "setVisibility"; nodeId: string; device: "desktop" | "tablet" | "mobile"; hidden: boolean }
  | { kind: "setLink"; nodeId: string; url: string }
  | { kind: "move"; nodeId: string; index: number }
  | { kind: "duplicate"; nodeId: string }
  | { kind: "delete"; nodeId: string }
  | { kind: "insert"; parentId: string; index?: number; node: InsertSpec };

export const EDIT_KINDS = ["setText", "setStyle", "setSpacing", "setVisibility", "setLink", "move", "duplicate", "delete", "insert"] as const;

export interface ChatEditAnswer {
  summary: string;
  refused?: string;
  edits: ChatEdit[];
}

const num = (v: unknown, min: number, max: number): number | undefined =>
  typeof v === "number" && Number.isFinite(v) && v >= min && v <= max ? v : undefined;

/** A literal for setStyle / insert style: scalar or a small JSON structure. Anything bigger is dropped. */
function literal(v: unknown): unknown {
  if (v === undefined) return undefined;
  let s: string | undefined;
  try {
    s = JSON.stringify(v);
  } catch {
    s = undefined;
  }
  return s !== undefined && s.length <= 1000 ? (JSON.parse(s) as unknown) : undefined;
}

function insertSpec(v: unknown, depth: number, counter: { n: number }): InsertSpec | null {
  if (!isObj(v) || depth > 3) return null;
  const type = capStr(v.type, 30);
  if (!type) return null;
  counter.n += 1;
  if (counter.n > MAX_INSERT_NODES) return null;
  const spec: InsertSpec = { type };
  if (isObj(v.content)) spec.content = literal(v.content) as Record<string, unknown>;
  if (isObj(v.style)) spec.style = literal(v.style) as Record<string, unknown>;
  if (isObj(v.tokens)) {
    const t: Record<string, string> = {};
    for (const k of Object.keys(v.tokens).slice(0, 12)) {
      const tv = (v.tokens as Record<string, unknown>)[k];
      if (typeof tv === "string") t[k] = tv.slice(0, 60);
    }
    spec.tokens = t;
  }
  if (typeof v.assetId === "string") spec.assetId = v.assetId.slice(0, 64);
  if (typeof v.alt === "string") spec.alt = capStr(v.alt, 200);
  if (Array.isArray(v.children)) {
    const kids: InsertSpec[] = [];
    for (const c of v.children.slice(0, 20)) {
      const k = insertSpec(c, depth + 1, counter);
      if (k) kids.push(k);
    }
    spec.children = kids;
  }
  return spec;
}

function oneEdit(e: Record<string, unknown>): ChatEdit | string {
  const kind = String(e.kind);
  const id = (k: string): string => capStr(e[k], 16);
  switch (kind) {
    case "setText":
      return id("nodeId") && typeof e.field === "string" && typeof e.text === "string"
        ? { kind, nodeId: id("nodeId"), field: capStr(e.field, 40), text: e.text }
        : "setText: needs nodeId, field, text";
    case "setStyle": {
      const token = capStr(e.token, 60);
      const value = literal(e.value);
      if (!id("nodeId") || !capStr(e.field, 40) || (!token && value === undefined)) return "setStyle: needs nodeId, field and a token or value";
      return { kind, nodeId: id("nodeId"), field: capStr(e.field, 40), ...(token ? { token } : {}), ...(value !== undefined ? { value } : {}) };
    }
    case "setSpacing": {
      const target = e.target === "padding" || e.target === "margin" || e.target === "gap" ? e.target : null;
      if (!id("nodeId") || !target) return "setSpacing: needs nodeId and target padding|margin|gap";
      const out: Extract<ChatEdit, { kind: "setSpacing" }> = { kind, nodeId: id("nodeId"), target };
      const token = capStr(e.token, 60);
      if (token) out.token = token;
      const min = target === "margin" ? -400 : 0;
      for (const k of ["all", "top", "right", "bottom", "left", "row", "column"] as const) {
        const n = num(e[k], min, 400);
        if (n !== undefined) out[k] = n;
      }
      return out;
    }
    case "setVisibility":
      return id("nodeId") && (e.device === "desktop" || e.device === "tablet" || e.device === "mobile") && typeof e.hidden === "boolean"
        ? { kind, nodeId: id("nodeId"), device: e.device, hidden: e.hidden }
        : "setVisibility: needs nodeId, device, hidden";
    case "setLink":
      return id("nodeId") && typeof e.url === "string" ? { kind, nodeId: id("nodeId"), url: e.url.trim().slice(0, 2048) } : "setLink: needs nodeId and url";
    case "move": {
      const index = num(e.index, 0, 1000);
      return id("nodeId") && index !== undefined && Number.isInteger(index) ? { kind, nodeId: id("nodeId"), index } : "move: needs nodeId and integer index";
    }
    case "duplicate":
    case "delete":
      return id("nodeId") ? { kind, nodeId: id("nodeId") } : `${kind}: needs nodeId`;
    case "insert": {
      const spec = insertSpec(e.node, 0, { n: 0 });
      const index = num(e.index, 0, 1000);
      if (!id("parentId") || !spec) return "insert: needs parentId and a node";
      return { kind, parentId: id("parentId"), ...(index !== undefined && Number.isInteger(index) ? { index } : {}), node: spec };
    }
    default:
      return `unknown edit kind '${kind.slice(0, 30)}'`;
  }
}

/** More than MAX_CHAT_EDITS edits fails the whole answer; an unknown or malformed single edit is dropped. */
export function validateChatEdits(data: unknown): Validated<ChatEditAnswer> {
  if (!isObj(data)) return fail("answer is not an object");
  const summary = capStr(data.summary, 300);
  const refused = capStr(data.refused, 300);
  const rawEdits = data.edits === undefined ? [] : data.edits;
  if (!Array.isArray(rawEdits)) return fail("'edits' must be an array");
  if (rawEdits.length > MAX_CHAT_EDITS) return fail(`too many edits: ${rawEdits.length} (maximum ${MAX_CHAT_EDITS})`);
  const dropped: string[] = [];
  const edits: ChatEdit[] = [];
  for (const e of rawEdits) {
    if (!isObj(e)) {
      dropped.push("edit: not an object");
      continue;
    }
    const r = oneEdit(e);
    if (typeof r === "string") dropped.push(r);
    else edits.push(r);
  }
  return { ok: true, value: { summary, ...(refused ? { refused } : {}), edits }, dropped };
}
