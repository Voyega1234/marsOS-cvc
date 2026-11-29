/**
 * Patch engine (COMPONENT_SCHEMA §7): the only way the editor and the AI change a page.
 * Pure and synchronous: no I/O, the input document and patch are never mutated.
 *
 * Flow: parse the patch -> check preconditions against `current` (P1, rebase) -> apply all ops on a copy ->
 * sanitise AI text (§5) -> run validateDocument (P3) -> keep only issues on touched nodes and their ancestors
 * and subtrees -> new document with revision + 1, or a rejection.
 *
 * Decisions that the spec leaves open (see also patch-types.ts):
 *  - Every expectHash is checked against `current` before the first op runs, also when baseRevision equals the
 *    current revision. A mismatch is then a client bug and is reported as E-CONFLICT as well.
 *  - A stale patch (baseRevision < current.revision) needs no extra input: its hashes decide (CS-7, CS-8).
 *    For a stale patch an insert/move index past the end of the destination list is clamped, because other
 *    patches may have changed that list's length; expectHash is not required for the parent (inserting into
 *    a parent is not a conflict, even though the parent's own hash changes).
 *  - `remove` is checked against the removed node's own hash only. A concurrent edit of one of its
 *    descendants does not conflict (known limitation; replaceSubtree's subtree hash is P1).
 *  - `set` of a literal drops a token at the same path; `setToken` drops the literal (V-042).
 *  - The patch is rejected as a whole when `patch.origin` differs from `opts.actor`.
 */
import type { FieldSpec } from "./catalogue";
import { CATALOGUE, fieldTable, getEntry, getField } from "./catalogue";
import { hasOwn, isRecord } from "./guards";
import { collectDocumentIds, generateNodeId, isNodeId, repeaterIds } from "./ids";
import type { ApplyPatchOptions, NewNode, PatchActor, PatchRejection, PatchResult, WbPatch } from "./patch-types";
import { MAX_PATCH_OPS, MAX_REASON_LENGTH, PATCH_ERROR_CODES as C } from "./patch-types";
import { sanitizeText } from "./text";
import type { AssetRef, JsonObject, NodeId, TreeIssue, WbDocument, WbDocumentInput, WbNodeInput } from "./types";
import { validateDocument } from "./validate-tree";

const SECTIONS = ["content", "style", "advanced"] as const;
type Section = (typeof SECTIONS)[number];
type Device = "tablet" | "mobile";
const HASH_RE = /^sha256:[0-9a-f]{64}$/;
const TEMP_ID_RE = /^[A-Za-z][A-Za-z0-9_-]{0,31}$/;
const NEW_NODE_KEYS = new Set(["type", "content", "style", "advanced", "responsive", "tokens", "assets"]);
const DERIVED_KEYS = new Set(["el", "compat", "validation", "h"]);
const FORBIDDEN_PATH_KEYS = new Set(["__proto__", "constructor", "prototype"]);

type PathRef =
  | { kind: "field"; device: Device | null; section: Section; key: string; raw: string }
  | { kind: "hidden"; device: "desktop" | Device; raw: string };

type ParsedOp = { i: number } & (
  | { op: "insert"; tempId: string; parent: string | null; index: number; node: NewNode }
  | { op: "remove"; id: string; hash?: string }
  | { op: "move"; id: string; parent: string | null; index: number; hash?: string }
  | { op: "set"; id: string; path: PathRef; value: unknown; hash?: string }
  | { op: "unset"; id: string; path: PathRef; hash?: string }
  | { op: "setToken"; id: string; path: PathRef; tokenId: string | null; hash?: string }
  | { op: "setAsset"; id: string; path: PathRef; ref: AssetRef | null; hash?: string }
);

class Abort extends Error {
  constructor(readonly issue: TreeIssue) {
    super(issue.code);
  }
}

const issue = (code: string, path: string): TreeIssue => ({ code, path, severity: code.startsWith("W-") ? "warning" : "error" });
const abort = (code: string, path: string): never => {
  throw new Abort(issue(code, path));
};

function jsonClone<T>(value: T, path: string): T {
  let text: string | undefined;
  try {
    text = JSON.stringify(value);
  } catch {
    text = undefined;
  }
  if (text === undefined) return abort(C.shape, path);
  return JSON.parse(text) as T;
}

