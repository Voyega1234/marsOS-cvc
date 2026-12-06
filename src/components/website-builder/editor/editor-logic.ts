/**
 * Pure pieces of the visual editor (no React, no DOM): op re-stamping, id translation, the queue fold,
 * text conversion from the canvas and the layer labels.
 *
 * The editor keeps two documents: `serverDoc` (what the server confirmed last) and the screen document,
 * which is always `fold(serverDoc, queue)`. A queue entry is the raw op list the user emitted plus the ids the
 * client chose for its inserts, so a re-fold gives the same ids and later entries that point at them stay valid.
 */
import { applyPatch } from "@/lib/website-builder/tree/patch";
import { collectDocumentIds, generateNodeId } from "@/lib/website-builder/tree/ids";
import type { NewNode, PatchOp, WbPatch } from "@/lib/website-builder/tree/patch-types";
import type { TreeIssue, WbDocument, WbNode } from "@/lib/website-builder/tree/types";

export interface QueueEntry {
  ops: PatchOp[];
  reason?: string;
  /** tempId of every insert in `ops` -> the node id the client gave it. Filled by the first apply. */
  ids: Record<string, string>;
}

export type ApplyEntryResult =
  | { ok: true; doc: WbDocument; patch: WbPatch; idMap: Record<string, string> }
  | { ok: false; issue: TreeIssue | null };

/** Copies every op and sets `expectHash` from `doc` for each op that targets an existing node. */
export function restampOps(ops: PatchOp[], doc: WbDocument): PatchOp[] {
  const temps: Record<string, true> = {};
  for (const op of ops) if (op.op === "insert") temps[op.tempId] = true;
  return ops.map((op): PatchOp => {
    if (op.op === "insert" || op.op === "setSettings" || op.op === "replaceSubtree") return { ...op };
    const copy = { ...op } as PatchOp & { expectHash?: string };
    if (temps[op.id]) {
      delete copy.expectHash;
      return copy;
    }
    const node = Object.prototype.hasOwnProperty.call(doc.nodes, op.id) ? doc.nodes[op.id] : undefined;
    if (node) copy.expectHash = node.h;
    return copy;
  });
}

/** Rewrites node ids (`id`, `parentId`) through `map`. Ids not in the map are kept. */
export function translateOps(ops: PatchOp[], map: Record<string, string>): PatchOp[] {
  const has = (k: string) => Object.prototype.hasOwnProperty.call(map, k);
  return ops.map((op): PatchOp => {
    const copy = { ...op } as Record<string, unknown>;
    if (typeof copy.id === "string" && has(copy.id)) copy.id = map[copy.id];
    if (typeof copy.parentId === "string" && has(copy.parentId)) copy.parentId = map[copy.parentId];
    return copy as unknown as PatchOp;
  });
}

/** Renames node ids in a whole document (history snapshots). Hashes are left; the server recomputes them. */
export function renameDocIds(doc: WbDocument, map: Record<string, string>): WbDocument {
  const keys = Object.keys(map);
  if (keys.length === 0) return doc;
  const nm = (id: string) => (Object.prototype.hasOwnProperty.call(map, id) ? (map[id] as string) : id);
  const nodes: Record<string, WbNode> = {};
  for (const id of Object.keys(doc.nodes)) {
    const n = doc.nodes[id] as WbNode;
    nodes[nm(id)] = { ...n, id: nm(id), parentId: n.parentId === null ? null : nm(n.parentId), children: n.children.map(nm) };
  }
  return { ...doc, roots: doc.roots.map(nm), nodes };
}

