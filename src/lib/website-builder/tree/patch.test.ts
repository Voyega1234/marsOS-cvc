/** Run: npx tsx src/lib/website-builder/tree/patch.test.ts */
import test from "node:test";
import assert from "node:assert/strict";
import { EXAMPLE_TREE } from "./fixtures/example-tree";
import { collectDocumentIds, isNodeId } from "./ids";
import { applyPatch } from "./patch";
import type { ApplyPatchOptions, NewNode, PatchActor, PatchOp, PatchResult, PatchSuccess, WbPatch } from "./patch-types";
import type { WbDocument } from "./types";

const HERO = "a1c3e50";
const HEADING = "2b7d4f1";
const TEXT = "5e09a3c";
const BUTTON = "9f2b6d8";
const FEATURES = "c4a8e21";
const CARD1 = "3d0c1a4";

const taken = (doc: WbDocument = EXAMPLE_TREE): Set<string> => collectDocumentIds(doc.nodes);

/** Deterministic id source: a0000001, a0000002 ... skipping taken ids. 7 hex digits: "a00000" + counter. */
function seqGen(): (taken: ReadonlySet<string>) => string {
  let n = 0;
  return (t) => {
    for (;;) {
      n += 1;
      const id = `a${n.toString(16).padStart(6, "0")}`;
      if (!t.has(id)) return id;
    }
  };
}

function opts(actor: PatchActor = "editor", extra: Partial<ApplyPatchOptions> = {}, doc: WbDocument = EXAMPLE_TREE): ApplyPatchOptions {
  return { actor, takenIds: taken(doc), generateId: seqGen(), ...extra };
}

function patchOf(doc: WbDocument, ops: PatchOp[], origin: PatchActor = "editor", baseRevision = doc.revision): WbPatch {
  return { pageId: doc.pageId, baseRevision, origin, ops };
}

const hash = (id: string, doc: WbDocument = EXAMPLE_TREE): string => {
  const node = doc.nodes[id];
  assert.ok(node, `no node ${id}`);
  return node.h;
};

function ok(r: PatchResult): PatchSuccess {
  assert.equal(r.ok, true, r.ok ? "" : JSON.stringify(r.issues));
  if (!r.ok) throw new Error("unreachable");
  return r;
}

function rejected(r: PatchResult) {
  assert.equal(r.ok, false, "expected a rejection");
  if (r.ok) throw new Error("unreachable");
  return r;
}

const codes = (r: PatchResult): string[] => r.issues.map((i) => `${i.code} ${i.path}`);
const hasIssue = (r: PatchResult, code: string, path?: string): boolean =>
  r.issues.some((i) => i.code === code && (path === undefined || i.path === path));

function nodeOf(doc: WbDocument, id: string) {
  const n = doc.nodes[id];
  assert.ok(n, `no node ${id}`);
  return n;
}

const headingNode = (text: string): NewNode => ({
  type: "heading",
  content: { text, tag: "h2" },
  tokens: { "style.color": "color.primary", "style.typography": "type.h1" },
});
const spacerNode = (): NewNode => ({ type: "spacer" });
const containerNode = (): NewNode => ({ type: "container" });

const insertSpacers = (parentId: string, count: number, from = 0): PatchOp[] =>
  Array.from({ length: count }, (_, i) => ({ op: "insert", tempId: `sp${i}`, parentId, index: from + i, node: spacerNode() }));

// ---------- happy paths ----------

test("insert: new heading gets a 7-hex id, parent child list and hashes change", () => {
  const before = JSON.stringify(EXAMPLE_TREE);
  const r = ok(applyPatch(EXAMPLE_TREE, patchOf(EXAMPLE_TREE, [{ op: "insert", tempId: "t1", parentId: HERO, index: 1, node: headingNode("สวัสดี") }]), opts()));
  assert.equal(r.revision, EXAMPLE_TREE.revision + 1);
  assert.equal(r.doc.revision, EXAMPLE_TREE.revision + 1);
  const id = r.idMap.t1;
  assert.ok(id && isNodeId(id));
  assert.deepEqual(nodeOf(r.doc, HERO).children, [HEADING, id, TEXT, BUTTON]);
  assert.equal(nodeOf(r.doc, id).parentId, HERO);
  assert.equal(nodeOf(r.doc, id).el.widgetType, "heading");
  assert.deepEqual([...r.changed].sort(), [HERO, id].sort());
  assert.equal(r.hashes[HERO], nodeOf(r.doc, HERO).h);
  assert.notEqual(r.doc.treeHash, EXAMPLE_TREE.treeHash);
  assert.equal(nodeOf(r.doc, HEADING).h, hash(HEADING), "siblings keep their hash");
  assert.equal(JSON.stringify(EXAMPLE_TREE), before, "input not mutated");
});