function parsePath(raw: unknown): PathRef | null {
  if (typeof raw !== "string") return null;
  const parts = raw.split(".");
  if (parts.some((p) => FORBIDDEN_PATH_KEYS.has(p))) return null;
  const keyOk = (k: string | undefined): k is string => k !== undefined && /^[A-Za-z][A-Za-z0-9]*$/.test(k);
  const isSection = (s: string | undefined): s is Section => (SECTIONS as readonly (string | undefined)[]).includes(s);
  if (parts[0] === "responsive") {
    if (parts.length === 3 && parts[1] === "hidden" && (parts[2] === "desktop" || parts[2] === "tablet" || parts[2] === "mobile")) {
      return { kind: "hidden", device: parts[2], raw };
    }
    const [, device, section, key] = parts;
    if (parts.length === 4 && (device === "tablet" || device === "mobile") && isSection(section) && keyOk(key)) {
      return { kind: "field", device, section, key, raw };
    }
    return null;
  }
  const [section, key] = parts;
  if (parts.length === 2 && isSection(section) && keyOk(key)) return { kind: "field", device: null, section, key, raw };
  return null;
}

/** Parse step: shape problems are collected (all of them), nothing is applied. */
function parseOps(rawOps: unknown[], temps: ReadonlySet<string>, actor: PatchActor, out: TreeIssue[]): ParsedOp[] {
  const parsed: ParsedOp[] = [];
  rawOps.forEach((raw, i) => {
    const at = (field?: string) => `ops[${i}]${field ? `.${field}` : ""}`;
    const bad = (field?: string, code: string = C.shape) => {
      out.push(issue(code, at(field)));
    };
    if (!isRecord(raw) || typeof raw.op !== "string") return bad("op", C.op);
    const kind = raw.op;
    if (!["insert", "remove", "move", "set", "unset", "setToken", "setAsset"].includes(kind)) return bad("op", C.op);

    const refOf = (field: string, allowNull = false): string | null | undefined => {
      const v = raw[field];
      if (v === null && allowNull) return null;
      if (typeof v === "string" && (temps.has(v) || isNodeId(v))) return v;
      bad(field);
      return undefined;
    };
    const hashOf = (id: string): string | undefined => {
      const v = raw.expectHash;
      if (temps.has(id)) return undefined; // a tempId has no hash to check
      if (typeof v === "string" && HASH_RE.test(v)) return v;
      bad("expectHash");
      return undefined;
    };
    const indexOf = (): number | undefined => {
      const v = raw.index;
      if (typeof v === "number" && Number.isInteger(v) && v >= 0) return v;
      bad("index");
      return undefined;
    };
    const pathOf = (): PathRef | undefined => {
      const p = parsePath(raw.path);
      if (!p) bad("path");
      return p ?? undefined;
    };

    if (kind === "insert") {
      const parent = refOf("parentId", true);
      const index = indexOf();
      const tempId = raw.tempId;
      const node = parseNewNode(raw.node, actor, at("node"), out);
      if (typeof tempId !== "string" || !temps.has(tempId)) return bad("tempId");
      if (parent === undefined || index === undefined || !node) return;
      parsed.push({ i, op: "insert", tempId, parent, index, node });
      return;
    }
    const id = refOf("id");
    if (id === undefined || id === null) return;
    const hash = hashOf(id);
    const failedHash = !temps.has(id) && hash === undefined;
    if (kind === "remove") {
      if (!failedHash) parsed.push({ i, op: "remove", id, ...(hash ? { hash } : {}) });
      return;
    }
    if (kind === "move") {
      const parent = refOf("parentId", true);
      const index = indexOf();
      if (!failedHash && parent !== undefined && index !== undefined) parsed.push({ i, op: "move", id, parent, index, ...(hash ? { hash } : {}) });
      return;
    }
    const path = pathOf();
    if (!path || failedHash) return;
    const h = hash ? { hash } : {};
    if (kind === "set") {
      if (!hasOwn(raw, "value") || raw.value === undefined) return bad("value");
      parsed.push({ i, op: "set", id, path, value: raw.value, ...h });
    } else if (kind === "unset") {
      parsed.push({ i, op: "unset", id, path, ...h });
    } else if (kind === "setToken") {
      if (path.kind === "hidden") return bad("path");
      const tokenId = raw.tokenId;
      if (tokenId !== null && typeof tokenId !== "string") return bad("tokenId");
      parsed.push({ i, op: "setToken", id, path, tokenId, ...h });
    } else {
      if (path.kind === "hidden") return bad("path");
      const ref = raw.ref;
      if (ref !== null && !isRecord(ref)) return bad("ref");
      parsed.push({ i, op: "setAsset", id, path, ref: ref === null ? null : (ref as unknown as AssetRef), ...h });
    }
  });
  return parsed;
}

