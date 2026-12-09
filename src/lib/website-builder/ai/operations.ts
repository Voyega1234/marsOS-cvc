/**
 * The Website Builder AI operations. Pure async functions: (input, call) -> AiResult. The model is injected
 * (AiCaller), so everything here runs against a fake in tests and never touches the network or the database.
 *
 * The model never emits patch ops. For copy and chat edits it answers with small typed lists; this file validates
 * every entry against the catalogue and the text rules, builds the WbPatch itself, and proves it with applyPatch
 * (actor "ai") on a copy of the document. A rejected patch is returned as a failure and is never applied.
 */
import type { FieldSpec } from "../tree/catalogue";
import { CATALOGUE, fieldTable, getEntry, getField } from "../tree/catalogue";
import { hasOwn } from "../tree/guards";
import { collectDocumentIds } from "../tree/ids";
import { applyPatch } from "../tree/patch";
import type { NewNode, PatchOp, PatchSuccess, WbPatch } from "../tree/patch-types";
import { stripAiDecoration } from "../humanizer";
import { findTextViolations, isAllowedUrl } from "../tree/text";
import { isTokenId, parseTokenId } from "../tree/tokens";
import type { WbDocument, WbNode } from "../tree/types";
import type { CompanyProfileDto, ProjectLanguage } from "../types";
import type { DesignCandidate, Prompt, ProfileLite } from "./prompts";
import {
  buildChatEditPrompt, buildCompanyAnalysisPrompt, buildCritiquePrompt, buildDesignDirectionPrompt,
  buildProfileFillPrompt, buildSeoMetaPrompt, buildSiteCopyPrompt, LIMITS,
} from "./prompts";
import type { ProfileFillSource } from "./prompts";
import type { ProfileFillKey, ProfileLike } from "./profile-fill";
import { keepOnlyTargets } from "./profile-fill";
import type { ChatEdit, CompanyAnalysis, Critique, DesignPick, InsertSpec, SeoMeta, Validated } from "./parse";
import {
  isHexColor, parseJsonObject, validateChatEdits, validateCompanyAnalysis, validateCopyList, validateCritique,
  validateDesignDirection, validateSeoMeta,
} from "./parse";
import type { AiCaller, AiOperation, AiResult, AiUsage } from "./types";
import { OP } from "./types";

// ---------- shared plumbing ----------

export interface Core<T> {
  value: T;
  dropped: string[];
}

/**
 * One model call with one automatic retry when the answer is not a JSON object. The parse problem is added to the
 * second prompt. Usage is summed over the attempts. A thrown caller error is a failure (no retry).
 */
export async function callJson<T>(
  call: AiCaller,
  operation: AiOperation,
  prompt: Prompt,
  maxTokens: number,
  validate: (data: Record<string, unknown>) => Validated<T>,
  images?: readonly string[],
): Promise<AiResult<Core<T>>> {
  const usage: AiUsage = { tokens: 0, costUsd: 0, model: "" };
  let user = prompt.user;
  let lastProblem = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    let res: Awaited<ReturnType<AiCaller>>;
    try {
      res = await call({ operation, system: prompt.system, user, maxTokens, jsonMode: true, ...(images && images.length > 0 ? { images } : {}) });
    } catch (e) {
      return { ok: false, error: `model call failed: ${e instanceof Error ? e.message.slice(0, 200) : "unknown error"}`, usage };
    }
    if (Number.isFinite(res.tokens)) usage.tokens += res.tokens;
    if (Number.isFinite(res.costUsd)) usage.costUsd += res.costUsd;
    if (res.model) usage.model = res.model;
    const parsed = parseJsonObject(res.text);
    if (!parsed.ok) {
      lastProblem = parsed.problem;
      user = `${prompt.user}\n\nYour previous answer could not be used (${parsed.problem}). Answer again with exactly one JSON object of the stated shape and nothing else.`;
      continue;
    }
    const v = validate(parsed.value);
    if (!v.ok) return { ok: false, error: "invalid_answer", problems: v.problems, usage };
    return { ok: true, value: { value: v.value, dropped: v.dropped }, usage };
  }
  return { ok: false, error: "unparseable_answer", problems: [lastProblem], usage };
}

