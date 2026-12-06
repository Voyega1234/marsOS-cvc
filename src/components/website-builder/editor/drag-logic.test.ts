/** Run: npx tsx --test src/components/website-builder/editor/drag-logic.test.ts */
import test from "node:test";
import assert from "node:assert/strict";
import { EXAMPLE_TREE } from "@/lib/website-builder/tree/fixtures/example-tree";
import type { PatchOp } from "@/lib/website-builder/tree/patch-types";
import { applyEntry } from "./editor-logic";
import { dropConstraints, dropOps, pickDropTarget, pickLayerDropTarget, type DropRect } from "./drag-logic";

const HERO = "a1c3e50";
const HEADING = "2b7d4f1";
const TEXT = "5e09a3c";
const BUTTON = "9f2b6d8";
const GRID = "c4a8e21";
const CARD1 = "3d0c1a4";
const CARD2 = "7f13c55";

const apply = (ops: PatchOp[]) => {
  const r = applyEntry(EXAMPLE_TREE, { ops, ids: {} });
  assert.ok(r.ok);
  return r.ok ? r.doc : EXAMPLE_TREE;
};

test("dropConstraints: never into itself or its descendants", () => {
  const c = dropConstraints(EXAMPLE_TREE, GRID, null);
  assert.equal(c.parents[GRID], undefined);
  assert.equal(c.parents[CARD1], undefined);
  assert.equal(c.parents[HERO], true);
  assert.equal(c.rootAllowed, true);
});

test("dropConstraints: an existing widget cannot become a root, a new one can (it gets wrapped)", () => {
  assert.equal(dropConstraints(EXAMPLE_TREE, HEADING, null).rootAllowed, false);
  assert.equal(dropConstraints(EXAMPLE_TREE, null, "heading").rootAllowed, true);
  assert.equal(dropConstraints(EXAMPLE_TREE, HEADING, null).parents[HERO], true);
  // widgets never receive children
  assert.equal(dropConstraints(EXAMPLE_TREE, null, "text").parents[HEADING], undefined);
  assert.deepEqual(dropConstraints(EXAMPLE_TREE, null, null), { rootAllowed: false, parents: {} });
});

test("dropOps: move down inside one parent shifts the index after removal", () => {
  // before the button = index 2 in the current list; after the heading leaves it is index 1
  const ops = dropOps(EXAMPLE_TREE, { kind: "move", id: HEADING }, { parentId: HERO, index: 2 });
  assert.equal(ops.length, 1);
  assert.equal((ops[0] as { index: number }).index, 1);
  assert.deepEqual(apply(ops).nodes[HERO]?.children, [TEXT, HEADING, BUTTON]);
  const end = dropOps(EXAMPLE_TREE, { kind: "move", id: HEADING }, { parentId: HERO, index: 3 });
  assert.deepEqual(apply(end).nodes[HERO]?.children, [TEXT, BUTTON, HEADING]);
});

test("dropOps: move up inside one parent keeps the index", () => {
  const ops = dropOps(EXAMPLE_TREE, { kind: "move", id: BUTTON }, { parentId: HERO, index: 0 });
  assert.equal((ops[0] as { index: number }).index, 0);
  assert.deepEqual(apply(ops).nodes[HERO]?.children, [BUTTON, HEADING, TEXT]);
});

test("dropOps: move into another container", () => {
  const ops = dropOps(EXAMPLE_TREE, { kind: "move", id: BUTTON }, { parentId: CARD2, index: 1 });
  assert.equal((ops[0] as { parentId: string | null }).parentId, CARD2);
  const doc = apply(ops);
  assert.equal(doc.nodes[BUTTON]?.parentId, CARD2);
  assert.equal(doc.nodes[CARD2]?.children[1], BUTTON);
});

test("dropOps: refuses a move into itself or a descendant", () => {
  assert.deepEqual(dropOps(EXAMPLE_TREE, { kind: "move", id: GRID }, { parentId: CARD1, index: 0 }), []);
  assert.deepEqual(dropOps(EXAMPLE_TREE, { kind: "move", id: GRID }, { parentId: GRID, index: 0 }), []);
});

test("dropOps: a move to the same place gives no ops", () => {
  assert.deepEqual(dropOps(EXAMPLE_TREE, { kind: "move", id: TEXT }, { parentId: HERO, index: 1 }), []);
  assert.deepEqual(dropOps(EXAMPLE_TREE, { kind: "move", id: TEXT }, { parentId: HERO, index: 2 }), []);
});