/** Applies one queue entry to `base`: ops re-stamped from `base`, inserts keep the ids stored in the entry. */
export function applyEntry(base: WbDocument, entry: QueueEntry): ApplyEntryResult {
  const ops = restampOps(entry.ops, base);
  const temps: string[] = [];
  for (const op of ops) if (op.op === "insert") temps.push(op.tempId);
  const useStored = temps.length > 0 && temps.every((t) => typeof entry.ids[t] === "string");
  let i = 0;
  const generateId = (taken: ReadonlySet<string>): string => {
    const want = useStored ? entry.ids[temps[i] as string] : undefined;
    i += 1;
    return want && !taken.has(want) ? want : generateNodeId(taken);
  };
  const patch: WbPatch = { pageId: base.pageId, baseRevision: base.revision, origin: "editor", ops };
  if (entry.reason) patch.reason = entry.reason.slice(0, 200);
  const result = applyPatch(base, patch, { actor: "editor", takenIds: collectDocumentIds(base.nodes), generateId });
  if (!result.ok) return { ok: false, issue: result.issues[0] ?? null };
  return { ok: true, doc: result.doc, patch, idMap: result.idMap };
}

/** Screen document = server document + every queued entry. Entries that no longer apply are dropped. */
export function foldEntries(server: WbDocument, entries: QueueEntry[]): { doc: WbDocument; entries: QueueEntry[]; dropped: number } {
  let doc = server;
  const kept: QueueEntry[] = [];
  let dropped = 0;
  for (const entry of entries) {
    const r = applyEntry(doc, entry);
    if (!r.ok) {
      dropped += 1;
      continue;
    }
    doc = r.doc;
    kept.push({ ...entry, ids: r.idMap });
  }
  return { doc, entries: kept, dropped };
}

/** clientId -> serverId for the inserts of a confirmed entry. */
export function idTranslation(entry: QueueEntry, serverIdMap: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const temp of Object.keys(serverIdMap)) {
    const clientId = entry.ids[temp];
    const serverId = serverIdMap[temp] as string;
    if (clientId && clientId !== serverId) out[clientId] = serverId;
  }
  return out;
}

