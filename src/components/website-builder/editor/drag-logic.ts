/**
 * Pure drag-and-drop rules of the visual editor (no React, no DOM): which parents may receive the dragged thing,
 * where a pointer position lands among measured boxes, and the patch ops for the drop.
 *
 * All boxes and points must share one coordinate space (the overlay uses scaled iframe pixels).
 */
import { getEntry } from "@/lib/website-builder/tree/catalogue";
import { TREE_LIMITS, type WbDocument, type WbNode } from "@/lib/website-builder/tree/types";
import type { PatchOp } from "@/lib/website-builder/tree/patch-types";

export interface DropRect {
  id: string;
  parentId: string | null;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DropLine {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DropTarget {
  parentId: string | null;
  /** Position in the parent's child list as it is now (before the dragged node leaves its old place). */
  index: number;
  line: DropLine;
}

export interface DropConstraints {
  /** Roots accept the dragged thing (containers, and any new widget: the insert helper wraps it). */
  rootAllowed: boolean;
  /** Existing containers that may receive it. */
  parents: Record<string, true>;
}

export type DropSource =
  | { kind: "move"; id: string }
  /** `build` makes the insert ops for one position (palette helpers insertOps / blockOps). */
  | { kind: "new"; build: (pos: { parentId: string | null; index: number }) => PatchOp[] };

const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

function siblingsOf(doc: Pick<WbDocument, "roots" | "nodes">, parentId: string | null): string[] {
  if (parentId === null) return doc.roots;
  return has(doc.nodes, parentId) ? (doc.nodes[parentId] as WbNode).children : [];
}

/** Height of the subtree below `id`, the node itself counting 1. */
function subtreeHeight(doc: Pick<WbDocument, "nodes">, id: string, guard = 0): number {
  const n = has(doc.nodes, id) ? doc.nodes[id] : undefined;
  if (!n || guard > 20) return 1;
  let max = 0;
  for (const c of n.children) max = Math.max(max, subtreeHeight(doc, c, guard + 1));
  return 1 + max;
}

function depthOf(doc: Pick<WbDocument, "nodes">, id: string): number {
  let d = 0;
  let cur: WbNode | undefined = has(doc.nodes, id) ? doc.nodes[id] : undefined;
  while (cur && d < 40) {
    d += 1;
    cur = cur.parentId !== null && has(doc.nodes, cur.parentId) ? doc.nodes[cur.parentId] : undefined;
  }
  return d;
}

/** True when `id` is `ancestorId` or lies below it. */
export function isSelfOrDescendant(doc: Pick<WbDocument, "nodes">, id: string, ancestorId: string): boolean {
  let cur: string | null = id;
  for (let i = 0; cur !== null && i < 40; i++) {
    if (cur === ancestorId) return true;
    cur = has(doc.nodes, cur) ? (doc.nodes[cur] as WbNode).parentId : null;
  }
  return false;
}

/**
 * Which parents may receive the dragged node (`draggedId`) or a new thing (`newType`, `newHeight` = levels it
 * brings, 1 for a widget). Never into itself or its own descendants; only containers; depth and child limits kept.
 */
export function dropConstraints(
  doc: WbDocument,
  draggedId: string | null,
  newType: string | null,
  newHeight = 1,
): DropConstraints {
  const out: DropConstraints = { rootAllowed: false, parents: {} };
  let type: string | null = null;
  let height = newHeight;
  if (draggedId !== null) {
    if (!has(doc.nodes, draggedId)) return out;
    type = (doc.nodes[draggedId] as WbNode).type;
    height = subtreeHeight(doc, draggedId);
  } else if (newType !== null) {
    type = newType;
  }
  if (type === null) return out;
  // A widget cannot be a root on its own; a new widget is wrapped by the insert helper, an existing one is not.
  out.rootAllowed = type === "container" || draggedId === null;
  const dragged = draggedId !== null ? (doc.nodes[draggedId] as WbNode) : null;
  for (const id of Object.keys(doc.nodes)) {
    const n = doc.nodes[id] as WbNode;
    const entry = getEntry(n.type);
    if (!entry || entry.children !== "free") continue;
    if (draggedId !== null && isSelfOrDescendant(doc, id, draggedId)) continue;
    const count = dragged !== null && dragged.parentId === id ? n.children.length - 1 : n.children.length;
    if (count >= TREE_LIMITS.maxChildren) continue;
    if (depthOf(doc, id) + height > TREE_LIMITS.maxDepth) continue;
    out.parents[id] = true;
  }
  return out;
}

function parentAllowed(c: DropConstraints, parentId: string | null): boolean {
  return parentId === null ? c.rootAllowed : has(c.parents, parentId);
}

function contains(r: DropRect, x: number, y: number): boolean {
  return x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height;
}

function insideLine(r: DropRect): DropLine {
  return { x: r.x + 4, y: r.y + r.height / 2 - 1, width: Math.max(0, r.width - 8), height: 2 };
}

/** Before or after the nearest sibling along the main axis of the parent, for the siblings in `sibs`. */
function pickAmong(sibs: DropRect[], point: { x: number; y: number }): { index: number; line: DropLine } {
  const first = sibs[0] as DropRect;
  const last = sibs[sibs.length - 1] as DropRect;
  const horizontal = sibs.length > 1 && Math.abs(last.x - first.x) > Math.abs(last.y - first.y);
  let index = sibs.length;
  for (let i = 0; i < sibs.length; i++) {
    const s = sibs[i] as DropRect;
    const mid = horizontal ? s.x + s.width / 2 : s.y + s.height / 2;
    if ((horizontal ? point.x : point.y) < mid) {
      index = i;
      break;
    }
  }
  if (horizontal) {
    if (index < sibs.length) {
      const s = sibs[index] as DropRect;
      return { index, line: { x: s.x - 1, y: s.y, width: 2, height: s.height } };
    }
    return { index, line: { x: last.x + last.width - 1, y: last.y, width: 2, height: last.height } };
  }
  if (index < sibs.length) {
    const s = sibs[index] as DropRect;
    return { index, line: { x: s.x, y: s.y - 1, width: s.width, height: 2 } };
  }
  return { index, line: { x: last.x, y: last.y + last.height - 1, width: last.width, height: 2 } };
}

/**
 * Where a drop at `point` lands. `rects` must list every node in document order (so sibling order is the child
 * order). The deepest allowed container under the pointer receives it; the outer 25% (at most 16) of a container's
 * height drops next to it in its own parent instead. An empty container takes it inside.
 */
export function pickDropTarget(
  rects: DropRect[],
  point: { x: number; y: number },
  constraints: DropConstraints,
): DropTarget | null {
  const byId: Record<string, DropRect> = {};
  for (const r of rects) byId[r.id] = r;

  let host: DropRect | null = null;
  for (const r of rects) {
    if (!has(constraints.parents, r.id) || !contains(r, point.x, point.y)) continue;
    if (host === null || r.width * r.height <= host.width * host.height) host = r;
  }

  const childrenOf = (parentId: string | null) => rects.filter((r) => r.parentId === parentId);

  if (host !== null) {
    const zone = Math.min(16, host.height * 0.25);
    const edge = point.y - host.y < zone ? "before" : host.y + host.height - point.y < zone ? "after" : null;
    if (edge !== null && parentAllowed(constraints, host.parentId)) {
      const sibs = childrenOf(host.parentId);
      const at = sibs.findIndex((s) => s.id === (host as DropRect).id);
      if (at >= 0) {
        const index = edge === "before" ? at : at + 1;
        const line: DropLine = edge === "before"
          ? { x: host.x, y: host.y - 1, width: host.width, height: 2 }
          : { x: host.x, y: host.y + host.height - 1, width: host.width, height: 2 };
        return { parentId: host.parentId, index, line };
      }
    }
    const sibs = childrenOf(host.id);
    if (sibs.length === 0) return { parentId: host.id, index: 0, line: insideLine(host) };
    const p = pickAmong(sibs, point);
    return { parentId: host.id, index: p.index, line: p.line };
  }

  if (!constraints.rootAllowed) return null;
  const roots = childrenOf(null);
  if (roots.length === 0) return { parentId: null, index: 0, line: { x: 0, y: 0, width: 100, height: 2 } };
  const p = pickAmong(roots, point);
  return { parentId: null, index: p.index, line: p.line };
}

/** One row of the layers panel, same shape as a canvas rect. */
export type LayerRow = DropRect;

/**
 * Drop position among layers-panel rows (visible rows only, top to bottom). Top quarter of a row = before it,
 * bottom quarter = after it, the middle = inside it when it may receive the node, otherwise by half.
 */
export function pickLayerDropTarget(
  rows: LayerRow[],
  point: { x: number; y: number },
  constraints: DropConstraints,
  doc: Pick<WbDocument, "roots" | "nodes">,
): DropTarget | null {
  const row = rows.find((r) => point.y >= r.y && point.y <= r.y + r.height);
  if (!row) return null;
  const t = (point.y - row.y) / Math.max(1, row.height);
  const at = siblingsOf(doc, row.parentId).indexOf(row.id);
  const before: DropLine = { x: row.x, y: row.y - 1, width: row.width, height: 2 };
  const after: DropLine = { x: row.x, y: row.y + row.height - 1, width: row.width, height: 2 };
  const inside = t >= 0.25 && t <= 0.75 && has(constraints.parents, row.id);
  if (inside) {
    const n = doc.nodes[row.id] as WbNode;
    return { parentId: row.id, index: n.children.length, line: { x: row.x + 16, y: after.y, width: Math.max(0, row.width - 16), height: 2 } };
  }
  if (!parentAllowed(constraints, row.parentId) || at < 0) return null;
  return t < 0.5 ? { parentId: row.parentId, index: at, line: before } : { parentId: row.parentId, index: at + 1, line: after };
}

/**
 * Ops for a drop. A move to the same place, into itself or into a descendant gives no ops. For a move the target
 * index is the one pickDropTarget returned (before removal); it is shifted here because `move` counts positions
 * after the node has left its old place.
 */
export function dropOps(
  doc: WbDocument,
  source: DropSource,
  target: { parentId: string | null; index: number },
): PatchOp[] {
  if (target.parentId !== null && !has(doc.nodes, target.parentId)) return [];
  if (source.kind === "new") {
    const len = siblingsOf(doc, target.parentId).length;
    const index = Math.max(0, Math.min(target.index, len));
    return source.build({ parentId: target.parentId, index });
  }
  if (!has(doc.nodes, source.id)) return [];
  const node = doc.nodes[source.id] as WbNode;
  if (target.parentId !== null && isSelfOrDescendant(doc, target.parentId, source.id)) return [];
  const oldSibs = siblingsOf(doc, node.parentId);
  const oldIndex = oldSibs.indexOf(source.id);
  if (oldIndex < 0) return [];
  const samePlace = node.parentId === target.parentId;
  const lenAfter = siblingsOf(doc, target.parentId).length - (samePlace ? 1 : 0);
  let index = target.index;
  if (samePlace && oldIndex < index) index -= 1;
  index = Math.max(0, Math.min(index, lenAfter));
  if (samePlace && index === oldIndex) return [];
  return [{ op: "move", id: source.id, parentId: target.parentId, index, expectHash: node.h }];
}