function parseNewNode(raw: unknown, actor: PatchActor, at: string, out: TreeIssue[]): NewNode | null {
  if (!isRecord(raw)) {
    out.push(issue(C.shape, at));
    return null;
  }
  let ok = true;
  for (const key of Object.keys(raw)) {
    if (NEW_NODE_KEYS.has(key)) continue;
    // Derived fields are discarded for the editor (§1.2) and rejected for AI and import (P4).
    if (DERIVED_KEYS.has(key) && actor === "editor") continue;
    out.push(issue(C.shape, `${at}.${key}`));
    ok = false;
  }
  if (typeof raw.type !== "string" || raw.type.length === 0) {
    out.push(issue(C.shape, `${at}.type`));
    ok = false;
  }
  for (const key of ["content", "style", "advanced", "responsive", "tokens", "assets"]) {
    if (raw[key] !== undefined && !isRecord(raw[key])) {
      out.push(issue(C.shape, `${at}.${key}`));
      ok = false;
    }
  }
  if (!ok) return null;
  const clean: Record<string, unknown> = {};
  NEW_NODE_KEYS.forEach((key) => {
    if (raw[key] !== undefined) clean[key] = raw[key];
  });
  try {
    return jsonClone(clean, at) as unknown as NewNode;
  } catch (e) {
    if (e instanceof Abort) {
      out.push(e.issue);
      return null;
    }
    throw e;
  }
}

/** Replaces non-allow-listed markup in text fields (AI/import, §5). Reports each changed field. */
function sanitizeValue(spec: FieldSpec, value: unknown, path: string, warn: (path: string) => void): unknown {
  const kind = spec.kind;
  if (kind.k === "text" && typeof value === "string") {
    const r = sanitizeText(value, kind.cls);
    if (r.removed.length > 0) warn(path);
    return r.value;
  }
  if (kind.k === "items" && Array.isArray(value)) {
    return value.map((row, i) => {
      if (!isRecord(row)) return row;
      const copy: JsonObject = { ...row };
      for (const key of Object.keys(row)) {
        const sub = hasOwn(kind.item, key) ? kind.item[key] : undefined;
        if (sub) copy[key] = sanitizeValue(sub, row[key], `${path}[${i}].${key}`, warn);
      }
      return copy;
    });
  }
  return value;
}

function sanitizeBag(
  table: Readonly<Record<string, FieldSpec>>, bag: JsonObject, prefix: string, warn: (path: string) => void,
): void {
  for (const key of Object.keys(bag)) {
    const spec = getField(table, key);
    if (spec) bag[key] = sanitizeValue(spec, bag[key], `${prefix}.${key}`, warn);
  }
}

/** Sanitises every text field of a new node, including responsive content overrides and asset alt. */
function sanitizeNode(node: WbNodeInput, catalogue: ApplyPatchOptions["catalogue"], warn: (path: string) => void): void {
  const entry = getEntry(node.type, catalogue ?? CATALOGUE);
  if (!entry) return;
  for (const section of SECTIONS) sanitizeBag(fieldTable(entry, section), node[section], section, warn);
  for (const device of ["tablet", "mobile"] as const) {
    const ov = node.responsive[device];
    if (!ov) continue;
    for (const section of SECTIONS) {
      const bag = ov[section];
      if (bag) sanitizeBag(fieldTable(entry, section), bag, `responsive.${device}.${section}`, warn);
    }
  }
  for (const [path, ref] of Object.entries(node.assets)) sanitizeAlt(ref, `assets.${path}`, warn);
}

function sanitizeAlt(ref: AssetRef, path: string, warn: (path: string) => void): void {
  if (typeof ref.alt !== "string") return;
  const r = sanitizeText(ref.alt, "plain");
  if (r.removed.length > 0) warn(`${path}.alt`);
  ref.alt = r.value;
}

function sectionBag(node: WbNodeInput, ref: Extract<PathRef, { kind: "field" }>, create: boolean): JsonObject | undefined {
  if (!ref.device) return node[ref.section];
  let dev = node.responsive[ref.device];
  if (!dev) {
    if (!create) return undefined;
    dev = {};
    node.responsive[ref.device] = dev;
  }
  let bag = dev[ref.section];
  if (!bag) {
    if (!create) return undefined;
    bag = {};
    dev[ref.section] = bag;
  }
  return bag;
}