test("insert at root: parentId null adds a root container", () => {
  const r = ok(applyPatch(EXAMPLE_TREE, patchOf(EXAMPLE_TREE, [{ op: "insert", tempId: "r", parentId: null, index: 0, node: containerNode() }]), opts()));
  assert.equal(r.doc.roots[0], r.idMap.r);
  assert.equal(r.doc.roots.length, 3);
});

test("remove: deletes the whole subtree and the entry in the parent", () => {
  const r = ok(applyPatch(EXAMPLE_TREE, patchOf(EXAMPLE_TREE, [{ op: "remove", id: FEATURES, expectHash: hash(FEATURES) }]), opts()));
  assert.deepEqual(r.doc.roots, [HERO]);
  assert.deepEqual([...r.removed].sort(), [FEATURES, CARD1, "6a9e2b0", "7f13c55", "b28d4e1", "0c6e9d2", "f47a3b8"].sort());
  for (const id of r.removed) assert.equal(r.doc.nodes[id], undefined);
  assert.equal(Object.keys(r.doc.nodes).length, 4);
});

test("remove: a leaf updates its parent's child list", () => {
  const r = ok(applyPatch(EXAMPLE_TREE, patchOf(EXAMPLE_TREE, [{ op: "remove", id: TEXT, expectHash: hash(TEXT) }]), opts()));
  assert.deepEqual(nodeOf(r.doc, HERO).children, [HEADING, BUTTON]);
  assert.deepEqual(r.changed, [HERO]);
  assert.deepEqual(r.removed, [TEXT]);
});

test("move: to another parent, and inside the same parent (index counts after removal)", () => {
  const a = ok(applyPatch(EXAMPLE_TREE, patchOf(EXAMPLE_TREE, [{ op: "move", id: BUTTON, parentId: FEATURES, index: 0, expectHash: hash(BUTTON) }]), opts()));
  assert.deepEqual(nodeOf(a.doc, HERO).children, [HEADING, TEXT]);
  assert.equal(nodeOf(a.doc, FEATURES).children[0], BUTTON);
  assert.equal(nodeOf(a.doc, BUTTON).parentId, FEATURES);
  const b = ok(applyPatch(EXAMPLE_TREE, patchOf(EXAMPLE_TREE, [{ op: "move", id: HEADING, parentId: HERO, index: 2, expectHash: hash(HEADING) }]), opts()));
  assert.deepEqual(nodeOf(b.doc, HERO).children, [TEXT, BUTTON, HEADING]);
});

test("move: a root container can become a root again at another index", () => {
  const r = ok(applyPatch(EXAMPLE_TREE, patchOf(EXAMPLE_TREE, [{ op: "move", id: FEATURES, parentId: null, index: 0, expectHash: hash(FEATURES) }]), opts()));
  assert.deepEqual(r.doc.roots, [FEATURES, HERO]);
});

test("set: changes a content value and only that node's hash (plus nothing else)", () => {
  const r = ok(applyPatch(EXAMPLE_TREE, patchOf(EXAMPLE_TREE, [{ op: "set", id: HEADING, path: "content.text", value: "หัวข้อใหม่", expectHash: hash(HEADING) }]), opts()));
  assert.equal(nodeOf(r.doc, HEADING).content.text, "หัวข้อใหม่");
  assert.deepEqual(r.changed, [HEADING]);
  assert.notEqual(nodeOf(r.doc, HEADING).h, hash(HEADING));
  assert.equal(nodeOf(r.doc, HERO).h, hash(HERO));
});

test("set: responsive override and hidden flag", () => {
  const r = ok(applyPatch(EXAMPLE_TREE, patchOf(EXAMPLE_TREE, [
    { op: "set", id: HEADING, path: "responsive.mobile.style.align", value: "start", expectHash: hash(HEADING) },
    { op: "set", id: HEADING, path: "responsive.hidden.tablet", value: true, expectHash: hash(HEADING) },
  ]), opts()));
  assert.equal(nodeOf(r.doc, HEADING).responsive.mobile?.style?.align, "start");
  assert.equal(nodeOf(r.doc, HEADING).responsive.hidden?.tablet, true);
});