export const mapValue = <A, B>(r: AiResult<A>, f: (a: A) => B): AiResult<B> => (r.ok ? { ok: true, value: f(r.value), usage: r.usage } : r);

const jsonCopy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

function ownNode(doc: WbDocument, id: string): WbNode | undefined {
  return hasOwn(doc.nodes, id) ? doc.nodes[id] : undefined;
}

/** Token ids already used in the document, plus the allowed ones: V-043 must not fail on untouched nodes. */
function tokenIdSet(doc: WbDocument, extra: Iterable<string> = []): Set<string> {
  const s = new Set<string>();
  Object.keys(doc.nodes).forEach((id) => {
    const n = doc.nodes[id];
    if (n) Object.keys(n.tokens).forEach((p) => s.add(n.tokens[p] as string));
  });
  Array.from(extra).forEach((t) => s.add(t));
  return s;
}

/** Runs applyPatch (actor "ai") on a copy of the document. */
function prove(doc: WbDocument, patch: WbPatch, tokenIds: ReadonlySet<string>): { ok: true; success: PatchSuccess } | { ok: false; problems: string[] } {
  const copy = jsonCopy(doc);
  const r = applyPatch(copy, patch, { actor: "ai", takenIds: collectDocumentIds(copy.nodes), tokenIds });
  if (r.ok) return { ok: true, success: r };
  return { ok: false, problems: r.issues.slice(0, 20).map((i) => `${i.code} ${i.path}`) };
}

// ---------- 1. company analysis ----------

export interface AnalyseCompanyInput {
  brief: string;
  websiteText?: string;
  language: ProjectLanguage;
}

/** Suggested profile fields (only fields of CompanyProfileDto) plus `unknown`: what the text did not say. */
export async function analyseCompany(input: AnalyseCompanyInput, call: AiCaller): Promise<AiResult<CompanyAnalysis>> {
  const r = await callJson(call, OP.companyAnalysis, buildCompanyAnalysisPrompt(input), 2500, validateCompanyAnalysis);
  return mapValue(r, (c) => c.value);
}

// ---------- 1b. profile fill ----------

export interface FillCompanyProfileInput {
  current: ProfileLike;
  targets: readonly ProfileFillKey[];
  sources: readonly ProfileFillSource[];
  note?: string;
  language: ProjectLanguage;
  /** Page-design pictures (data URLs), already validated by the route. */
  images?: readonly string[];
}

/**
 * Completes only `targets` of the company profile from the typed values, the note and the source texts.
 * No targets: an empty analysis and no model call. Any other field the model returns is removed (keepOnlyTargets).
 */
export async function fillCompanyProfile(input: FillCompanyProfileInput, call: AiCaller): Promise<AiResult<CompanyAnalysis>> {
  if (input.targets.length === 0) return { ok: true, value: { unknown: [] }, usage: { tokens: 0, costUsd: 0, model: "" } };
  const r = await callJson(call, OP.profileFill, buildProfileFillPrompt({ ...input, imageCount: input.images?.length ?? 0 }), 2500, validateCompanyAnalysis, input.images);
  return mapValue(r, (c) => keepOnlyTargets(c.value, input.targets));
}

// ---------- 2. design direction ----------

export interface SuggestDesignInput {
  profile: ProfileLite | CompanyProfileDto;
  siteType: string;
  candidates: DesignCandidate[];
}

export async function suggestDesignDirection(input: SuggestDesignInput, call: AiCaller): Promise<AiResult<DesignPick[]>> {
  const ids = new Set(input.candidates.map((c) => c.id));
  const r = await callJson(call, OP.designDirection, buildDesignDirectionPrompt(input), 1500, (d) => validateDesignDirection(d, ids));
  return mapValue(r, (c) => c.value);
}

// ---------- 3. site copy ----------

export interface WriteSiteCopyInput {
  doc: WbDocument;
  profile: ProfileLite | CompanyProfileDto;
  language: ProjectLanguage;
  pageTitle: string;
}

