/** Run: npx tsx src/components/website-builder/editor/editor-logic.test.ts */
import test from "node:test";
import assert from "node:assert/strict";
import { EXAMPLE_TREE } from "@/lib/website-builder/tree/fixtures/example-tree";
import type { PatchOp } from "@/lib/website-builder/tree/patch-types";
import {
  applyEntry, coalesceKey, duplicateOps, escapeHtml, moveSiblingOps, foldEntries, idTranslation, issueText, layerLabel, plainTextToHtml,
  renameDocIds, restampOps, translateOps, type QueueEntry,
} from "./editor-logic";

const HERO = "a1c3e50";
const HEADING = "2b7d4f1";
const TEXT = "5e09a3c";
const BUTTON = "9f2b6d8";

const heading = (text: string) => ({
  type: "heading",
  content: { text, tag: "h2" },
  tokens: { "style.color": "color.primary", "style.typography": "type.h1" },
});

test("restampOps: expectHash comes from the document for existing nodes, tempIds get none", () => {
  const ops: PatchOp[] = [
    { op: "insert", tempId: "t1", parentId: HERO, index: 0, node: heading("A") },
    { op: "set", id: "t1", path: "content.text", value: "B", expectHash: "stale" },
    { op: "set", id: HEADING, path: "content.text", value: "C", expectHash: "stale" },
    { op: "remove", id: BUTTON },
  ];
  const out = restampOps(ops, EXAMPLE_TREE);
  assert.equal((out[1] as { expectHash?: string }).expectHash, undefined);
  assert.equal((out[2] as { expectHash?: string }).expectHash, EXAMPLE_TREE.nodes[HEADING]?.h);
  assert.equal((out[3] as { expectHash?: string }).expectHash, EXAMPLE_TREE.nodes[BUTTON]?.h);
  // the input is not mutated
  assert.equal((ops[2] as { expectHash?: string }).expectHash, "stale");
});

test("restampOps: a node that does not exist keeps its op as is (the engine rejects it)", () => {
  const out = restampOps([{ op: "remove", id: "0000000", expectHash: "x" }], EXAMPLE_TREE);
  assert.equal((out[0] as { expectHash?: string }).expectHash, "x");
});

test("translateOps: id and parentId go through the map, the rest is kept", () => {
  const ops: PatchOp[] = [
    { op: "insert", tempId: "t", parentId: "aaaaaaa", index: 1, node: heading("x") },
    { op: "set", id: "aaaaaaa", path: "content.text", value: "y" },
    { op: "move", id: "bbbbbbb", parentId: "aaaaaaa", index: 0 },
    { op: "remove", id: HERO },
  ];
  const out = translateOps(ops, { aaaaaaa: "1111111" });
  assert.equal((out[0] as { parentId: string }).parentId, "1111111");
  assert.equal((out[1] as { id: string }).id, "1111111");
  assert.equal((out[2] as { id: string }).id, "bbbbbbb");
  assert.equal((out[2] as { parentId: string }).parentId, "1111111");
  assert.equal((out[3] as { id: string }).id, HERO);
  assert.equal((out[0] as { tempId: string }).tempId, "t");
});

test("plainTextToHtml escapes markup and turns lines into paragraphs", () => {
  assert.equal(plainTextToHtml("a & b"), "<p>a &amp; b</p>");
  assert.equal(plainTextToHtml('<b>"x"</b>'), "<p>&lt;b&gt;&quot;x&quot;&lt;/b&gt;</p>");
  assert.equal(plainTextToHtml("หนึ่ง\nสอง\r\nสาม"), "<p>หนึ่ง</p><p>สอง</p><p>สาม</p>");
  assert.equal(plainTextToHtml("a\n\n  \nb"), "<p>a</p><p>b</p>");
  assert.equal(plainTextToHtml(""), "<p></p>");
  assert.equal(escapeHtml("<&>\""), "&lt;&amp;&gt;&quot;");
});