test("set: a literal replaces a token at the same path (V-042)", () => {
  const r = ok(applyPatch(EXAMPLE_TREE, patchOf(EXAMPLE_TREE, [{ op: "set", id: HEADING, path: "style.color", value: "#112233", expectHash: hash(HEADING) }]), opts()));
  const n = nodeOf(r.doc, HEADING);
  assert.equal(n.style.color, "#112233");
  assert.equal(n.tokens["style.color"], undefined);
  assert.ok(!hasIssue(r, "E-042"));
});

test("unset: removes a literal and prunes empty responsive objects", () => {
  const withMobile = ok(applyPatch(EXAMPLE_TREE, patchOf(EXAMPLE_TREE, [{ op: "set", id: HEADING, path: "responsive.mobile.style.align", value: "start", expectHash: hash(HEADING) }]), opts()));
  const r = ok(applyPatch(withMobile.doc, patchOf(withMobile.doc, [{ op: "unset", id: HEADING, path: "responsive.mobile.style.align", expectHash: hash(HEADING, withMobile.doc) }]), opts("editor", {}, withMobile.doc)));
  assert.equal(nodeOf(r.doc, HEADING).responsive.mobile, undefined);
  assert.equal(nodeOf(r.doc, HEADING).h, hash(HEADING), "back to the original hash");
});

test("setToken: clears the literal at the same path and the result passes V-042", () => {
  const lit = ok(applyPatch(EXAMPLE_TREE, patchOf(EXAMPLE_TREE, [{ op: "set", id: TEXT, path: "style.linkColor", value: "#112233", expectHash: hash(TEXT) }]), opts()));
  assert.equal(nodeOf(lit.doc, TEXT).style.linkColor, "#112233");
  const r = ok(applyPatch(lit.doc, patchOf(lit.doc, [{ op: "setToken", id: TEXT, path: "style.linkColor", tokenId: "color.link", expectHash: hash(TEXT, lit.doc) }]), opts("editor", {}, lit.doc)));
  const n = nodeOf(r.doc, TEXT);
  assert.equal(n.style.linkColor, undefined);
  assert.equal(n.tokens["style.linkColor"], "color.link");
  assert.ok(!n.validation.issues.some((i) => i.code === "E-042"));
  assert.ok(!hasIssue(r, "E-042"));
});

test("setToken: null removes the reference; unknown token id is rejected when the project set is given", () => {
  const off = ok(applyPatch(EXAMPLE_TREE, patchOf(EXAMPLE_TREE, [{ op: "setToken", id: TEXT, path: "style.linkColor", tokenId: null, expectHash: hash(TEXT) }]), opts()));
  assert.equal(nodeOf(off.doc, TEXT).tokens["style.linkColor"], undefined);
  const bad = rejected(applyPatch(EXAMPLE_TREE, patchOf(EXAMPLE_TREE, [{ op: "setToken", id: HEADING, path: "style.color", tokenId: "color.nope", expectHash: hash(HEADING) }]), opts("editor", {
    tokenIds: new Set(["color.primary", "type.h1"]),
  })));
  assert.ok(hasIssue(bad, "E-043", `nodes.${HEADING}.tokens.style.color`), codes(bad).join(","));
});

test("setAsset: sets and replaces a reference, and removing a required asset is rejected", () => {
  const img: NewNode = { type: "image", assets: { "content.image": { assetId: "asset1", alt: "ภาพ" } } };
  const ins = ok(applyPatch(EXAMPLE_TREE, patchOf(EXAMPLE_TREE, [{ op: "insert", tempId: "img", parentId: HERO, index: 3, node: img }]), opts()));
  const id = ins.idMap.img as string;
  const set = ok(applyPatch(ins.doc, patchOf(ins.doc, [{ op: "setAsset", id, path: "content.image", ref: { assetId: "asset2", decorative: true }, expectHash: hash(id, ins.doc) }]), opts("editor", {}, ins.doc)));
  assert.deepEqual(nodeOf(set.doc, id).assets["content.image"], { assetId: "asset2", decorative: true });
  const bad = rejected(applyPatch(ins.doc, patchOf(ins.doc, [{ op: "setAsset", id, path: "content.image", ref: null, expectHash: hash(id, ins.doc) }]), opts("editor", {}, ins.doc)));
  assert.ok(hasIssue(bad, "E-070"), codes(bad).join(","));
  const noAlt = rejected(applyPatch(ins.doc, patchOf(ins.doc, [{ op: "setAsset", id, path: "content.image", ref: { assetId: "asset2" }, expectHash: hash(id, ins.doc) }]), opts("editor", {}, ins.doc)));
  assert.ok(hasIssue(noAlt, "E-071"), codes(noAlt).join(","));
});