export interface SiteCopyValue {
  patch: WbPatch;
  /** How many text fields the patch changes. */
  updated: number;
  dropped: string[];
}

/** Node types and fields the copy writer may touch. The catalogue still decides class and maximum length. */
const COPY_FIELDS: Record<string, readonly string[]> = {
  heading: ["text"],
  text: ["html"],
  button: ["text"],
  "icon-box": ["title", "description"],
};

/** The patch contains only `set content.<text field>` ops on existing nodes. Structure cannot change. */
export async function writeSiteCopy(input: WriteSiteCopyInput, call: AiCaller): Promise<AiResult<SiteCopyValue>> {
  const r = await callJson(call, OP.siteCopy, buildSiteCopyPrompt(input), 4000, validateCopyList);
  if (!r.ok) return r;
  const { doc } = input;
  const dropped = r.value.dropped.slice();
  const latest = new Map<string, PatchOp>();
  for (const u of r.value.value) {
    const node = ownNode(doc, u.nodeId);
    const allowed = node ? COPY_FIELDS[node.type] : undefined;
    const entry = node ? getEntry(node.type) : undefined;
    const spec = entry ? getField(entry.content, u.field) : undefined;
    if (!node || !allowed || allowed.indexOf(u.field) < 0 || !spec || spec.kind.k !== "text") {
      dropped.push(`update ${u.nodeId}.${u.field}: not an existing text field`);
      continue;
    }
    // Emoji, decorative symbols and dashes are removed before the length and markup checks (see ../humanizer).
    const text = stripAiDecoration(u.text).trim();
    if (!text || text.length > spec.kind.max) {
      dropped.push(`update ${u.nodeId}.${u.field}: empty or longer than ${spec.kind.max}`);
      continue;
    }
    if (findTextViolations(text, spec.kind.cls).length > 0) {
      dropped.push(`update ${u.nodeId}.${u.field}: text rules`);
      continue;
    }
    latest.set(`${u.nodeId}.${u.field}`, { op: "set", id: u.nodeId, path: `content.${u.field}`, value: text, expectHash: node.h });
  }
  const ops = Array.from(latest.values());
  if (ops.length === 0) return { ok: false, error: "no_valid_updates", problems: dropped.slice(0, 20), usage: r.usage };
  const patch: WbPatch = { pageId: doc.pageId, baseRevision: doc.revision, origin: "ai", reason: "AI site copy", ops: ops.slice(0, 200) };
  const proof = prove(doc, patch, tokenIdSet(doc));
  if (!proof.ok) return { ok: false, error: "patch_rejected", problems: proof.problems, usage: r.usage };
  return { ok: true, value: { patch, updated: patch.ops.length, dropped }, usage: r.usage };
}

// ---------- 4. critique ----------

export interface CritiquePageInput {
  doc: WbDocument;
  profile: ProfileLite | CompanyProfileDto;
  language: ProjectLanguage;
}

export async function critiquePage(input: CritiquePageInput, call: AiCaller): Promise<AiResult<Critique>> {
  const ids = new Set(Object.keys(input.doc.nodes));
  const r = await callJson(call, OP.critique, buildCritiquePrompt(input), 3000, (d) => validateCritique(d, ids));
  return mapValue(r, (c) => c.value);
}

// ---------- 6. seo meta ----------

export interface WriteSeoMetaInput {
  doc: WbDocument;
  profile: ProfileLite | CompanyProfileDto;
  language: ProjectLanguage;
  pageTitle: string;
}

/** title <= 60, metadesc <= 155, focuskw <= 60 characters. */
export async function writeSeoMeta(input: WriteSeoMetaInput, call: AiCaller): Promise<AiResult<SeoMeta>> {
  const r = await callJson(call, OP.seoMeta, buildSeoMetaPrompt(input), 600, validateSeoMeta);
  return mapValue(r, (c) => c.value);
}

// ---------- 5. chat edit ----------

export interface ChatEditInput {
  doc: WbDocument;
  instruction: string;
  selectedNodeId?: string;
  /** Token ids the model may use. */
  tokens: string[];
  /** Asset ids the model may place in an inserted image. */
  assetIds?: string[];
  /** Screenshots (data URLs) the user attached; sent to the model with the prompt. */
  images?: readonly string[];
}