test("layerLabel: own text, then alt, then the Thai type name", () => {
  const n = (type: string, content: Record<string, unknown> = {}, assets: Record<string, { assetId: string; alt?: string }> = {}) =>
    ({ type, content, assets });
  assert.equal(layerLabel(n("heading", { text: "เว็บไซต์ <b>ดี</b>" })), "เว็บไซต์ ดี");
  assert.equal(layerLabel(n("button", { text: "ติดต่อเรา" })), "ติดต่อเรา");
  assert.equal(layerLabel(n("text", { html: "<p>one two three four five six seven eight</p>" })), "one two three four five six");
  assert.equal(layerLabel(n("text", { html: "<p>Tom &amp; Jerry</p>" })), "Tom & Jerry");
  assert.equal(layerLabel(n("image", {}, { "content.image": { assetId: "a", alt: "ภาพทีมงาน" } })), "ภาพทีมงาน");
  assert.equal(layerLabel(n("image")), "รูปภาพ");
  assert.equal(layerLabel(n("container")), "กล่อง");
  assert.equal(layerLabel(n("heading", { text: "  " })), "หัวข้อ");
  assert.equal(layerLabel(n("icon-box")), "กล่องไอคอน");
  assert.equal(layerLabel(n("spacer")), "ช่องว่าง");
  assert.equal(layerLabel(n("text", { html: "<p></p>" })), "ข้อความ");
  assert.ok(layerLabel(n("heading", { text: "x".repeat(60) })).endsWith("…"));
});

test("applyEntry applies against the document, stale hashes do not matter", () => {
  const entry: QueueEntry = { ops: [{ op: "set", id: HEADING, path: "content.text", value: "ใหม่", expectHash: "stale" }], ids: {} };
  const r = applyEntry(EXAMPLE_TREE, entry);
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.equal(r.doc.nodes[HEADING]?.content.text, "ใหม่");
  assert.equal(r.doc.revision, EXAMPLE_TREE.revision + 1);
  assert.equal(r.patch.baseRevision, EXAMPLE_TREE.revision);
  assert.equal(r.patch.origin, "editor");
  assert.equal((r.patch.ops[0] as { expectHash?: string }).expectHash, EXAMPLE_TREE.nodes[HEADING]?.h);
});

test("applyEntry: a rejected entry reports its first issue and changes nothing", () => {
  const r = applyEntry(EXAMPLE_TREE, { ops: [{ op: "remove", id: "0000000" }], ids: {} });
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.ok(r.issue);
  assert.ok(issueText(r.issue).length > 0);
});

test("foldEntries: an insert keeps its client id on every re-fold, a later entry can point at it", () => {
  const insert: QueueEntry = { ops: [{ op: "insert", tempId: "n1", parentId: HERO, index: 0, node: heading("ใหม่") }], ids: {} };
  const first = applyEntry(EXAMPLE_TREE, insert);
  assert.equal(first.ok, true);
  if (!first.ok) return;
  const clientId = first.idMap.n1 as string;
  const e1: QueueEntry = { ...insert, ids: first.idMap };
  const e2: QueueEntry = { ops: [{ op: "set", id: clientId, path: "content.text", value: "แก้" }], ids: {} };
  const a = foldEntries(EXAMPLE_TREE, [e1, e2]);
  assert.equal(a.dropped, 0);
  assert.equal(a.doc.nodes[clientId]?.content.text, "แก้");
  // a server document that changed in the meantime: same ids come out
  const other = applyEntry(EXAMPLE_TREE, { ops: [{ op: "set", id: BUTTON, path: "content.text", value: "ส่ง" }], ids: {} });
  assert.equal(other.ok, true);
  if (!other.ok) return;
  const b = foldEntries(other.doc, [e1, e2]);
  assert.equal(b.dropped, 0);
  assert.equal(b.doc.nodes[clientId]?.content.text, "แก้");
  assert.equal(b.doc.nodes[BUTTON]?.content.text, "ส่ง");
  assert.equal(b.entries[0]?.ids.n1, clientId);
});