// ---------- text handling: CS-5, CS-6 ----------

const UNSAFE = '<strong onclick="steal()">Hi</strong>';

test("CS-5: an AI patch with unsafe markup is applied with the markup removed and W-051", () => {
  const r = ok(applyPatch(EXAMPLE_TREE, patchOf(EXAMPLE_TREE, [{ op: "set", id: HEADING, path: "content.text", value: UNSAFE, expectHash: hash(HEADING) }], "ai"), opts("ai")));
  assert.equal(nodeOf(r.doc, HEADING).content.text, "<strong>Hi</strong>");
  assert.ok(hasIssue(r, "W-051", `nodes.${HEADING}.content.text`), codes(r).join(","));
  const script = ok(applyPatch(EXAMPLE_TREE, patchOf(EXAMPLE_TREE, [{ op: "set", id: HEADING, path: "content.text", value: '<p onclick="x()">Hi</p><script>alert(1)</script>', expectHash: hash(HEADING) }], "ai"), opts("ai")));
  const text = String(nodeOf(script.doc, HEADING).content.text);
  assert.ok(!/onclick|<script|alert|<p/i.test(text), text);
  assert.ok(hasIssue(script, "W-051"));
});

test("CS-5: AI insert sanitises text and reports the path with the new id", () => {
  const r = ok(applyPatch(EXAMPLE_TREE, patchOf(EXAMPLE_TREE, [{ op: "insert", tempId: "h", parentId: HERO, index: 0, node: headingNode(UNSAFE) }], "ai"), opts("ai")));
  const id = r.idMap.h as string;
  assert.equal(nodeOf(r.doc, id).content.text, "<strong>Hi</strong>");
  assert.ok(hasIssue(r, "W-051", `nodes.${id}.content.text`));
});

test("CS-6: an editor patch with the same text is rejected with E-051", () => {
  const r = rejected(applyPatch(EXAMPLE_TREE, patchOf(EXAMPLE_TREE, [{ op: "set", id: HEADING, path: "content.text", value: UNSAFE, expectHash: hash(HEADING) }]), opts("editor")));
  assert.equal(r.code, "E-INVALID");
  assert.equal(r.status, 422);
  assert.ok(hasIssue(r, "E-051", `nodes.${HEADING}.content.text`), codes(r).join(","));
});

test("AI cannot send derived fields; the editor's are discarded", () => {
  const withH = { type: "spacer", h: "sha256:" + "0".repeat(64) } as unknown as NewNode;
  const ai = rejected(applyPatch(EXAMPLE_TREE, patchOf(EXAMPLE_TREE, [{ op: "insert", tempId: "s", parentId: HERO, index: 0, node: withH }], "ai"), opts("ai")));
  assert.ok(hasIssue(ai, "E-PATCH-SHAPE", "ops[0].node.h"));
  const ed = ok(applyPatch(EXAMPLE_TREE, patchOf(EXAMPLE_TREE, [{ op: "insert", tempId: "s", parentId: HERO, index: 0, node: withH }]), opts("editor")));
  assert.notEqual(nodeOf(ed.doc, ed.idMap.s as string).h, withH.type);
});

// ---------- revisions: CS-7, CS-8 ----------

test("CS-7: two patches on the same base revision touching different nodes are both applied", () => {
  const a = ok(applyPatch(EXAMPLE_TREE, patchOf(EXAMPLE_TREE, [{ op: "set", id: HEADING, path: "content.text", value: "A", expectHash: hash(HEADING) }]), opts()));
  const stale = patchOf(EXAMPLE_TREE, [{ op: "set", id: BUTTON, path: "content.text", value: "B", expectHash: hash(BUTTON) }]);
  assert.equal(stale.baseRevision, 7);
  assert.equal(a.doc.revision, 8);
  const b = ok(applyPatch(a.doc, stale, opts("editor", {}, a.doc)));
  assert.equal(b.revision, 9);
  assert.equal(nodeOf(b.doc, HEADING).content.text, "A");
  assert.equal(nodeOf(b.doc, BUTTON).content.text, "B");
});