export interface ChatEditValue {
  /** Empty ops when the model refused or proposed nothing. Never apply a patch from a failure result. */
  patch: WbPatch;
  summary: string;
  refused?: string;
  /** Edits that were left out and why. */
  dropped: string[];
  /** The document after applyPatch accepted the patch (a copy; the input document is untouched). */
  result?: { doc: WbDocument; changed: string[]; removed: string[] };
}

type Plan = { ops: PatchOp[]; commit: () => void } | string;

interface PlanCtx {
  doc: WbDocument;
  tokens: ReadonlySet<string>;
  assetIds: ReadonlySet<string>;
}

const MAX_INSERT_CHILDREN = 40;

function tokenFits(spec: FieldSpec, tokenId: string): boolean {
  const p = parseTokenId(tokenId);
  if (!p) return false;
  if (spec.kind.k === "color") return p.kind === "color";
  if (spec.kind.k === "typography") return p.kind === "type";
  if (spec.space) return p.kind === "space";
  return false;
}

function firstToken(tokens: ReadonlySet<string>, prefix: string): string | undefined {
  return Array.from(tokens).filter((t) => t.indexOf(prefix) === 0).sort()[0];
}

/** Default token for a required-global field (V-041) of an inserted node, when the model gave none. */
function defaultToken(type: string, field: string, spec: FieldSpec, tokens: ReadonlySet<string>): string | undefined {
  let prefs: string[];
  if (spec.kind.k === "color") {
    prefs = /background/i.test(field) ? ["color.primary", "color.accent"] : type === "heading" || /title|icon/i.test(field) ? ["color.primary", "color.text"] : ["color.text"];
  } else if (spec.kind.k === "typography") {
    prefs = type === "heading" ? ["type.h2", "type.h3", "type.h1"] : /title/i.test(field) ? ["type.h3", "type.h2"] : type === "button" ? ["type.button", "type.body"] : ["type.body"];
  } else {
    return undefined;
  }
  for (const p of prefs) if (tokens.has(p)) return p;
  return firstToken(tokens, spec.kind.k === "color" ? "color." : "type.");
}

function literalFits(spec: FieldSpec, v: unknown): boolean {
  const k = spec.kind;
  switch (k.k) {
    case "color":
      return isHexColor(v);
    case "enum":
      return typeof v === "string" && k.values.indexOf(v) >= 0;
    case "boolean":
      return typeof v === "boolean";
    case "number":
      return typeof v === "number" && Number.isFinite(v);
    case "asset":
    case "text":
    case "link":
    case "icon":
    case "cssId":
    case "cssClasses":
    case "items":
      return false; // not settable through setStyle
    default:
      return typeof v === "object" && v !== null; // length, box, gap, typography, border, shadow: validated by applyPatch
  }
}

