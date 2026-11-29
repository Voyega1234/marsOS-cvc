/** Run: npx tsx src/lib/website-builder/interop/figma/import.test.ts */
import test from "node:test";
import assert from "node:assert/strict";
import { EXAMPLE_DESIGN_SYSTEM as DS } from "../../elementor/fixtures";
import { EXAMPLE_TREE } from "../../tree/fixtures/example-tree";
import { collectDocumentIds } from "../../tree/ids";
import { applyPatch } from "../../tree/patch";
import type { PatchOp, PatchSuccess, WbPatch } from "../../tree/patch-types";
import type { WbDocument, WbNodeInput } from "../../tree/types";
import { validateDocument } from "../../tree/validate-tree";
import type { Bp, DiffItem, FigmaAddedNode, FigmaEditNode, FigmaEdits, FigmaProps, FigmaSnapshot } from "./exchange-types";
import { exportToFigma } from "./export";
import { propsHash } from "./hash";
import { buildFigmaPatch, previewFigmaImport } from "./import";

const HERO = "a1c3e50";
const HEADING = "2b7d4f1";
const TEXT = "5e09a3c";
const BUTTON = "9f2b6d8";
const FEATURES = "c4a8e21";
const CARD1 = "3d0c1a4";
const CARD2 = "7f13c55";
const CARD3 = "0c6e9d2";

const { snapshot } = exportToFigma(EXAMPLE_TREE, DS, { docId: "doc_home", exportId: "exp_0001", baseRevision: EXAMPLE_TREE.revision });
const BPS: Bp[] = ["desktop", "tablet", "mobile"];

function edit(id: string, bp: Bp, changes: Partial<FigmaProps>, extra: Partial<FigmaEditNode> = {}): FigmaEditNode {
  const sn = (snapshot.nodes[id] as FigmaSnapshot["nodes"][string]).bps[bp];
  const props = { ...sn.props, ...changes } as FigmaProps;
  return {
    figmaId: `f:${id}:${bp}`, marsosId: id, bp, hashAtExport: sn.hash, hashNow: propsHash(props),
    parentMarsosId: sn.parentId, index: sn.index, type: (snapshot.nodes[id] as FigmaSnapshot["nodes"][string]).type, props, rejects: [], ...extra,
  };
}
const mkEdits = (nodes: FigmaEditNode[], extra: Partial<FigmaEdits> = {}): FigmaEdits => ({
  format: "marsos.figma-edits", version: 1, docId: "doc_home", exportId: "exp_0001", nodes, added: [], removed: [], ...extra,
});

function applyOk(doc: WbDocument, patch: WbPatch): PatchSuccess {
  const r = applyPatch(doc, patch, { actor: "import", takenIds: collectDocumentIds(doc.nodes) });
  assert.equal(r.ok, true, r.ok ? "" : JSON.stringify(r.issues));
  if (!r.ok) throw new Error("unreachable");
  const v = validateDocument(r.doc);
  assert.equal(v.issues.filter((i) => i.severity === "error").length, 0, JSON.stringify(v.issues));
  return r;
}

const run = (doc: WbDocument, edits: FigmaEdits, ticked: string[] = []) => {
  const preview = previewFigmaImport(doc, snapshot, edits, DS);
  return { preview, patch: buildFigmaPatch(doc, preview, ticked) };
};
const find = (items: DiffItem[], key: string): DiffItem => {
  const i = items.find((x) => x.key === key);
  assert.ok(i, `no item ${key}; have ${items.map((x) => x.key).join(", ")}`);
  return i as DiffItem;
};
const strip = (n: WbNodeInput): unknown => {
  const c = JSON.parse(JSON.stringify(n)) as Record<string, unknown>;
  delete c.h;
  delete c.validation;
  return c;
};
const editorPatch = (doc: WbDocument, ops: PatchOp[]): WbDocument => {
  const r = applyPatch(doc, { pageId: doc.pageId, baseRevision: doc.revision, origin: "editor", ops }, { actor: "editor", takenIds: collectDocumentIds(doc.nodes) });
  assert.equal(r.ok, true, r.ok ? "" : JSON.stringify(r.issues));
  if (!r.ok) throw new Error("unreachable");
  return r.doc;
};
const h = (doc: WbDocument, id: string): string => (doc.nodes[id] as WbNodeInput).h as string;