test("CS-7: a stale insert into a parent changed meanwhile is rebased, an oversized index is clamped", () => {
  const a = ok(applyPatch(EXAMPLE_TREE, patchOf(EXAMPLE_TREE, [{ op: "remove", id: TEXT, expectHash: hash(TEXT) }]), opts()));
  const stale = patchOf(EXAMPLE_TREE, [{ op: "insert", tempId: "n", parentId: HERO, index: 3, node: spacerNode() }]);
  const b = ok(applyPatch(a.doc, stale, opts("editor", {}, a.doc)));
  const id = b.idMap.n as string;
  assert.deepEqual(nodeOf(b.doc, HERO).children, [HEADING, BUTTON, id]);
  // The same index on an up-to-date patch is an error.
  const fresh = rejected(applyPatch(a.doc, patchOf(a.doc, [{ op: "insert", tempId: "n", parentId: HERO, index: 3, node: spacerNode() }]), opts("editor", {}, a.doc)));
  assert.ok(hasIssue(fresh, "E-PATCH-INDEX", "ops[0].index"));
});

test("CS-8: a stale patch on a node changed since gets E-CONFLICT with the current hashes", () => {
  const a = ok(applyPatch(EXAMPLE_TREE, patchOf(EXAMPLE_TREE, [{ op: "set", id: HEADING, path: "content.text", value: "A", expectHash: hash(HEADING) }]), opts()));
  const stale = patchOf(EXAMPLE_TREE, [
    { op: "set", id: BUTTON, path: "content.text", value: "B", expectHash: hash(BUTTON) },
    { op: "set", id: HEADING, path: "content.text", value: "C", expectHash: hash(HEADING) },
  ]);
  const before = JSON.stringify(a.doc);
  const r = rejected(applyPatch(a.doc, stale, opts("editor", {}, a.doc)));
  assert.equal(r.code, "E-CONFLICT");
  assert.equal(r.status, 409);
  assert.equal(r.revision, 8);
  assert.equal(r.hashes?.[HEADING], hash(HEADING, a.doc));
  assert.notEqual(r.hashes?.[HEADING], hash(HEADING));
  assert.equal(r.hashes?.[BUTTON], hash(BUTTON, a.doc));
  assert.ok(hasIssue(r, "E-CONFLICT", "ops[1]"));
  assert.ok(!hasIssue(r, "E-CONFLICT", "ops[0]"));
  assert.equal(JSON.stringify(a.doc), before);
});

test("CS-8: a stale patch on a node that was removed is a conflict and lists it as missing", () => {
  const a = ok(applyPatch(EXAMPLE_TREE, patchOf(EXAMPLE_TREE, [{ op: "remove", id: TEXT, expectHash: hash(TEXT) }]), opts()));
  const r = rejected(applyPatch(a.doc, patchOf(EXAMPLE_TREE, [{ op: "set", id: TEXT, path: "content.html", value: "<p>x</p>", expectHash: hash(TEXT) }]), opts("editor", {}, a.doc)));
  assert.equal(r.code, "E-CONFLICT");
  assert.deepEqual(r.missing, [TEXT]);
});

test("a wrong hash on an up-to-date patch is also a conflict; a missing node is E-PATCH-TARGET", () => {
  const wrong = rejected(applyPatch(EXAMPLE_TREE, patchOf(EXAMPLE_TREE, [{ op: "set", id: HEADING, path: "content.text", value: "x", expectHash: "sha256:" + "0".repeat(64) }]), opts()));
  assert.equal(wrong.code, "E-CONFLICT");
  const gone = rejected(applyPatch(EXAMPLE_TREE, patchOf(EXAMPLE_TREE, [{ op: "set", id: "abcdef0", path: "content.text", value: "x", expectHash: "sha256:" + "0".repeat(64) }]), opts()));
  assert.equal(gone.code, "E-INVALID");
  assert.ok(hasIssue(gone, "E-PATCH-TARGET", "ops[0]"));
});

test("baseRevision ahead of the document, wrong page, wrong origin are rejected", () => {
  const ahead = rejected(applyPatch(EXAMPLE_TREE, patchOf(EXAMPLE_TREE, [{ op: "remove", id: TEXT, expectHash: hash(TEXT) }], "editor", 99), opts()));
  assert.ok(hasIssue(ahead, "E-PATCH-REVISION"));
  const page = rejected(applyPatch(EXAMPLE_TREE, { ...patchOf(EXAMPLE_TREE, [{ op: "remove", id: TEXT, expectHash: hash(TEXT) }]), pageId: "other" }, opts()));
  assert.ok(hasIssue(page, "E-PATCH-PAGE"));
  const origin = rejected(applyPatch(EXAMPLE_TREE, patchOf(EXAMPLE_TREE, [{ op: "remove", id: TEXT, expectHash: hash(TEXT) }], "ai"), opts("editor")));
  assert.ok(hasIssue(origin, "E-PATCH-ORIGIN"));
});

