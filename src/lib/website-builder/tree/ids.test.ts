/** Run: npx tsx src/lib/website-builder/tree/ids.test.ts */
import test from "node:test";
import assert from "node:assert/strict";
import { collectDocumentIds, generateNodeId, generateNodeIds, isNodeId, NODE_ID_RE } from "./ids";
import { EXAMPLE_TREE_INPUT } from "./fixtures/example-tree";

test("isNodeId: exactly 7 lowercase hex characters", () => {
  assert.equal(isNodeId("a1c3e50"), true);
  assert.equal(isNodeId("0000000"), true);
  assert.equal(isNodeId("A1C3E50"), false);
  assert.equal(isNodeId("a1c3e5"), false);
  assert.equal(isNodeId("a1c3e500"), false);
  assert.equal(isNodeId("g1c3e50"), false);
  assert.equal(isNodeId(1234567), false);
  assert.equal(isNodeId(undefined), false);
});

test("generateNodeId: 7 hex characters, never in the taken set", () => {
  const taken = new Set<string>();
  for (let i = 0; i < 2000; i++) {
    const id = generateNodeId(taken);
    assert.match(id, NODE_ID_RE);
    assert.equal(taken.has(id), false);
    taken.add(id);
  }
  assert.equal(taken.size, 2000);
});

test("generateNodeIds: distinct, avoids taken ids, leaves the input set unchanged", () => {
  const taken = new Set(["a1c3e50", "c4a8e21"]);
  const ids = generateNodeIds(500, taken);
  assert.equal(new Set(ids).size, 500);
  assert.equal(taken.size, 2);
  for (const id of ids) {
    assert.match(id, NODE_ID_RE);
    assert.equal(taken.has(id), false);
  }
});

test("generateNodeId: throws when no free id can be found", () => {
  class Everything extends Set<string> {
    override has(): boolean {
      return true;
    }
  }
  assert.throws(() => generateNodeId(new Everything()));
});

test("collectDocumentIds: node ids and repeater ids", () => {
  const ids = collectDocumentIds(EXAMPLE_TREE_INPUT.nodes);
  assert.equal(ids.size, 11);
  assert.ok(ids.has("6a9e2b0"));
  const withRows = structuredClone(EXAMPLE_TREE_INPUT.nodes);
  const first = withRows.a1c3e50;
  assert.ok(first);
  first.content = { items: [{ id: "1111111" }, { id: "2222222" }] };
  assert.equal(collectDocumentIds(withRows).size, 13);
});