/** Builds a NewNode from a validated InsertSpec, or returns the reason it cannot be built. */
function buildNewNode(spec: InsertSpec, ctx: PlanCtx): NewNode | string {
  const entry = getEntry(spec.type);
  if (!entry) return `type '${spec.type.slice(0, 30)}' is not in the catalogue`;
  const node: NewNode = { type: spec.type };
  const content: Record<string, unknown> = {};
  const style: Record<string, unknown> = {};
  const tokens: Record<string, string> = {};
  for (const key of Object.keys(spec.content ?? {})) {
    const f = getField(entry.content, key);
    const v = (spec.content as Record<string, unknown>)[key];
    if (!f) continue;
    if (f.kind.k === "text") {
      if (typeof v !== "string") return `content.${key} must be text`;
      const t = stripAiDecoration(v).trim();
      if (t.length > f.kind.max || findTextViolations(t, f.kind.cls).length > 0) return `content.${key} fails the text rules`;
      content[key] = t;
    } else if (f.kind.k === "link") {
      const url = typeof v === "object" && v !== null ? (v as Record<string, unknown>).url : undefined;
      if (typeof url !== "string" || !isAllowedUrl(url)) return `content.${key} has a link that is not allowed`;
      content[key] = { url };
    } else if (f.kind.k === "enum") {
      if (typeof v !== "string" || f.kind.values.indexOf(v) < 0) return `content.${key} is not an allowed value`;
      content[key] = v;
    } else if (f.kind.k === "icon") {
      if (typeof v === "object" && v !== null) content[key] = v;
    }
  }
  for (const key of Object.keys(entry.content)) {
    const f = entry.content[key];
    if (f && f.required && f.kind.k === "text" && content[key] === undefined) return `required content.${key} is missing`;
  }
  const styleTable = fieldTable(entry, "style");
  for (const key of Object.keys(spec.style ?? {})) {
    const f = getField(styleTable, key);
    if (!f || !literalFits(f, (spec.style as Record<string, unknown>)[key])) continue;
    style[key] = (spec.style as Record<string, unknown>)[key];
  }
  for (const path of Object.keys(spec.tokens ?? {})) {
    const m = /^style\.([A-Za-z][A-Za-z0-9]*)$/.exec(path);
    const f = m && m[1] ? getField(styleTable, m[1]) : undefined;
    const tid = (spec.tokens as Record<string, string>)[path] as string;
    if (!m || !m[1] || !f || !ctx.tokens.has(tid) || !tokenFits(f, tid)) continue;
    tokens[path] = tid;
    delete style[m[1]];
  }
  for (const key of Object.keys(styleTable)) {
    const f = styleTable[key];
    if (f && f.g && style[key] === undefined && tokens[`style.${key}`] === undefined) {
      const t = defaultToken(spec.type, key, f, ctx.tokens);
      if (t) tokens[`style.${key}`] = t;
    }
  }
  if (spec.type === "image") {
    const alt = typeof spec.alt === "string" ? stripAiDecoration(spec.alt).trim() : "";
    if (!spec.assetId || !ctx.assetIds.has(spec.assetId) || !alt) return "an image needs a known assetId and alt text";
    node.assets = { "content.image": { assetId: spec.assetId, alt } };
  }
  if (Object.keys(content).length) node.content = content;
  if (Object.keys(style).length) node.style = style;
  if (Object.keys(tokens).length) node.tokens = tokens;
  return node;
}

function sidesOf(e: Extract<ChatEdit, { kind: "setSpacing" }>): { top: number; right: number; bottom: number; left: number } | null {
  const pick = (v: number | undefined): number | undefined => (v !== undefined ? v : e.all);
  const top = pick(e.top);
  const right = pick(e.right);
  const bottom = pick(e.bottom);
  const left = pick(e.left);
  return top === undefined || right === undefined || bottom === undefined || left === undefined ? null : { top, right, bottom, left };
}

interface ChatPlan {
  ops: PatchOp[];
  dropped: string[];
}