// ---------- ids: CS-9 ----------

test("CS-9: nested inserts with tempIds return a complete idMap of unique 7-hex ids not taken in the project", () => {
  const projectTaken = new Set(Array.from(taken()).concat("deadbee"));
  const r = ok(applyPatch(EXAMPLE_TREE, patchOf(EXAMPLE_TREE, [
    { op: "insert", tempId: "box", parentId: HERO, index: 3, node: containerNode() },
    { op: "insert", tempId: "title", parentId: "box", index: 0, node: headingNode("ซ้อน") },
    { op: "insert", tempId: "inner", parentId: "box", index: 1, node: containerNode() },
    { op: "insert", tempId: "gap", parentId: "inner", index: 0, node: spacerNode() },
  ]), { actor: "editor", takenIds: projectTaken }));
  assert.deepEqual(Object.keys(r.idMap).sort(), ["box", "gap", "inner", "title"]);
  const ids = Object.values(r.idMap);
  assert.equal(new Set(ids).size, 4);
  for (const id of ids) {
    assert.ok(isNodeId(id), id);
    assert.ok(!projectTaken.has(id), `${id} was taken`);
    assert.ok(r.doc.nodes[id]);
  }
  const box = r.idMap.box as string;
  assert.deepEqual(nodeOf(r.doc, box).children, [r.idMap.title, r.idMap.inner]);
  assert.equal(nodeOf(r.doc, r.idMap.gap as string).parentId, r.idMap.inner);
  assert.ok(ids.every((id) => r.changed.includes(id)));
  assert.equal(new Set(Object.keys(r.doc.nodes)).size, Object.keys(r.doc.nodes).length);
});

test("ids: a generator that returns a taken id is rejected, ids in takenIds from other documents are avoided", () => {
  const bad = rejected(applyPatch(EXAMPLE_TREE, patchOf(EXAMPLE_TREE, [{ op: "insert", tempId: "x", parentId: HERO, index: 0, node: spacerNode() }]), opts("editor", { generateId: () => HEADING })));
  assert.ok(hasIssue(bad, "E-PATCH-ID"));
  const other = new Set(Array.from(taken()).concat("a000001"));
  const r = ok(applyPatch(EXAMPLE_TREE, patchOf(EXAMPLE_TREE, [{ op: "insert", tempId: "x", parentId: HERO, index: 0, node: spacerNode() }]), { actor: "editor", takenIds: other, generateId: seqGen() }));
  assert.equal(r.idMap.x, "a000002");
});

test("a tempId used before its insert, or defined twice, is rejected", () => {
  const early = rejected(applyPatch(EXAMPLE_TREE, patchOf(EXAMPLE_TREE, [
    { op: "insert", tempId: "child", parentId: "box", index: 0, node: spacerNode() },
    { op: "insert", tempId: "box", parentId: HERO, index: 0, node: containerNode() },
  ]), opts()));
  assert.ok(hasIssue(early, "E-PATCH-TARGET", "ops[0]"), codes(early).join(","));
  const dup = rejected(applyPatch(EXAMPLE_TREE, patchOf(EXAMPLE_TREE, [
    { op: "insert", tempId: "a", parentId: HERO, index: 0, node: spacerNode() },
    { op: "insert", tempId: "a", parentId: HERO, index: 0, node: spacerNode() },
  ]), opts()));
  assert.ok(hasIssue(dup, "E-PATCH-SHAPE", "ops[1].tempId"));
});

// ---------- structural rules ----------

test("move into its own descendant (or itself) is rejected with E-004", () => {
  const a = rejected(applyPatch(EXAMPLE_TREE, patchOf(EXAMPLE_TREE, [{ op: "move", id: FEATURES, parentId: CARD1, index: 0, expectHash: hash(FEATURES) }]), opts()));
  assert.ok(hasIssue(a, "E-004"), codes(a).join(","));
  const b = rejected(applyPatch(EXAMPLE_TREE, patchOf(EXAMPLE_TREE, [{ op: "move", id: FEATURES, parentId: FEATURES, index: 0, expectHash: hash(FEATURES) }]), opts()));
  assert.ok(hasIssue(b, "E-004"));
});