/** Same key for repeated edits of the same fields (typing in an input), so they form one undo step. */
export function coalesceKey(ops: PatchOp[]): string | null {
  const parts: string[] = [];
  for (const op of ops) {
    if (op.op !== "set" && op.op !== "unset" && op.op !== "setToken" && op.op !== "setAsset") return null;
    parts.push(`${op.op}:${op.id}:${op.path}`);
  }
  return parts.length > 0 ? parts.join("|") : null;
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Plain text from the canvas -> `<p>` paragraphs, one per line, markup escaped. */
export function plainTextToHtml(value: string): string {
  const lines = value.split(/\r\n|\r|\n/).filter((l) => l.trim() !== "");
  if (lines.length === 0) return "<p></p>";
  return lines.map((l) => `<p>${escapeHtml(l)}</p>`).join("");
}

const TYPE_LABEL: Record<string, string> = {
  container: "กล่อง",
  heading: "หัวข้อ",
  text: "ข้อความ",
  image: "รูปภาพ",
  video: "วิดีโอ",
  button: "ปุ่ม",
  "icon-box": "กล่องไอคอน",
  spacer: "ช่องว่าง",
};

export function typeLabel(type: string): string {
  return TYPE_LABEL[type] ?? type;
}

const ENTITIES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&nbsp;": " " };

export function stripTags(html: string): string {
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/&(amp|lt|gt|quot|nbsp|#39);/g, (m) => ENTITIES[m] ?? m)
    .replace(/\s+/g, " ")
    .trim();
}

function shorten(s: string, max: number): string {
  const chars = Array.from(s);
  return chars.length > max ? `${chars.slice(0, max).join("")}…` : s;
}

/** Short row label for the layers panel: its own text when it has some, otherwise the Thai type name. */
export function layerLabel(node: Pick<WbNode, "type" | "content" | "assets">): string {
  const c = node.content as Record<string, unknown>;
  let text = "";
  if ((node.type === "heading" || node.type === "button") && typeof c.text === "string") text = stripTags(c.text);
  else if (node.type === "icon-box" && typeof c.title === "string") text = stripTags(c.title);
  else if (node.type === "text" && typeof c.html === "string") {
    const words = stripTags(c.html).split(" ").filter(Boolean);
    text = words.slice(0, 6).join(" ");
  } else if (node.type === "image") {
    const refs = Object.keys(node.assets ?? {});
    const first = refs.length > 0 ? node.assets[refs[0] as string] : undefined;
    text = first && typeof first.alt === "string" ? first.alt.trim() : "";
  }
  return text ? shorten(text, 28) : typeLabel(node.type);
}

/** Short Thai text for a rejected patch. */
export function issueText(issue: TreeIssue | null | undefined): string {
  if (!issue) return "การแก้ไขนี้ไม่ผ่านการตรวจสอบ";
  if (issue.code === "E-051") return "ข้อความมีรูปแบบหรือโค้ดที่ไม่อนุญาต";
  if (issue.code === "E-CONFLICT") return "ส่วนนี้ถูกแก้ไขไปก่อนหน้านี้";
  if (issue.code.indexOf("E-PATCH-TARGET") === 0) return "ไม่พบส่วนที่จะแก้ไข";
  return `การแก้ไขนี้ไม่ผ่านการตรวจสอบ (${issue.code} ${issue.path})`;
}

// ---------- duplicate and sibling moves ----------

const hasKey = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

/**
 * Ops that insert a deep copy of `id` right after it, parents before children. Repeater item ids inside the copy get
 * new ids. Nodes that carry an opaque payload cannot be copied: no ops.
 */
export function duplicateOps(doc: WbDocument, id: string): PatchOp[] {
  if (!hasKey(doc.nodes, id)) return [];
  const root = doc.nodes[id] as WbNode;
  const taken = new Set<string>(collectDocumentIds(doc.nodes));
  const ops: PatchOp[] = [];
  let n = 0;
  let blocked = false;
  const visit = (nodeId: string, parentRef: string | null, index: number, depth: number): void => {
    const node = hasKey(doc.nodes, nodeId) ? (doc.nodes[nodeId] as WbNode) : undefined;
    if (!node || depth > 12 || node.opaque) {
      blocked = true;
      return;
    }
    const content = clone(node.content) as Record<string, unknown>;
    if (Array.isArray(content.items)) {
      content.items = content.items.map((item) => {
        if (item && typeof item === "object" && typeof (item as { id?: unknown }).id === "string") {
          const fresh = generateNodeId(taken);
          taken.add(fresh);
          return { ...(item as Record<string, unknown>), id: fresh };
        }
        return item;
      });
    }
    const copy: NewNode = {
      type: node.type,
      content: content as NewNode["content"],
      style: clone(node.style),
      advanced: clone(node.advanced),
      responsive: clone(node.responsive),
      tokens: clone(node.tokens),
      assets: clone(node.assets),
    };
    n += 1;
    const tempId = `dup${n}`;
    ops.push({ op: "insert", tempId, parentId: parentRef, index, node: copy });
    node.children.forEach((c, i) => visit(c, tempId, i, depth + 1));
  };
  const siblings = root.parentId === null ? doc.roots : hasKey(doc.nodes, root.parentId) ? (doc.nodes[root.parentId] as WbNode).children : [];
  const at = siblings.indexOf(id);
  if (at < 0) return [];
  visit(id, root.parentId, at + 1, 0);
  return blocked ? [] : ops;
}

/** Ops that move `id` one place up (-1) or down (1) among its siblings; none at either end. */
export function moveSiblingOps(doc: WbDocument, id: string, dir: -1 | 1): PatchOp[] {
  if (!hasKey(doc.nodes, id)) return [];
  const node = doc.nodes[id] as WbNode;
  const siblings = node.parentId === null ? doc.roots : hasKey(doc.nodes, node.parentId) ? (doc.nodes[node.parentId] as WbNode).children : [];
  const idx = siblings.indexOf(id);
  const to = idx + dir;
  if (idx < 0 || to < 0 || to >= siblings.length) return [];
  return [{ op: "move", id, parentId: node.parentId, index: to, expectHash: node.h }];
}