test("untouched round trip: normalised Figma props, equal hash -> empty patch", () => {
  const nodes: FigmaEditNode[] = [];
  for (const id of Object.keys(snapshot.nodes)) {
    for (const bp of BPS) {
      const sn = (snapshot.nodes[id] as FigmaSnapshot["nodes"][string]).bps[bp];
      const p = { ...sn.props } as Record<string, unknown>;
      for (const k of Object.keys(p)) {
        if (typeof p[k] === "number") p[k] = (p[k] as number) + 0.004; // Figma rounding noise
        if (typeof p[k] === "string" && /^#[0-9a-f]{6}$/.test(p[k] as string)) p[k] = (p[k] as string).toUpperCase();
      }
      const e = edit(id, bp, p as FigmaProps);
      nodes.push({ ...e, hashNow: sn.hash });
    }
  }
  const { preview, patch } = run(EXAMPLE_TREE, mkEdits(nodes));
  assert.equal(preview.items.length, 0, JSON.stringify(preview.items));
  assert.equal(preview.untouched.length, Object.keys(snapshot.nodes).length);
  assert.deepEqual(patch.ops, []);
  assert.equal(patch.origin, "import");
});

test("different hash but identical values (normalisation) -> still empty patch", () => {
  const e = edit(HERO, "desktop", { gap: 24.003, background: "#FFFFFF" });
  const { preview, patch } = run(EXAMPLE_TREE, mkEdits([{ ...e, hashNow: "deadbeef" }]));
  assert.equal(preview.items.length, 0);
  assert.deepEqual(patch.ops, []);
});

test("gap change and heading text change are ACCEPT and change exactly those fields", () => {
  const { preview, patch } = run(EXAMPLE_TREE, mkEdits([
    edit(HERO, "desktop", { gap: 32 }),
    edit(HEADING, "desktop", { text: "ข้อความใหม่จาก Figma" }),
  ]));
  assert.deepEqual(preview.items.map((i) => [i.key, i.class, i.reason]), [
    [`${HERO}|desktop|gap`, "accept", "ONLY_FIGMA_CHANGED"],
    [`${HEADING}|desktop|text`, "accept", "ONLY_FIGMA_CHANGED"],
  ]);
  assert.equal(patch.ops.length, 2);
  const r = applyOk(EXAMPLE_TREE, patch);
  assert.deepEqual(r.changed.sort(), [HERO, HEADING].sort());
  const hero = r.doc.nodes[HERO] as WbNodeInput;
  assert.deepEqual(hero.style.gap, { row: 32, column: 24 }); // column container: row gap is the main axis
  const expectedHero = JSON.parse(JSON.stringify(EXAMPLE_TREE.nodes[HERO])) as WbNodeInput;
  expectedHero.style.gap = { row: 32, column: 24 };
  assert.deepEqual(strip(hero), strip(expectedHero));
  const expectedHeading = JSON.parse(JSON.stringify(EXAMPLE_TREE.nodes[HEADING])) as WbNodeInput;
  expectedHeading.content.text = "ข้อความใหม่จาก Figma";
  assert.deepEqual(strip(r.doc.nodes[HEADING] as WbNodeInput), strip(expectedHeading));
  for (const id of Object.keys(EXAMPLE_TREE.nodes)) {
    if (id !== HERO && id !== HEADING) assert.equal(h(r.doc, id), h(EXAMPLE_TREE, id), id);
  }
  assert.deepEqual(r.doc.roots, EXAMPLE_TREE.roots);
});

test("same text edited on both sides differently is CONFLICT and keeps the MarsOS text by default", () => {
  const cur = editorPatch(EXAMPLE_TREE, [{ op: "set", id: HEADING, path: "content.text", value: "ข้อความจาก MarsOS", expectHash: h(EXAMPLE_TREE, HEADING) }]);
  const edits = mkEdits([edit(HEADING, "desktop", { text: "ข้อความจาก Figma" })]);
  const { preview, patch } = run(cur, edits);
  const it = find(preview.items, `${HEADING}|desktop|text`);
  assert.equal(it.class, "conflict");
  assert.equal(it.reason, "BOTH_CHANGED");
  assert.equal(it.current, "ข้อความจาก MarsOS");
  assert.equal(it.figma, "ข้อความจาก Figma");
  assert.deepEqual(patch.ops, []); // default keeps the MarsOS text
  const take = buildFigmaPatch(cur, preview, [it.key]);
  const r = applyOk(cur, take);
  assert.equal((r.doc.nodes[HEADING] as WbNodeInput).content.text, "ข้อความจาก Figma");
  // same edit on both sides is a no-op
  const same = run(cur, mkEdits([edit(HEADING, "desktop", { text: "ข้อความจาก MarsOS" })]));
  assert.equal(same.preview.items.length, 0);
});

test("rotation and absolute position are listed as rejects and change nothing", () => {
  const e = edit(HERO, "desktop", {}, { hashNow: "00000001", rejects: [{ code: "ROTATION", value: 12 }, { code: "ABSOLUTE_POSITION", value: true }] });
  const { preview, patch } = run(EXAMPLE_TREE, mkEdits([e]));
  assert.deepEqual(preview.items.map((i) => [i.class, i.reason, i.kind]), [["reject", "ROTATION", "figma-reject"], ["reject", "ABSOLUTE_POSITION", "figma-reject"]]);
  assert.equal(preview.counts.reject, 2);
  assert.deepEqual(patch.ops, []);
  // rejects are never applied even when "ticked"
  assert.deepEqual(buildFigmaPatch(EXAMPLE_TREE, preview, preview.items.map((i) => i.key)).ops, []);
  // opacity has no tree field
  const o = run(EXAMPLE_TREE, mkEdits([edit(HERO, "desktop", { opacity: 0.5 })]));
  assert.deepEqual(o.preview.items.map((i) => [i.prop, i.class, i.reason]), [["opacity", "reject", "NO_TREE_FIELD"]]);
  assert.deepEqual(o.patch.ops, []);
});

test("removed node is FLAG and not applied unless ticked", () => {
  const edits = mkEdits([], { removed: [BUTTON] });
  const { preview, patch } = run(EXAMPLE_TREE, edits);
  const it = find(preview.items, `${BUTTON}|remove`);
  assert.equal(it.class, "flag");
  assert.deepEqual(patch.ops, []);
  const r = applyOk(EXAMPLE_TREE, buildFigmaPatch(EXAMPLE_TREE, preview, [it.key]));
  assert.equal(r.doc.nodes[BUTTON], undefined);
  assert.deepEqual((r.doc.nodes[HERO] as WbNodeInput).children, ["2b7d4f1", "5e09a3c"]);
  assert.deepEqual(r.removed, [BUTTON]);
  // removed in Figma but edited in MarsOS meanwhile: conflict, node kept by default
  const cur = editorPatch(EXAMPLE_TREE, [{ op: "set", id: BUTTON, path: "content.text", value: "โทรหาเรา", expectHash: h(EXAMPLE_TREE, BUTTON) }]);
  const c = run(cur, edits);
  assert.equal(find(c.preview.items, `${BUTTON}|remove`).class, "conflict");
  assert.deepEqual(c.patch.ops, []);
  // removed in Figma and already gone in MarsOS: orphan
  const gone = editorPatch(EXAMPLE_TREE, [{ op: "remove", id: BUTTON, expectHash: h(EXAMPLE_TREE, BUTTON) }]);
  const o = run(gone, edits);
  assert.equal(find(o.preview.items, `${BUTTON}|remove`).reason, "ALREADY_REMOVED");
});

test("an edit in the mobile frame lands in the mobile override and leaves desktop unchanged", () => {
  const { preview, patch } = run(EXAMPLE_TREE, mkEdits([edit(HERO, "mobile", { paddingTop: 48, gap: 12 })]));
  assert.deepEqual(preview.items.map((i) => [i.bp, i.prop, i.class]), [["mobile", "gap", "accept"], ["mobile", "paddingTop", "accept"]]);
  const paths = patch.ops.map((o) => ("path" in o ? o.path : ""));
  assert.deepEqual(paths.sort(), ["responsive.mobile.style.gap", "responsive.mobile.style.padding"]);
  const r = applyOk(EXAMPLE_TREE, patch);
  const hero = r.doc.nodes[HERO] as WbNodeInput;
  const orig = EXAMPLE_TREE.nodes[HERO] as WbNodeInput;
  assert.deepEqual(hero.style, orig.style); // desktop untouched
  assert.deepEqual(hero.responsive.mobile?.style?.padding, { top: 48, right: 16, bottom: 64, left: 16 });
  assert.deepEqual(hero.responsive.mobile?.style?.gap, { row: 12, column: 24 });
  // text is not responsive: an edit in the mobile frame is rejected, not written to desktop
  const t = run(EXAMPLE_TREE, mkEdits([edit(HEADING, "mobile", { text: "x" })]));
  assert.deepEqual(t.preview.items.map((i) => [i.class, i.reason]), [["reject", "NOT_RESPONSIVE"]]);
  assert.deepEqual(t.patch.ops, []);
});

test("typography edits: mobile font size goes to the mobile override, desktop detaches the token with a note", () => {
  const m = run(EXAMPLE_TREE, mkEdits([edit(HEADING, "mobile", { fontSize: 30 })]));
  const rm = applyOk(EXAMPLE_TREE, m.patch);
  const hm = rm.doc.nodes[HEADING] as WbNodeInput;
  assert.deepEqual(hm.responsive.mobile?.style?.typography, { fontSize: { value: 30, unit: "px" } });
  assert.equal(hm.tokens["style.typography"], "type.h1"); // desktop token kept
  const d = run(EXAMPLE_TREE, mkEdits([edit(HEADING, "desktop", { fontSize: 60 })]));
  const it = find(d.preview.items, `${HEADING}|desktop|fontSize`);
  assert.equal(it.class, "accept");
  assert.equal(it.note, "TOKEN_DETACH");
  const rd = applyOk(EXAMPLE_TREE, d.patch);
  const hd = rd.doc.nodes[HEADING] as WbNodeInput;
  assert.equal(hd.tokens["style.typography"], undefined);
  assert.deepEqual(hd.style.typography, { fontFamily: "Kanit", fontWeight: 700, fontSize: { value: 60, unit: "px" }, lineHeight: { value: 1.15, unit: "em" } });
  assert.deepEqual(hd.responsive.tablet?.style?.typography, { fontSize: { value: 44, unit: "px" } }); // token's tablet size survives
  // font family is FLAG
  const f = run(EXAMPLE_TREE, mkEdits([edit(HEADING, "desktop", { fontFamily: "Prompt" })]));
  assert.equal(find(f.preview.items, `${HEADING}|desktop|fontFamily`).class, "flag");
  assert.deepEqual(f.patch.ops, []);
  applyOk(EXAMPLE_TREE, buildFigmaPatch(EXAMPLE_TREE, f.preview, [`${HEADING}|desktop|fontFamily`]));
});

test("a colour changed to another token's value maps to that token; an unknown colour is FLAG", () => {
  const a = run(EXAMPLE_TREE, mkEdits([edit(HEADING, "desktop", { color: "#E4572E" })]));
  const it = find(a.preview.items, `${HEADING}|desktop|color`);
  assert.equal(it.class, "accept");
  assert.deepEqual(a.patch.ops.map((o) => [o.op, "path" in o ? o.path : "", "tokenId" in o ? o.tokenId : ""]), [["setToken", "style.color", "color.accent"]]);
  const r = applyOk(EXAMPLE_TREE, a.patch);
  assert.equal((r.doc.nodes[HEADING] as WbNodeInput).tokens["style.color"], "color.accent");
  assert.equal((r.doc.nodes[HEADING] as WbNodeInput).style.color, undefined);

  const b = run(EXAMPLE_TREE, mkEdits([edit(HEADING, "desktop", { color: "#123456" })]));
  const flag = find(b.preview.items, `${HEADING}|desktop|color`);
  assert.equal(flag.class, "flag");
  assert.equal(flag.reason, "COLOR_NOT_TOKEN");
  assert.deepEqual(b.patch.ops, []);
  const r2 = applyOk(EXAMPLE_TREE, buildFigmaPatch(EXAMPLE_TREE, b.preview, [flag.key]));
  const n = r2.doc.nodes[HEADING] as WbNodeInput;
  assert.equal(n.style.color, "#123456".toUpperCase());
  assert.equal(n.tokens["style.color"], undefined);
});

test("reorder and move: LIS keeps the minimum of moves; cycle and non-container parents are rejected", () => {
  const sn = (id: string) => (snapshot.nodes[id] as FigmaSnapshot["nodes"][string]).bps.desktop;
  // Figma moved CARD3 to the front of the feature row
  const e = (id: string, index: number) => edit(id, "desktop", {}, { index, hashNow: sn(id).hash });
  const { preview, patch } = run(EXAMPLE_TREE, mkEdits([e(CARD3, 0), e(CARD1, 1), e(CARD2, 2)]));
  assert.deepEqual(preview.items.map((i) => [i.key, i.class]), [[`${CARD3}|move`, "accept"]]);
  assert.equal(patch.ops.length, 1);
  const r = applyOk(EXAMPLE_TREE, patch);
  assert.deepEqual((r.doc.nodes[FEATURES] as WbNodeInput).children, [CARD3, CARD1, CARD2]);
  // move the button into the first card (a container): accepted; into the heading (not a container): rejected
  const into = (parent: string) => run(EXAMPLE_TREE, mkEdits([edit(BUTTON, "desktop", {}, { parentMarsosId: parent, index: 0, hashNow: sn(BUTTON).hash })]));
  const ok = into(CARD1);
  assert.equal(ok.preview.items[0]?.class, "accept");
  const ro = applyOk(EXAMPLE_TREE, ok.patch);
  assert.equal((ro.doc.nodes[BUTTON] as WbNodeInput).parentId, CARD1);
  assert.deepEqual((ro.doc.nodes[CARD1] as WbNodeInput).children.slice(0, 1), [BUTTON]);
  assert.equal(into(HEADING).preview.items[0]?.reason, "INVALID_PARENT");
  assert.equal(run(EXAMPLE_TREE, mkEdits([edit(FEATURES, "desktop", {}, { parentMarsosId: CARD1, index: 0, hashNow: sn(FEATURES).hash })])).preview.items[0]?.reason, "INVALID_PARENT");
  // moved in MarsOS to another parent meanwhile: conflict, MarsOS wins
  const cur = editorPatch(EXAMPLE_TREE, [{ op: "move", id: BUTTON, parentId: CARD2, index: 0, expectHash: h(EXAMPLE_TREE, BUTTON) }]);
  const c = run(cur, mkEdits([edit(BUTTON, "desktop", {}, { parentMarsosId: CARD1, index: 0, hashNow: sn(BUTTON).hash })]));
  assert.equal(c.preview.items[0]?.class, "conflict");
  assert.deepEqual(c.patch.ops, []);
});

test("edit of a node deleted in MarsOS meanwhile is an orphan and is skipped", () => {
  const cur = editorPatch(EXAMPLE_TREE, [{ op: "remove", id: BUTTON, expectHash: h(EXAMPLE_TREE, BUTTON) }]);
  const { preview, patch } = run(cur, mkEdits([edit(BUTTON, "desktop", { text: "x" })]));
  assert.deepEqual(preview.items.map((i) => [i.kind, i.class, i.reason]), [["orphan", "reject", "ORPHAN_EDIT"]]);
  assert.deepEqual(patch.ops, []);
  // wrong export id
  const bad = previewFigmaImport(EXAMPLE_TREE, snapshot, { ...mkEdits([]), exportId: "other" }, DS);
  assert.equal(bad.items[0]?.reason, "EXPORT_MISMATCH");
});

test("rich text is never flattened; simple text widget keeps its paragraph markup", () => {
  const t = run(EXAMPLE_TREE, mkEdits([edit(TEXT, "desktop", { text: "บรรทัดหนึ่ง\nบรรทัดสอง" })]));
  const r = applyOk(EXAMPLE_TREE, t.patch);
  assert.equal((r.doc.nodes[TEXT] as WbNodeInput).content.html, "<p>บรรทัดหนึ่ง</p><p>บรรทัดสอง</p>");
  const rich = editorPatch(EXAMPLE_TREE, [{ op: "set", id: TEXT, path: "content.html", value: "<p>a <strong>b</strong></p>", expectHash: h(EXAMPLE_TREE, TEXT) }]);
  const e = mkEdits([edit(TEXT, "desktop", { text: "a c" })]);
  const x = run(rich, e);
  // B is the old text, C (plain "a b") differs from B -> conflict is possible; the write itself must be refused
  assert.ok(x.preview.items.every((i) => i.class === "reject" && i.reason === "RICH_TEXT_LOSSY"), JSON.stringify(x.preview.items));
  assert.deepEqual(x.patch.ops, []);
});

test("added nodes are FLAG and only inserted when ticked; the patch passes the validator", () => {
  const added: FigmaAddedNode = {
    figmaId: "12:99", parentMarsosId: HERO, index: 3, kind: "text",
    props: { text: "ย่อหน้าใหม่", textAlign: "center", fontSize: 18 },
  };
  const img: FigmaAddedNode = { figmaId: "12:100", parentMarsosId: HERO, index: 4, kind: "image", props: {} };
  const { preview, patch } = run(EXAMPLE_TREE, mkEdits([], { added: [added, img] }));
  assert.equal(find(preview.items, "add|12:99").class, "flag");
  assert.equal(find(preview.items, "add|12:100").class, "reject");
  assert.deepEqual(patch.ops, []);
  const r = applyOk(EXAMPLE_TREE, buildFigmaPatch(EXAMPLE_TREE, preview, ["add|12:99", "add|12:100"]));
  const kids = (r.doc.nodes[HERO] as WbNodeInput).children;
  assert.equal(kids.length, 4);
  const fresh = r.doc.nodes[kids[3] as string] as WbNodeInput;
  assert.equal(fresh.type, "text");
  assert.equal(fresh.content.html, "<p>ย่อหน้าใหม่</p>");
});

test("patched tree: every node id is still a 7-hex id and the document stays valid after a mixed import", () => {
  const { preview, patch } = run(EXAMPLE_TREE, mkEdits([
    edit(HERO, "desktop", { gap: 40, paddingTop: 80, background: "#F6F4EF", justify: "center" }),
    edit(BUTTON, "desktop", { radius: 12, text: "คุยกับเรา", background: "#E4572E" }),
    edit(CARD1, "tablet", { paddingLeft: 20, wrap: true }),
  ]));
  assert.ok(preview.items.every((i) => i.class === "accept"), JSON.stringify(preview.items.filter((i) => i.class !== "accept")));
  const r = applyOk(EXAMPLE_TREE, patch);
  assert.ok(Object.keys(r.doc.nodes).every((id) => /^[0-9a-f]{7}$/.test(id)));
  assert.equal((r.doc.nodes[HERO] as WbNodeInput).tokens["style.background"], "color.surface");
  assert.deepEqual((r.doc.nodes[BUTTON] as WbNodeInput).style.radius, { top: 12, right: 12, bottom: 12, left: 12 });
  assert.equal(r.revision, EXAMPLE_TREE.revision + 1);
});