/** Translates validated edits into patch ops. Each edit is all-or-nothing; the bad ones are listed in `dropped`. */
function planChatEdits(edits: ChatEdit[], ctx: PlanCtx): ChatPlan {
  const { doc } = ctx;
  const ops: PatchOp[] = [];
  const dropped: string[] = [];
  const gone = new Set<string>();
  const lists = new Map<string, string[]>();
  let temp = 0;
  const nextTemp = (): string => `t${++temp}`;

  const listOf = (parent: string | null): string[] => {
    const key = parent === null ? "$roots" : parent;
    let l = lists.get(key);
    if (!l) {
      const n = parent === null ? undefined : ownNode(doc, parent);
      l = parent === null ? doc.roots.slice() : n ? n.children.slice() : [];
      lists.set(key, l);
    }
    return l;
  };
  const live = (id: string): WbNode | undefined => (gone.has(id) ? undefined : ownNode(doc, id));
  const subtree = (id: string): string[] => {
    const out: string[] = [];
    const seen = new Set<string>();
    const walk = (x: string): void => {
      const n = ownNode(doc, x);
      if (!n || seen.has(x) || gone.has(x)) return;
      seen.add(x);
      out.push(x);
      n.children.forEach(walk);
    };
    walk(id);
    return out;
  };

  const planSet = (n: WbNode, path: string, value: unknown): Plan => ({ ops: [{ op: "set", id: n.id, path, value, expectHash: n.h }], commit: () => undefined });

  const planInsertTree = (rootSpec: InsertSpec, parentRef: string | null, index: number): Plan => {
    const flat: Array<{ tempId: string; parentRef: string | null; index: number; node: NewNode }> = [];
    const build = (spec: InsertSpec, pRef: string | null, idx: number): string | null => {
      const node = buildNewNode(spec, ctx);
      if (typeof node === "string") return node;
      const entry = getEntry(spec.type);
      if (spec.children && spec.children.length && (!entry || entry.children !== "free")) return `a ${spec.type} cannot have children`;
      const tempId = nextTemp();
      flat.push({ tempId, parentRef: pRef, index: idx, node });
      let i = 0;
      for (const c of spec.children ?? []) {
        const r = build(c, tempId, i);
        if (r) return r;
        i += 1;
      }
      return null;
    };
    const problem = build(rootSpec, parentRef, index);
    if (problem) return problem;
    if (flat.length > MAX_INSERT_CHILDREN) return "too many nodes in one insert";
    return {
      ops: flat.map((f) => ({ op: "insert", tempId: f.tempId, parentId: f.parentRef, index: f.index, node: f.node }) as PatchOp),
      commit: () => {
        const root = flat[0];
        if (root) listOf(root.parentRef).splice(root.index, 0, root.tempId);
        flat.slice(1).forEach((f) => listOf(f.parentRef).push(f.tempId));
      },
    };
  };

  const plan = (e: ChatEdit): Plan => {
    switch (e.kind) {
      case "setText": {
        const n = live(e.nodeId);
        if (!n) return "unknown or removed node";
        const entry = getEntry(n.type);
        const f = entry ? getField(entry.content, e.field) : undefined;
        if (!f || f.kind.k !== "text") return `'${e.field}' is not a text field of ${n.type}`;
        const t = stripAiDecoration(e.text).trim();
        if (!t || t.length > f.kind.max || findTextViolations(t, f.kind.cls).length > 0) return "text fails the text rules";
        return planSet(n, `content.${e.field}`, t);
      }
      case "setStyle": {
        const n = live(e.nodeId);
        if (!n) return "unknown or removed node";
        const entry = getEntry(n.type);
        const f = entry ? getField(fieldTable(entry, "style"), e.field) : undefined;
        if (!f || f.kind.k === "asset") return `'${e.field}' is not a style field of ${n.type}`;
        if (e.token !== undefined) {
          if (!ctx.tokens.has(e.token) || !tokenFits(f, e.token)) return `token '${e.token.slice(0, 40)}' is not available for ${e.field}`;
          return { ops: [{ op: "setToken", id: n.id, path: `style.${e.field}`, tokenId: e.token, expectHash: n.h }], commit: () => undefined };
        }
        if (!literalFits(f, e.value)) return `value is not valid for ${e.field}`;
        return planSet(n, `style.${e.field}`, e.value);
      }
      case "setSpacing": {
        const n = live(e.nodeId);
        if (!n) return "unknown or removed node";
        const entry = getEntry(n.type);
        if (!entry) return "unknown node type";
        const section = getField(fieldTable(entry, "style"), e.target) ? "style" : getField(fieldTable(entry, "advanced"), e.target) ? "advanced" : null;
        const f = section ? getField(fieldTable(entry, section), e.target) : undefined;
        if (!section || !f || f.kind.k !== (e.target === "gap" ? "gap" : "box")) return `${n.type} has no ${e.target}`;
        const path = `${section}.${e.target}`;
        if (e.token !== undefined) {
          const p = parseTokenId(e.token);
          if (!f.space || !p || p.kind !== "space" || !ctx.tokens.has(e.token)) return "spacing token is not available";
          return { ops: [{ op: "setToken", id: n.id, path, tokenId: e.token, expectHash: n.h }], commit: () => undefined };
        }
        if (e.target === "gap") {
          const row = e.row !== undefined ? e.row : e.all;
          const column = e.column !== undefined ? e.column : e.all;
          return row === undefined || column === undefined || row < 0 || column < 0 ? "gap needs row and column" : planSet(n, path, { row, column });
        }
        const s = sidesOf(e);
        if (!s || (e.target === "padding" && Object.keys(s).some((k) => (s as Record<string, number>)[k]! < 0))) return `${e.target} needs four sides`;
        return planSet(n, path, s);
      }
      case "setVisibility": {
        const n = live(e.nodeId);
        if (!n) return "unknown or removed node";
        const isHidden = Boolean(n.responsive.hidden && n.responsive.hidden[e.device]);
        if (isHidden === e.hidden) return `already ${e.hidden ? "hidden" : "visible"} on ${e.device}`;
        const path = `responsive.hidden.${e.device}`;
        return {
          ops: [e.hidden ? { op: "set", id: n.id, path, value: true, expectHash: n.h } : { op: "unset", id: n.id, path, expectHash: n.h }],
          commit: () => undefined,
        };
      }
      case "setLink": {
        const n = live(e.nodeId);
        if (!n) return "unknown or removed node";
        const entry = getEntry(n.type);
        const f = entry ? getField(entry.content, "link") : undefined;
        if (!f || f.kind.k !== "link") return `${n.type} has no link`;
        if (!isAllowedUrl(e.url)) return "link is not allowed";
        return planSet(n, "content.link", { url: e.url });
      }
      case "move": {
        const n = live(e.nodeId);
        if (!n) return "unknown or removed node";
        const list = listOf(n.parentId);
        const from = list.indexOf(n.id);
        if (from < 0 || e.index > list.length - 1) return "index is outside the parent's children";
        if (from === e.index) return "already at that position";
        return {
          ops: [{ op: "move", id: n.id, parentId: n.parentId, index: e.index, expectHash: n.h }],
          commit: () => {
            list.splice(from, 1);
            list.splice(e.index, 0, n.id);
          },
        };
      }
      case "duplicate": {
        const n = live(e.nodeId);
        if (!n) return "unknown or removed node";
        const ids = subtree(n.id);
        if (ids.length > MAX_INSERT_CHILDREN) return "subtree is too large to duplicate";
        const list = listOf(n.parentId);
        const at = list.indexOf(n.id) + 1;
        if (at < 1) return "node is not in its parent's list";
        const tempOf = new Map<string, string>();
        const flat: Array<{ tempId: string; parentRef: string | null; index: number; node: NewNode }> = [];
        for (const id of ids) {
          const src = ownNode(doc, id);
          if (!src) continue;
          const copy = jsonCopy({ content: src.content, style: src.style, advanced: src.advanced, responsive: src.responsive, tokens: src.tokens, assets: src.assets });
          delete copy.advanced.cssId;
          const node: NewNode = { type: src.type, content: copy.content, style: copy.style, advanced: copy.advanced, responsive: copy.responsive, tokens: copy.tokens, assets: copy.assets };
          const tempId = nextTemp();
          tempOf.set(id, tempId);
          const isRoot = id === n.id;
          const parentRef = isRoot ? n.parentId : (tempOf.get(src.parentId as string) as string);
          const index = isRoot ? at : flat.filter((f) => f.parentRef === parentRef).length;
          flat.push({ tempId, parentRef, index, node });
        }
        return {
          ops: flat.map((f) => ({ op: "insert", tempId: f.tempId, parentId: f.parentRef, index: f.index, node: f.node }) as PatchOp),
          commit: () => {
            const root = flat[0];
            if (root) listOf(root.parentRef).splice(root.index, 0, root.tempId);
            flat.slice(1).forEach((f) => listOf(f.parentRef).push(f.tempId));
          },
        };
      }
      case "delete": {
        const n = live(e.nodeId);
        if (!n) return "unknown or removed node";
        return {
          ops: [{ op: "remove", id: n.id, expectHash: n.h }],
          commit: () => {
            subtree(n.id).forEach((x) => gone.add(x));
            const list = listOf(n.parentId);
            const i = list.indexOf(n.id);
            if (i >= 0) list.splice(i, 1);
          },
        };
      }
      case "insert": {
        const parent = live(e.parentId);
        if (!parent) return "unknown or removed parent";
        const pe = getEntry(parent.type);
        if (!pe || pe.children !== "free") return `${parent.type} cannot have children`;
        const list = listOf(parent.id);
        if (list.length >= 40) return "parent already has 40 children";
        const index = e.index !== undefined ? Math.min(e.index, list.length) : list.length;
        return planInsertTree(e.node, parent.id, index);
      }
    }
  };

  for (const e of edits) {
    if (ops.length >= 200) {
      dropped.push(`${e.kind}: patch operation budget (200) used up`);
      continue;
    }
    let p: Plan;
    try {
      p = plan(e);
    } catch {
      p = "could not be translated";
    }
    if (typeof p === "string") {
      dropped.push(`${e.kind}: ${p}`);
      continue;
    }
    if (ops.length + p.ops.length > 200) {
      dropped.push(`${e.kind}: patch operation budget (200) exceeded`);
      continue;
    }
    p.ops.forEach((o) => ops.push(o));
    p.commit();
  }
  return { ops, dropped };
}