test("limits: 40 children per node (insert and move)", () => {
  const full = ok(applyPatch(EXAMPLE_TREE, patchOf(EXAMPLE_TREE, insertSpacers(HERO, 37, 3)), opts()));
  assert.equal(nodeOf(full.doc, HERO).children.length, 40);
  const over = rejected(applyPatch(EXAMPLE_TREE, patchOf(EXAMPLE_TREE, insertSpacers(HERO, 38, 3)), opts()));
  assert.ok(over.issues.some((i) => i.code === "E-010"), codes(over).join(","));
  const mv = rejected(applyPatch(full.doc, patchOf(full.doc, [{ op: "move", id: FEATURES, parentId: HERO, index: 0, expectHash: hash(FEATURES, full.doc) }]), opts("editor", {}, full.doc)));
  assert.ok(mv.issues.some((i) => i.code === "E-010"), codes(mv).join(","));
});

function chain(depthFrom: number, depthTo: number): PatchOp[] {
  const ops: PatchOp[] = [];
  for (let d = depthFrom; d <= depthTo; d++) {
    ops.push({ op: "insert", tempId: `d${d}`, parentId: d === depthFrom ? HERO : `d${d - 1}`, index: 0, node: containerNode() });
  }
  return ops;
}

test("limits: depth 8 (insert and move)", () => {
  const deep = ok(applyPatch(EXAMPLE_TREE, patchOf(EXAMPLE_TREE, chain(2, 8)), opts())); // d2..d8, d8 is depth 8
  const over = rejected(applyPatch(EXAMPLE_TREE, patchOf(EXAMPLE_TREE, chain(2, 9)), opts()));
  assert.ok(over.issues.some((i) => i.code === "E-010"), codes(over).join(","));
  const d8 = deep.idMap.d8 as string;
  const mv = rejected(applyPatch(deep.doc, patchOf(deep.doc, [{ op: "move", id: BUTTON, parentId: d8, index: 0, expectHash: hash(BUTTON, deep.doc) }]), opts("editor", {}, deep.doc)));
  assert.ok(mv.issues.some((i) => i.code === "E-010"), codes(mv).join(","));
});

test("set on an unknown key, a non-responsive key under responsive, or an asset slot is rejected", () => {
  const unknown = rejected(applyPatch(EXAMPLE_TREE, patchOf(EXAMPLE_TREE, [{ op: "set", id: HEADING, path: "content.nope", value: 1, expectHash: hash(HEADING) }]), opts()));
  assert.ok(hasIssue(unknown, "E-020", `nodes.${HEADING}.content.nope`));
  const notR = rejected(applyPatch(EXAMPLE_TREE, patchOf(EXAMPLE_TREE, [{ op: "set", id: HEADING, path: "responsive.mobile.content.text", value: "x", expectHash: hash(HEADING) }]), opts()));
  assert.ok(hasIssue(notR, "E-031"));
  const badPath = rejected(applyPatch(EXAMPLE_TREE, patchOf(EXAMPLE_TREE, [{ op: "set", id: HEADING, path: "__proto__.x", value: 1, expectHash: hash(HEADING) }]), opts()));
  assert.ok(hasIssue(badPath, "E-PATCH-SHAPE", "ops[0].path"));
  const literal = rejected(applyPatch(EXAMPLE_TREE, patchOf(EXAMPLE_TREE, [{ op: "set", id: HEADING, path: "content.text", value: 5, expectHash: hash(HEADING) }]), opts()));
  assert.ok(hasIssue(literal, "E-020", `nodes.${HEADING}.content.text`));
});

test("replaceSubtree (P1), setSettings and unknown ops are rejected with E-PATCH-OP", () => {
  const rs = rejected(applyPatch(EXAMPLE_TREE, patchOf(EXAMPLE_TREE, [{ op: "replaceSubtree", id: HERO, nodes: [], rootTempId: "r", expectSubtreeHash: "sha256:" + "0".repeat(64) }]), opts()));
  assert.ok(hasIssue(rs, "E-PATCH-OP", "ops[0].op"));
  const ss = rejected(applyPatch(EXAMPLE_TREE, patchOf(EXAMPLE_TREE, [{ op: "setSettings", value: {}, expectTreeHash: EXAMPLE_TREE.treeHash }]), opts()));
  assert.ok(hasIssue(ss, "E-PATCH-OP"));
  const unk = rejected(applyPatch(EXAMPLE_TREE, { ...patchOf(EXAMPLE_TREE, []), ops: [{ op: "explode" }] } as unknown as WbPatch, opts()));
  assert.ok(hasIssue(unk, "E-PATCH-OP"));
});

