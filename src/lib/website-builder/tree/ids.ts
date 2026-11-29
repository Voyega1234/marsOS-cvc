/** Node ids: 7 lowercase hex characters from a CSPRNG (COMPONENT_SCHEMA §1, "Ids"). */
import { isRecord } from "./guards";
import type { JsonObject, NodeId, WbNodeInput } from "./types";

export const NODE_ID_RE = /^[0-9a-f]{7}$/;

/**
 * 28 uniformly random bits (16^7 = 2^28 ids). Web Crypto, because this file is bundled for the browser editor
 * as well as the server; `node:crypto` cannot be imported there.
 */
function random28(): number {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return buf[0] >>> 4;
}

export function isNodeId(value: unknown): value is NodeId {
  return typeof value === "string" && NODE_ID_RE.test(value);
}

/** One new id that is not in `taken`. Does not add it to `taken`. */
export function generateNodeId(taken: ReadonlySet<string>): NodeId {
  for (let attempt = 0; attempt < 1000; attempt++) {
    const id = random28().toString(16).padStart(7, "0");
    if (!taken.has(id)) return id;
  }
  throw new Error("generateNodeId: could not find a free id");
}

/** `count` distinct new ids, none in `taken`. `taken` is left unchanged. */
export function generateNodeIds(count: number, taken: ReadonlySet<string>): NodeId[] {
  const used = new Set(taken);
  const out: NodeId[] = [];
  for (let i = 0; i < count; i++) {
    const id = generateNodeId(used);
    used.add(id);
    out.push(id);
  }
  return out;
}

/** Repeater item ids: content.items[n].id (same format, same uniqueness rule). */
export function repeaterIds(content: JsonObject): string[] {
  const items = content.items;
  if (!Array.isArray(items)) return [];
  const out: string[] = [];
  for (const item of items) {
    if (isRecord(item) && typeof item.id === "string") out.push(item.id);
  }
  return out;
}

/** Every id used by a document: node ids plus repeater ids. */
export function collectDocumentIds(nodes: Record<NodeId, WbNodeInput>): Set<string> {
  const ids = new Set<string>();
  for (const [key, node] of Object.entries(nodes)) {
    ids.add(key);
    ids.add(node.id);
    for (const rid of repeaterIds(node.content)) ids.add(rid);
  }
  return ids;
}