/**
 * Chat editing. Closed edit vocabulary (see parse.ts ChatEdit): setText, setStyle, setSpacing, setVisibility,
 * setLink, move (within the same parent), duplicate, delete, insert (one of the 7 catalogue types, with content).
 * At most 40 edits per answer (more fails the answer). The patch is proved with applyPatch on a copy; a rejected
 * patch is a failure with the issues, never applied.
 */
export async function chatEdit(input: ChatEditInput, call: AiCaller): Promise<AiResult<ChatEditValue>> {
  const tokens = input.tokens.filter(isTokenId).slice(0, LIMITS.tokens);
  const assetIds = (input.assetIds ?? []).filter((a) => /^[A-Za-z0-9_-]{1,64}$/.test(a));
  const images = input.images ?? [];
  const selected = input.selectedNodeId && ownNode(input.doc, input.selectedNodeId) ? input.selectedNodeId : undefined;
  const prompt = buildChatEditPrompt({ doc: input.doc, instruction: input.instruction, selectedNodeId: selected, tokens, assetIds, withImages: images.length > 0 });
  const r = await callJson(call, OP.chatEdit, prompt, 3000, validateChatEdits, images);
  if (!r.ok) return r;
  const { doc } = input;
  const answer = r.value.value;
  const base = { pageId: doc.pageId, baseRevision: doc.revision, origin: "ai" as const };
  const emptyPatch: WbPatch = { ...base, reason: (answer.summary || "AI chat edit").slice(0, 200), ops: [] };
  if (answer.refused) {
    return { ok: true, value: { patch: emptyPatch, summary: answer.summary, refused: answer.refused, dropped: r.value.dropped }, usage: r.usage };
  }
  if (answer.edits.length === 0) {
    const none = r.value.dropped.length > 0 ? undefined : "The model proposed no edits.";
    if (none === undefined) return { ok: false, error: "no_valid_edits", problems: r.value.dropped.slice(0, 20), usage: r.usage };
    return { ok: true, value: { patch: emptyPatch, summary: answer.summary, refused: none, dropped: [] }, usage: r.usage };
  }
  const plan = planChatEdits(answer.edits, { doc, tokens: new Set(tokens), assetIds: new Set(assetIds) });
  const dropped = r.value.dropped.concat(plan.dropped);
  if (plan.ops.length === 0) return { ok: false, error: "no_valid_edits", problems: dropped.slice(0, 20), usage: r.usage };
  const patch: WbPatch = { ...base, reason: (answer.summary || "AI chat edit").slice(0, 200), ops: plan.ops };
  const proof = prove(doc, patch, tokenIdSet(doc, tokens));
  if (!proof.ok) return { ok: false, error: "patch_rejected", problems: proof.problems, usage: r.usage };
  const s = proof.success;
  return {
    ok: true,
    value: { patch, summary: answer.summary, dropped, result: { doc: s.doc, changed: s.changed, removed: s.removed } },
    usage: r.usage,
  };
}

/** Node types the chat editor can insert. */
export const INSERTABLE_TYPES: readonly string[] = Object.keys(CATALOGUE);
