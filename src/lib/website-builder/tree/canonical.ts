/** Canonical JSON and hashes. Spec: COMPONENT_SCHEMA §1.3. Server-side only. */
import { sha256TextHex } from "./sha256";
import { isRecord } from "./guards";
import type { DocumentSettings, DocumentKind, NodeId, WbNodeInput } from "./types";

export function sha256Hex(text: string): string {
  return sha256TextHex(text);
}

const sha = (text: string): string => `sha256:${sha256Hex(text)}`;

/**
 * Canonical JSON: keys sorted by UTF-16 code unit, no whitespace, `undefined` object
 * members omitted, -0 written as 0. Throws on non-finite numbers.
 */
export function canonicalJson(value: unknown): string {
  if (value === null) return "null";
  switch (typeof value) {
    case "string":
      return JSON.stringify(value);
    case "boolean":
      return value ? "true" : "false";
    case "number":
      if (!Number.isFinite(value)) throw new Error("canonicalJson: non-finite number");
      return Object.is(value, -0) ? "0" : JSON.stringify(value);
    case "object": {
      if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v === undefined ? null : v)).join(",")}]`;
      const parts: string[] = [];
      for (const key of Object.keys(value).sort()) {
        const v: unknown = Reflect.get(value, key);
        if (v === undefined) continue;
        parts.push(`${JSON.stringify(key)}:${canonicalJson(v)}`);
      }
      return `{${parts.join(",")}}`;
    }
    default:
      throw new Error(`canonicalJson: unsupported type ${typeof value}`);
  }
}

/**
 * Removes `undefined`, `null`, and empty objects/arrays under object keys, recursively.
 * Array elements are kept (positions matter); their insides are pruned.
 */
export function pruneEmpty(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((v) => (v === undefined || v === null ? null : pruneEmpty(v)));
  if (isRecord(value)) {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value)) {
      const v = value[key];
      if (v === undefined || v === null) continue;
      const pruned = pruneEmpty(v);
      if (Array.isArray(pruned) && pruned.length === 0) continue;
      if (isRecord(pruned) && Object.keys(pruned).length === 0) continue;
      Object.defineProperty(out, key, { value: pruned, enumerable: true, writable: true, configurable: true });
    }
    return out;
  }
  return value;
}

/** The object whose canonical JSON is hashed for a node. Derived fields are excluded. */
export function nodeHashInput(node: WbNodeInput): Record<string, unknown> {
  const out: Record<string, unknown> = {
    id: node.id,
    type: node.type,
    parentId: node.parentId,
    children: node.children,
  };
  const pruned: [string, unknown][] = [
    ["content", node.content],
    ["style", node.style],
    ["advanced", node.advanced],
    ["responsive", node.responsive],
    ["tokens", node.tokens],
    ["assets", node.assets],
  ];
  for (const [key, value] of pruned) {
    const p = pruneEmpty(value);
    if (isRecord(p) && Object.keys(p).length > 0) out[key] = p;
  }
  if (node.opaque !== undefined) out.opaque = node.opaque; // kept byte-for-byte, not pruned
  return out;
}

/** h = "sha256:" + hex(sha256(canonical(node fields))). */
export function computeNodeHash(node: WbNodeInput): string {
  return sha(canonicalJson(nodeHashInput(node)));
}

export interface TreeHashes {
  h: Record<NodeId, string>;
  sh: Record<NodeId, string>;
  treeHash: string;
}

interface HashableDocument {
  schemaVersion: number;
  kind: DocumentKind;
  settings: DocumentSettings;
  roots: NodeId[];
  nodes: Record<NodeId, WbNodeInput>;
}

/**
 * Node hashes `h`, subtree hashes `sh(n) = sha256(h(n) + sh(c1) + ...)` and the document
 * `treeHash`. Hash strings are concatenated with their "sha256:" prefix. Throws on a missing
 * child or a cycle (the validator reports those before calling this).
 */
export function computeTreeHashes(doc: HashableDocument): TreeHashes {
  const h: Record<NodeId, string> = {};
  const sh: Record<NodeId, string> = {};
  const visiting = new Set<NodeId>();

  const visit = (id: NodeId): string => {
    const done = sh[id];
    if (done !== undefined) return done;
    const node = doc.nodes[id];
    if (!node) throw new Error(`computeTreeHashes: missing node ${id}`);
    if (visiting.has(id)) throw new Error(`computeTreeHashes: cycle at ${id}`);
    visiting.add(id);
    const own = computeNodeHash(node);
    h[id] = own;
    let acc = own;
    for (const child of node.children) acc += visit(child);
    visiting.delete(id);
    return (sh[id] = sha(acc));
  };

  let tail = "";
  for (const root of doc.roots) tail += visit(root);
  const head = canonicalJson(
    pruneEmpty({ schemaVersion: doc.schemaVersion, kind: doc.kind, settings: doc.settings, roots: doc.roots }),
  );
  // Nodes outside the roots still get an `h` (the validator reports them as orphans).
  for (const id of Object.keys(doc.nodes)) {
    const n = doc.nodes[id];
    if (n && h[id] === undefined) h[id] = computeNodeHash(n);
  }
  return { h, sh, treeHash: sha(head + tail) };
}