test("dropOps: insert new calls the builder with the clamped position", () => {
  let seen: { parentId: string | null; index: number } | null = null;
  const ops = dropOps(EXAMPLE_TREE, { kind: "new", build: (pos) => { seen = pos; return [{ op: "remove", id: "x" }]; } }, { parentId: HERO, index: 99 });
  assert.equal(ops.length, 1);
  assert.deepEqual(seen, { parentId: HERO, index: 3 });
  assert.deepEqual(dropOps(EXAMPLE_TREE, { kind: "new", build: () => [] }, { parentId: "0000000", index: 0 }), []);
});

const rects: DropRect[] = [
  { id: HERO, parentId: null, x: 0, y: 0, width: 400, height: 300 },
  { id: HEADING, parentId: HERO, x: 10, y: 40, width: 380, height: 40 },
  { id: TEXT, parentId: HERO, x: 10, y: 100, width: 380, height: 60 },
  { id: BUTTON, parentId: HERO, x: 10, y: 180, width: 120, height: 40 },
  { id: GRID, parentId: null, x: 0, y: 300, width: 400, height: 200 },
];

test("pickDropTarget: between siblings along the vertical axis", () => {
  const c = dropConstraints(EXAMPLE_TREE, null, "heading");
  const t = pickDropTarget(rects, { x: 50, y: 140 }, c);
  assert.equal(t?.parentId, HERO);
  assert.equal(t?.index, 2);
  const top = pickDropTarget(rects, { x: 50, y: 60 }, c);
  assert.equal(top?.index, 1);
  assert.deepEqual(top?.line, { x: 10, y: 99, width: 380, height: 2 });
  assert.equal(pickDropTarget(rects, { x: 50, y: 210 }, c)?.index, 3);
});

test("pickDropTarget: the edge of a container drops next to it in its parent", () => {
  const c = dropConstraints(EXAMPLE_TREE, null, "container");
  const t = pickDropTarget(rects, { x: 50, y: 295 }, c);
  assert.equal(t?.parentId, null);
  assert.equal(t?.index, 1);
});

test("pickDropTarget: empty container takes it inside; a widget over no container with no root allowed gives null", () => {
  const empty: DropRect[] = [{ id: HERO, parentId: null, x: 0, y: 0, width: 200, height: 100 }];
  const c = dropConstraints(EXAMPLE_TREE, null, "text");
  const t = pickDropTarget(empty, { x: 100, y: 50 }, c);
  assert.equal(t?.parentId, HERO);
  assert.equal(t?.index, 0);
  assert.equal(pickDropTarget(empty, { x: 500, y: 500 }, { rootAllowed: false, parents: {} }), null);
});

test("pickDropTarget: row layout uses the horizontal axis", () => {
  const row: DropRect[] = [
    { id: GRID, parentId: null, x: 0, y: 0, width: 300, height: 200 },
    { id: CARD1, parentId: GRID, x: 0, y: 20, width: 100, height: 60 },
    { id: CARD2, parentId: GRID, x: 100, y: 20, width: 100, height: 60 },
    { id: "0c6e9d2", parentId: GRID, x: 200, y: 20, width: 100, height: 60 },
  ];
  const c = dropConstraints(EXAMPLE_TREE, null, "container");
  const t = pickDropTarget(row, { x: 170, y: 100 }, c);
  assert.equal(t?.index, 2);
  assert.equal(t?.line.width, 2);
});

test("pickLayerDropTarget: quarters of a row", () => {
  const rows: DropRect[] = [
    { id: HERO, parentId: null, x: 0, y: 0, width: 200, height: 20 },
    { id: HEADING, parentId: HERO, x: 0, y: 20, width: 200, height: 20 },
    { id: TEXT, parentId: HERO, x: 0, y: 40, width: 200, height: 20 },
  ];
  const c = dropConstraints(EXAMPLE_TREE, BUTTON, null);
  assert.deepEqual(pickLayerDropTarget(rows, { x: 5, y: 41 }, c, EXAMPLE_TREE)?.index, 1);
  assert.deepEqual(pickLayerDropTarget(rows, { x: 5, y: 59 }, c, EXAMPLE_TREE)?.index, 2);
  const inside = pickLayerDropTarget(rows, { x: 5, y: 10 }, c, EXAMPLE_TREE);
  assert.equal(inside?.parentId, HERO);
  assert.equal(inside?.index, 3);
  assert.equal(pickLayerDropTarget(rows, { x: 5, y: 500 }, c, EXAMPLE_TREE), null);
});