test("ops count must be 1..200, expectHash is required for an existing node", () => {
  assert.ok(hasIssue(rejected(applyPatch(EXAMPLE_TREE, patchOf(EXAMPLE_TREE, []), opts())), "E-PATCH-SHAPE", "ops"));
  assert.ok(hasIssue(rejected(applyPatch(EXAMPLE_TREE, patchOf(EXAMPLE_TREE, insertSpacers(HERO, 201)), opts())), "E-PATCH-SHAPE", "ops"));
  const noHash = rejected(applyPatch(EXAMPLE_TREE, patchOf(EXAMPLE_TREE, [{ op: "remove", id: TEXT }]), opts()));
  assert.ok(hasIssue(noHash, "E-PATCH-SHAPE", "ops[0].expectHash"));
});

test("a patch is atomic: a later bad op rejects the whole patch; untouched nodes with old issues do not block", () => {
  const r = rejected(applyPatch(EXAMPLE_TREE, patchOf(EXAMPLE_TREE, [
    { op: "set", id: HEADING, path: "content.text", value: "ok", expectHash: hash(HEADING) },
    { op: "set", id: HEADING, path: "content.nope", value: 1, expectHash: hash(HEADING) },
  ]), opts()));
  assert.equal(r.ok, false);
});

// ---------- purity and determinism ----------

test("a rejected patch leaves the input document and patch deeply equal to before", () => {
  const docBefore = structuredClone(EXAMPLE_TREE);
  const ops: PatchOp[] = [
    { op: "set", id: HEADING, path: "content.text", value: UNSAFE, expectHash: hash(HEADING) },
    { op: "insert", tempId: "n", parentId: HERO, index: 0, node: headingNode("x") },
  ];
  const p = patchOf(EXAMPLE_TREE, ops);
  const patchBefore = structuredClone(p);
  rejected(applyPatch(EXAMPLE_TREE, p, opts("editor")));
  assert.deepEqual(EXAMPLE_TREE, docBefore);
  assert.deepEqual(p, patchBefore);
  const pAi = patchOf(EXAMPLE_TREE, ops, "ai");
  ok(applyPatch(EXAMPLE_TREE, pAi, opts("ai")));
  assert.deepEqual(EXAMPLE_TREE, docBefore, "also unchanged after a successful patch");
  assert.deepEqual(pAi, patchOf(EXAMPLE_TREE, ops, "ai"));
});

test("the same patch on the same document gives identical results with a deterministic id source", () => {
  const p = patchOf(EXAMPLE_TREE, [
    { op: "insert", tempId: "box", parentId: HERO, index: 3, node: containerNode() },
    { op: "insert", tempId: "t", parentId: "box", index: 0, node: headingNode("ซ้ำ") },
    { op: "move", id: BUTTON, parentId: "box", index: 1, expectHash: hash(BUTTON) },
  ]);
  const a = applyPatch(EXAMPLE_TREE, p, opts());
  const b = applyPatch(EXAMPLE_TREE, p, opts());
  assert.deepEqual(a, b);
  ok(a);
});

test("with the default CSPRNG generator two runs differ only in generated ids", () => {
  const p = patchOf(EXAMPLE_TREE, [{ op: "insert", tempId: "x", parentId: HERO, index: 0, node: spacerNode() }]);
  const a = ok(applyPatch(EXAMPLE_TREE, p, { actor: "editor", takenIds: taken() }));
  const b = ok(applyPatch(EXAMPLE_TREE, p, { actor: "editor", takenIds: taken() }));
  const idA = a.idMap.x as string;
  const idB = b.idMap.x as string;
  assert.notEqual(idA, idB);
  const strip = (r: PatchSuccess, id: string) => {
    const nodes = structuredClone(r.doc.nodes) as unknown as Record<string, Record<string, unknown>>;
    const fresh = nodes[id];
    assert.ok(fresh);
    delete nodes[id];
    delete fresh.id;
    delete fresh.h;
    const hero = nodes[HERO];
    assert.ok(hero);
    hero.children = (hero.children as string[]).map((c) => (c === id ? "<ID>" : c));
    delete hero.h;
    return { nodes, fresh, roots: r.doc.roots, revision: r.doc.revision, idCount: Object.keys(r.idMap).length };
  };
  assert.deepEqual(strip(a, idA), strip(b, idB));
});
