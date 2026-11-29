/** Run: npx tsx src/lib/website-builder/tree/canonical.test.ts */
import test from "node:test";
import assert from "node:assert/strict";
import { canonicalJson, computeNodeHash, computeTreeHashes, pruneEmpty } from "./canonical";
import { EXAMPLE_TREE, EXAMPLE_TREE_INPUT } from "./fixtures/example-tree";
import type { WbDocument } from "./types";

test("canonicalJson: sorted keys, no whitespace, -0 is 0, undefined omitted", () => {
  assert.equal(canonicalJson({ b: 1, a: [2, { d: true, c: null }] }), '{"a":[2,{"c":null,"d":true}],"b":1}');
  assert.equal(canonicalJson({ n: -0 }), '{"n":0}');
  assert.equal(canonicalJson({ a: undefined, b: 1 }), '{"b":1}');
  assert.equal(canonicalJson("ไทย"), '"ไทย"');
});

test("canonicalJson: sorts by UTF-16 code unit and rejects non-finite numbers", () => {
  assert.equal(canonicalJson({ b: 1, B: 2, "é": 3, z: 4 }), '{"B":2,"b":1,"z":4,"é":3}');
  assert.throws(() => canonicalJson({ n: Number.NaN }));
  assert.throws(() => canonicalJson({ n: Infinity }));
});

test("pruneEmpty removes null, empty objects and empty arrays under keys, keeps array positions", () => {
  assert.deepEqual(pruneEmpty({ a: {}, b: [], c: null, d: { e: {} }, f: 0, g: "", h: false }), { f: 0, g: "", h: false });
  assert.deepEqual(pruneEmpty({ a: [{}, 1] }), { a: [{}, 1] });
});

test("node hash: empty optional objects do not change h", () => {
  const base = structuredClone(EXAMPLE_TREE_INPUT.nodes["2b7d4f1"]);
  assert.ok(base);
  const withEmpties = { ...base, advanced: {}, responsive: {}, assets: {}, content: { ...base.content, extra: {} } };
  assert.equal(computeNodeHash(withEmpties), computeNodeHash(base));
});

test("node hash: derived fields are excluded, content changes are not", () => {
  const node = EXAMPLE_TREE.nodes["2b7d4f1"];
  assert.ok(node);
  assert.match(node.h, /^sha256:[0-9a-f]{64}$/);
  assert.equal(computeNodeHash({ ...node, h: "sha256:junk", validation: { status: "error", issues: [] } }), node.h);
  assert.notEqual(computeNodeHash({ ...node, content: { ...node.content, text: "x" } }), node.h);
});

test("treeHash is deterministic and identical to the validator output", () => {
  const a = computeTreeHashes(EXAMPLE_TREE);
  const b = computeTreeHashes(structuredClone(EXAMPLE_TREE));
  assert.equal(a.treeHash, b.treeHash);
  assert.equal(a.treeHash, EXAMPLE_TREE.treeHash);
  assert.match(a.treeHash, /^sha256:[0-9a-f]{64}$/);
});

test("CS-10: a node change changes its h, its ancestors' sh and treeHash, and no sibling h", () => {
  const before = computeTreeHashes(EXAMPLE_TREE);
  const changed: WbDocument = structuredClone(EXAMPLE_TREE);
  const target = changed.nodes["6a9e2b0"]; // icon-box inside card 3d0c1a4
  assert.ok(target);
  target.content = { ...target.content, title: "เร็วมาก" };
  const after = computeTreeHashes(changed);

  assert.notEqual(after.h["6a9e2b0"], before.h["6a9e2b0"]);
  for (const id of ["6a9e2b0", "3d0c1a4", "c4a8e21"]) assert.notEqual(after.sh[id], before.sh[id], `sh ${id}`);
  assert.notEqual(after.treeHash, before.treeHash);
  // Ancestors keep their own h (their fields did not change); siblings and the other root are untouched.
  for (const id of Object.keys(before.h)) {
    if (id !== "6a9e2b0") assert.equal(after.h[id], before.h[id], `h ${id}`);
  }
  for (const id of ["a1c3e50", "2b7d4f1", "5e09a3c", "9f2b6d8", "7f13c55", "b28d4e1", "0c6e9d2", "f47a3b8"]) {
    assert.equal(after.sh[id], before.sh[id], `sh ${id}`);
  }
});

test("child order is part of the parent's hash and subtree hash", () => {
  const before = computeTreeHashes(EXAMPLE_TREE);
  const swapped: WbDocument = structuredClone(EXAMPLE_TREE);
  const row = swapped.nodes.c4a8e21;
  assert.ok(row);
  row.children = ["7f13c55", "3d0c1a4", "0c6e9d2"];
  const after = computeTreeHashes(swapped);
  assert.notEqual(after.h.c4a8e21, before.h.c4a8e21);
  assert.notEqual(after.treeHash, before.treeHash);
  assert.equal(after.h["3d0c1a4"], before.h["3d0c1a4"]);
});

test("document settings and kind are part of treeHash; the stored treeHash is not", () => {
  const before = computeTreeHashes(EXAMPLE_TREE);
  const renamed = structuredClone(EXAMPLE_TREE);
  renamed.settings.title = "หน้าอื่น";
  assert.notEqual(computeTreeHashes(renamed).treeHash, before.treeHash);
  const rehashed = structuredClone(EXAMPLE_TREE);
  rehashed.treeHash = "sha256:00";
  assert.equal(computeTreeHashes(rehashed).treeHash, before.treeHash);
});

test("computeTreeHashes throws on a cycle", () => {
  const cyc: WbDocument = structuredClone(EXAMPLE_TREE);
  const deep = cyc.nodes["6a9e2b0"];
  assert.ok(deep);
  deep.children = ["c4a8e21"];
  assert.throws(() => computeTreeHashes(cyc), /cycle/);
});