test("id translation: the server's idMap rewrites the queued ops that point at the client id", () => {
  const insert: QueueEntry = { ops: [{ op: "insert", tempId: "n1", parentId: HERO, index: 0, node: heading("ใหม่") }], ids: {} };
  const first = applyEntry(EXAMPLE_TREE, insert);
  assert.equal(first.ok, true);
  if (!first.ok) return;
  const clientId = first.idMap.n1 as string;
  const sent: QueueEntry = { ...insert, ids: first.idMap };
  const later: QueueEntry = { ops: [{ op: "set", id: clientId, path: "content.text", value: "แก้" }], ids: {} };
  // the "server" generates its own id (a different one)
  const serverApplied = applyEntry(EXAMPLE_TREE, { ...insert, ids: {} });
  assert.equal(serverApplied.ok, true);
  if (!serverApplied.ok) return;
  const serverIdMap = { n1: serverApplied.idMap.n1 === clientId ? "ffffff0" : (serverApplied.idMap.n1 as string) };
  const map = idTranslation(sent, serverIdMap);
  assert.equal(map[clientId], serverIdMap.n1);
  const translated = translateOps(later.ops, map);
  assert.equal((translated[0] as { id: string }).id, serverIdMap.n1);
  const refolded = foldEntries(serverApplied.doc, [{ ...later, ops: translated }]);
  assert.equal(refolded.dropped, 0);
});

test("foldEntries drops an entry that no longer applies and keeps the others", () => {
  const gone: QueueEntry = { ops: [{ op: "set", id: "0000000", path: "content.text", value: "x" }], ids: {} };
  const good: QueueEntry = { ops: [{ op: "set", id: TEXT, path: "style.align", value: "center" }], ids: {} };
  const r = foldEntries(EXAMPLE_TREE, [gone, good]);
  assert.equal(r.dropped, 1);
  assert.equal(r.entries.length, 1);
  assert.equal(r.doc.nodes[TEXT]?.style.align, "center");
});

test("renameDocIds renames keys, parent, children and roots", () => {
  const out = renameDocIds(EXAMPLE_TREE, { [HEADING]: "eeeeeee" });
  assert.equal(out.nodes[HEADING], undefined);
  assert.equal(out.nodes.eeeeeee?.id, "eeeeeee");
  assert.ok(out.nodes[HERO]?.children.indexOf("eeeeeee") !== -1);
  assert.equal(out.nodes[HERO]?.children.indexOf(HEADING), -1);
  assert.equal(renameDocIds(EXAMPLE_TREE, {}), EXAMPLE_TREE);
});

test("coalesceKey is set only for plain field edits", () => {
  assert.equal(coalesceKey([{ op: "set", id: HEADING, path: "content.text", value: "a" }]), `set:${HEADING}:content.text`);
  assert.equal(coalesceKey([{ op: "remove", id: HEADING }]), null);
  assert.equal(coalesceKey([]), null);
});

test("duplicateOps: copies the subtree right after the original, children in order, new ids", () => {
  const ops = duplicateOps(EXAMPLE_TREE, "c4a8e21");
  const first = ops[0] as { op: string; parentId: string | null; index: number };
  assert.equal(first.op, "insert");
  assert.equal(first.parentId, null);
  assert.equal(first.index, 2);
  assert.equal(ops.length, 7);
  const r = applyEntry(EXAMPLE_TREE, { ops, ids: {} });
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.doc.roots.length, 3);
  assert.equal(r.doc.roots[1], "c4a8e21");
  const copyId = r.doc.roots[2] as string;
  assert.notEqual(copyId, "c4a8e21");
  const orig = r.doc.nodes["c4a8e21"];
  const copy = r.doc.nodes[copyId];
  assert.equal(copy?.children.length, orig?.children.length);
  const types = (ids: string[] | undefined) => (ids ?? []).map((c) => r.doc.nodes[c]?.children.map((g) => r.doc.nodes[g]?.type).join(","));
  assert.deepEqual(types(copy?.children), types(orig?.children));
  assert.deepEqual(copy?.children.filter((c) => orig?.children.includes(c)), []);
});

test("duplicateOps: a widget lands right after itself in its parent; unknown id gives no ops", () => {
  const ops = duplicateOps(EXAMPLE_TREE, TEXT);
  assert.equal((ops[0] as { index: number }).index, 2);
  assert.equal((ops[0] as { parentId: string | null }).parentId, HERO);
  assert.deepEqual(duplicateOps(EXAMPLE_TREE, "0000000"), []);
});

test("moveSiblingOps: one place up or down, nothing at the ends", () => {
  assert.deepEqual(moveSiblingOps(EXAMPLE_TREE, HEADING, -1), []);
  const down = moveSiblingOps(EXAMPLE_TREE, HEADING, 1);
  assert.equal((down[0] as { index: number }).index, 1);
  assert.deepEqual(moveSiblingOps(EXAMPLE_TREE, BUTTON, 1), []);
});