function removeLiteral(node: WbNodeInput, ref: Extract<PathRef, { kind: "field" }>): void {
  const bag = sectionBag(node, ref, false);
  if (!bag || !hasOwn(bag, ref.key)) return;
  delete bag[ref.key];
  if (!ref.device) return;
  const dev = node.responsive[ref.device];
  if (dev && Object.keys(bag).length === 0) delete dev[ref.section];
  if (dev && Object.keys(dev).length === 0) delete node.responsive[ref.device];
}

function subtreeIds(nodes: Record<NodeId, WbNodeInput>, rootId: NodeId): NodeId[] {
  const out: NodeId[] = [];
  const seen = new Set<string>();
  const stack = [rootId];
  while (stack.length > 0) {
    const id = stack.pop();
    if (id === undefined || seen.has(id)) continue;
    seen.add(id);
    const node = hasOwn(nodes, id) ? nodes[id] : undefined;
    if (!node) continue;
    out.push(id);
    for (const c of node.children) stack.push(c);
  }
  return out;
}

function rejectWith(current: { revision: number }, issues: TreeIssue[]): PatchRejection {
  return { ok: false, code: "E-INVALID", status: 422, revision: current.revision, issues };
}

export function applyPatch(current: WbDocument, patch: WbPatch, opts: ApplyPatchOptions): PatchResult {
  const reject = (code: string, path: string): PatchRejection => rejectWith(current, [issue(code, path)]);
  const raw: unknown = patch;

  // Envelope.
  if (!isRecord(raw)) return reject(C.shape, "$");
  if (raw.pageId !== current.pageId) return reject(C.page, "pageId");
  const base = raw.baseRevision;
  if (typeof base !== "number" || !Number.isInteger(base) || base < 0) return reject(C.shape, "baseRevision");
  if (base > current.revision) return reject(C.revision, "baseRevision");
  if (raw.origin !== opts.actor) return reject(C.origin, "origin");
  if (raw.reason !== undefined && (typeof raw.reason !== "string" || raw.reason.length > MAX_REASON_LENGTH)) return reject(C.shape, "reason");
  if (!Array.isArray(raw.ops) || raw.ops.length < 1 || raw.ops.length > MAX_PATCH_OPS) return reject(C.shape, "ops");
  const stale = base < current.revision;
  const rawOps: unknown[] = raw.ops;

  // tempIds of all inserts, in op order.
  const issues: TreeIssue[] = [];
  const tempOrder: string[] = [];
  const temps = new Set<string>();
  rawOps.forEach((op, i) => {
    if (!isRecord(op) || op.op !== "insert") return;
    const t = op.tempId;
    if (typeof t !== "string" || !TEMP_ID_RE.test(t) || isNodeId(t) || temps.has(t)) {
      issues.push(issue(C.shape, `ops[${i}].tempId`));
      return;
    }
    temps.add(t);
    tempOrder.push(t);
  });

  const ops = parseOps(rawOps, temps, opts.actor, issues);
  if (issues.length > 0) return rejectWith(current, issues);

  // P1: preconditions, all against `current`.
  const hashes: Record<NodeId, string> = {};
  const missing = new Set<NodeId>();
  const conflicts: TreeIssue[] = [];
  const check = (i: number, id: string | null, expect?: string) => {
    if (id === null || temps.has(id)) return;
    const node = hasOwn(current.nodes, id) ? current.nodes[id] : undefined;
    if (!node) {
      if (stale) {
        missing.add(id);
        conflicts.push(issue("E-CONFLICT", `ops[${i}]`));
      } else {
        issues.push(issue(C.target, `ops[${i}]`));
      }
      return;
    }
    hashes[id] = node.h;
    if (expect !== undefined && node.h !== expect) conflicts.push(issue("E-CONFLICT", `ops[${i}]`));
  };
  for (const op of ops) {
    if (op.op === "insert") check(op.i, op.parent);
    else if (op.op === "move") {
      check(op.i, op.id, op.hash);
      check(op.i, op.parent);
    } else check(op.i, op.id, op.hash);
  }
  if (conflicts.length > 0) {
    return { ok: false, code: "E-CONFLICT", status: 409, revision: current.revision, issues: conflicts, hashes, missing: Array.from(missing) };
  }
  if (issues.length > 0) return rejectWith(current, issues);

  // Apply on a copy.
  const nodes: Record<NodeId, WbNodeInput> = JSON.parse(JSON.stringify(current.nodes)) as Record<NodeId, WbNodeInput>;
  const roots: NodeId[] = [...current.roots];
  const idMap: Record<string, NodeId> = {};
  const warnings: TreeIssue[] = [];
  const sanitize = opts.actor !== "editor";
  const generate = opts.generateId ?? generateNodeId;
  const ownIds = collectDocumentIds(current.nodes);
  const taken = new Set<string>(Array.from(opts.takenIds).concat(Array.from(ownIds)));
  const newId = (): NodeId => {
    const id = generate(taken);
    if (!isNodeId(id) || taken.has(id)) return abort(C.id, "idMap");
    taken.add(id);
    return id;
  };

  try {
    for (const t of tempOrder) idMap[t] = newId();
    const live = new Set<string>(); // tempIds whose insert already ran
    const warnAt = (id: string) => (path: string) => warnings.push(issue("W-051", `nodes.${id}.${path}`));

    const resolve = (ref: string, i: number): NodeId => {
      if (temps.has(ref)) {
        if (!live.has(ref)) return abort(C.target, `ops[${i}]`);
        return idMap[ref] as NodeId;
      }
      if (!hasOwn(nodes, ref)) return abort(C.target, `ops[${i}]`);
      return ref;
    };
    const listOf = (parent: NodeId | null): NodeId[] => (parent === null ? roots : (nodes[parent] as WbNodeInput).children);
    const place = (list: NodeId[], id: NodeId, index: number, i: number, clamp: boolean): void => {
      if (index > list.length) {
        if (!clamp) abort(C.index, `ops[${i}].index`);
        list.push(id);
      } else list.splice(index, 0, id);
    };

    for (const op of ops) {
      const i = op.i;
      if (op.op === "insert") {
        const parent = op.parent === null ? null : resolve(op.parent, i);
        const id = idMap[op.tempId] as NodeId;
        const src = op.node;
        const node: WbNodeInput = {
          id, type: src.type, parentId: parent, children: [],
          content: src.content ?? {}, style: src.style ?? {}, advanced: src.advanced ?? {},
          responsive: src.responsive ?? {}, tokens: src.tokens ?? {}, assets: src.assets ?? {},
        };
        for (const rid of repeaterIds(node.content)) taken.add(rid);
        const items = node.content.items;
        if (Array.isArray(items)) {
          for (const row of items) if (isRecord(row) && row.id === undefined) row.id = newId();
        }
        if (sanitize) sanitizeNode(node, opts.catalogue, warnAt(id));
        // A new node's parent is a tempId insert or an existing node. clamp: a stale index into an existing list.
        place(listOf(parent), id, op.index, i, stale && !(op.parent !== null && temps.has(op.parent)));
        nodes[id] = node;
        live.add(op.tempId);
        continue;
      }

      const id = resolve(op.id, i);
      const node = nodes[id] as WbNodeInput;

      if (op.op === "remove") {
        const gone = subtreeIds(nodes, id);
        const list = listOf(node.parentId);
        const at = list.indexOf(id);
        if (at >= 0) list.splice(at, 1);
        for (const g of gone) delete nodes[g];
        continue;
      }

      if (op.op === "move") {
        const parent = op.parent === null ? null : resolve(op.parent, i);
        if (parent !== null && subtreeIds(nodes, id).includes(parent)) abort("E-004", `nodes.${id}.parentId`);
        const from = listOf(node.parentId);
        const at = from.indexOf(id);
        if (at >= 0) from.splice(at, 1);
        place(listOf(parent), id, op.index, i, stale && !(op.parent !== null && temps.has(op.parent)));
        node.parentId = parent;
        continue;
      }

      const entry = getEntry(node.type, opts.catalogue ?? CATALOGUE);
      if (!entry) return abort("E-005", `nodes.${id}.type`);
      const ref = op.path;
      const at = `nodes.${id}.${ref.raw}`;

      if (ref.kind === "hidden") {
        if (op.op === "set") {
          if (op.value !== true) return abort("E-020", at);
          node.responsive.hidden = { ...node.responsive.hidden, [ref.device]: true };
        } else if (op.op === "unset") {
          const hidden = node.responsive.hidden;
          if (hidden) {
            delete hidden[ref.device];
            if (Object.keys(hidden).length === 0) delete node.responsive.hidden;
          }
        } else return abort(C.shape, `ops[${i}].path`);
        continue;
      }

      const spec = getField(fieldTable(entry, ref.section), ref.key);
      if (!spec) return abort("E-020", at);
      if (ref.device && !spec.r) return abort("E-031", at);

      if (op.op === "set") {
        const value = jsonClone(op.value, `ops[${i}].value`);
        const finalValue = sanitize ? sanitizeValue(spec, value, ref.raw, warnAt(id)) : value;
        const bag = sectionBag(node, ref, true) as JsonObject;
        bag[ref.key] = finalValue;
        delete node.tokens[ref.raw];
      } else if (op.op === "unset") {
        removeLiteral(node, ref);
      } else if (op.op === "setToken") {
        if (op.tokenId === null) delete node.tokens[ref.raw];
        else {
          node.tokens[ref.raw] = op.tokenId;
          removeLiteral(node, ref);
        }
      } else {
        if (op.ref === null) delete node.assets[ref.raw];
        else {
          const assetRef = jsonClone(op.ref, `ops[${i}].ref`);
          if (sanitize) sanitizeAlt(assetRef, `assets.${ref.raw}`, warnAt(id));
          node.assets[ref.raw] = assetRef;
        }
      }
    }
  } catch (e) {
    if (e instanceof Abort) return rejectWith(current, [e.issue]);
    throw e;
  }

  // P3: validate the result. Ids of this document are not "other" ids.
  const input: WbDocumentInput = {
    schemaVersion: current.schemaVersion,
    pageId: current.pageId,
    kind: current.kind,
    revision: current.revision + 1,
    roots,
    nodes,
    settings: JSON.parse(JSON.stringify(current.settings)) as typeof current.settings,
  };
  const otherIds = new Set<string>();
  opts.takenIds.forEach((id) => {
    if (!ownIds.has(id)) otherIds.add(id);
  });
  const result = validateDocument(input, {
    otherIds,
    textMode: opts.actor === "editor" ? "editor" : opts.actor,
    ...(opts.tokenIds ? { tokenIds: opts.tokenIds } : {}),
    ...(opts.palette ? { palette: opts.palette } : {}),
    ...(opts.fonts ? { fonts: opts.fonts } : {}),
    ...(opts.assets ? { assets: opts.assets } : {}),
    ...(opts.proTemplates !== undefined ? { proTemplates: opts.proTemplates } : {}),
    ...(opts.catalogue ? { catalogue: opts.catalogue } : {}),
  });
  const doc = result.doc;
  if (!doc) {
    const all = result.issues.length > 0 ? result.issues : [issue("E-001", "$")];
    return rejectWith(current, [...all, ...warnings]);
  }

  const changed: NodeId[] = [];
  const newHashes: Record<NodeId, string> = {};
  for (const [id, n] of Object.entries(doc.nodes)) {
    const before = hasOwn(current.nodes, id) ? current.nodes[id] : undefined;
    if (!before || before.h !== n.h) {
      changed.push(id);
      newHashes[id] = n.h;
    }
  }
  const removed = Object.keys(current.nodes).filter((id) => !hasOwn(doc.nodes, id));

  // Only touched nodes, their ancestors and their subtrees count; untouched nodes keep their old issues.
  const touched = new Set<string>();
  for (const id of changed) {
    for (const s of subtreeIds(doc.nodes, id)) touched.add(s);
    let up: NodeId | null = (doc.nodes[id] as WbNodeInput).parentId;
    for (let guard = 0; up !== null && guard < 16; guard++) {
      touched.add(up);
      up = hasOwn(doc.nodes, up) ? (doc.nodes[up] as WbNodeInput).parentId : null;
    }
  }
  const relevant = result.issues.filter((it) => {
    const m = /^nodes\.([^.]+)\./.exec(it.path);
    return m ? touched.has(m[1] as string) : true;
  });
  const errors = relevant.filter((it) => it.severity === "error");
  if (errors.length > 0) return rejectWith(current, [...errors, ...relevant.filter((it) => it.severity === "warning"), ...warnings]);

  return {
    ok: true,
    doc,
    revision: doc.revision,
    idMap,
    changed,
    removed,
    hashes: newHashes,
    issues: [...relevant, ...warnings],
  };
}
