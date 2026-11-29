/** Run: npx tsx src/components/website-builder/editor/inspector-logic.test.ts */
import test from "node:test";
import assert from "node:assert/strict";
import { EXAMPLE_TREE } from "@/lib/website-builder/tree/fixtures/example-tree";
import { CATALOGUE } from "@/lib/website-builder/tree/catalogue";
import { collectDocumentIds } from "@/lib/website-builder/tree/ids";
import { applyPatch } from "@/lib/website-builder/tree/patch";
import type { PatchOp } from "@/lib/website-builder/tree/patch-types";
import type { WbDocument } from "@/lib/website-builder/tree/types";
import type { EditorRenderContext } from "./editor-types";
import {
  blockOps, decodeText, defaultValueFor, encodeText, hiddenOps, insertOps, insertPosition, isHidden, readField, resetFieldOps,
  specOf, tokenToLiteral, tokensFor, writeFieldOps, writeTokenOps, type BlockKind,
} from "./inspector-logic";

const HERO = "a1c3e50";
const HEADING = "2b7d4f1";
const TEXT = "5e09a3c";
const BUTTON = "9f2b6d8";
const FEATURES = "c4a8e21";
const ICONBOX = "6a9e2b0";

const TOKEN_IDS = [
  "color.primary", "color.text", "color.accent", "color.accentText", "color.background", "color.surface", "color.border", "color.link",
  "type.h1", "type.h2", "type.h3", "type.body", "type.lead", "type.button",
  "space.section", "space.block", "space.gap", "space.radius",
];

const ctx: EditorRenderContext = {
  ds: {
    colors: { "color.primary": "#1B2B3A", "color.text": "#333333", "color.accent": "#E4572E" },
    typography: { "type.h1": { fontFamily: "Kanit", fontWeight: 700, fontSize: { value: 40, unit: "px" }, lineHeight: { value: 1.2, unit: "em" } } },
    spacing: { "space.gap": { value: 24 }, "space.radius": { value: 8, unit: "px" } },
  },
  tokenIds: TOKEN_IDS,
  assets: [{ id: "asset1", name: "hero-photo.jpg", mimeType: "image/jpeg", width: 800, height: 600, alt: null, url: "/api/website-builder/assets/asset1" }],
  pages: [{ id: "cm4contact01", title: "ติดต่อเรา", slug: "contact", isHome: false }],
  locked: false,
};

const EMPTY: WbDocument = { ...EXAMPLE_TREE, roots: [], nodes: {} };

function apply(doc: WbDocument, ops: PatchOp[], tokenIds: readonly string[] = TOKEN_IDS) {
  const r = applyPatch(
    doc,
    { pageId: doc.pageId, baseRevision: doc.revision, origin: "editor", ops },
    { actor: "editor", takenIds: collectDocumentIds(doc.nodes), tokenIds: new Set(tokenIds) },
  );
  assert.equal(r.ok, true, r.ok ? "" : JSON.stringify(r.issues));
  if (!r.ok) throw new Error("unreachable");
  return r;
}

const node = (doc: WbDocument, id: string) => {
  const n = doc.nodes[id];
  assert.ok(n, `no node ${id}`);
  return n;
};

test("newNodeFor + insertPosition: every catalogue type is accepted on the fixture and on an empty page", () => {
  const selections: Array<string | null> = [null, HERO, HEADING, FEATURES];
  for (const type of Object.keys(CATALOGUE)) {
    for (const sel of selections) {
      const pos = insertPosition(EXAMPLE_TREE, sel);
      const r = apply(EXAMPLE_TREE, insertOps(type, pos, ctx));
      const id = r.idMap.newNode as string;
      assert.equal(node(r.doc, id).type, type);
    }
    const pos = insertPosition(EMPTY, null);
    assert.deepEqual(pos, { parentId: null, index: 0 });
    const r = apply(EMPTY, insertOps(type, pos, ctx));
    assert.equal(r.doc.roots.length, 1, `${type} on an empty page`);
    assert.equal(node(r.doc, r.idMap.newNode as string).type, type);
  }
});

test("newNodeFor: works when the design system has no tokens (literals for G fields)", () => {
  const bare: EditorRenderContext = { ...ctx, tokenIds: [], ds: { colors: {}, typography: {}, spacing: {} } };
  for (const type of Object.keys(CATALOGUE)) {
    apply(EMPTY, insertOps(type, { parentId: null, index: 0 }, bare), []);
  }
});

test("insertPosition: container end, after widget, end of roots", () => {
  assert.deepEqual(insertPosition(EXAMPLE_TREE, HERO), { parentId: HERO, index: 3 });
  assert.deepEqual(insertPosition(EXAMPLE_TREE, HEADING), { parentId: HERO, index: 1 });
  assert.deepEqual(insertPosition(EXAMPLE_TREE, TEXT), { parentId: HERO, index: 2 });
  assert.deepEqual(insertPosition(EXAMPLE_TREE, null), { parentId: null, index: 2 });
  assert.deepEqual(insertPosition(EXAMPLE_TREE, "zzzzzzz"), { parentId: null, index: 2 });
});

test("blockOps: three blocks with nested temp ids are accepted and build the right tree", () => {
  const kinds: BlockKind[] = ["hero", "columns3", "cta"];
  const expectedNodes: Record<BlockKind, number> = { hero: 4, columns3: 7, cta: 3 };
  for (const kind of kinds) {
    for (const doc of [EXAMPLE_TREE, EMPTY]) {
      const sel = doc === EMPTY ? null : HERO;
      const before = Object.keys(doc.nodes).length;
      const r = apply(doc, blockOps(kind, insertPosition(doc, sel), ctx));
      assert.equal(Object.keys(r.doc.nodes).length - before, expectedNodes[kind], kind);
    }
  }
  const r = apply(EMPTY, blockOps("columns3", insertPosition(EMPTY, null), ctx));
  const row = node(r.doc, r.doc.roots[0] as string);
  assert.equal(row.children.length, 3);
  assert.equal(node(r.doc, row.children[0] as string).children.length, 1);
});

test("readField: desktop base, responsive fallback with inherited flag, non-responsive base", () => {
  const h = node(EXAMPLE_TREE, HEADING);
  assert.deepEqual(readField(h, "style", "align", "desktop"), { value: "center", tokenId: undefined, inherited: false });
  assert.deepEqual(readField(h, "style", "align", "mobile"), { value: "center", tokenId: undefined, inherited: true });
  assert.deepEqual(readField(h, "style", "color", "desktop"), { value: undefined, tokenId: "color.primary", inherited: false });
  // `tag` is not responsive: always the base.
  assert.deepEqual(readField(h, "content", "tag", "mobile"), { value: "h1", tokenId: undefined, inherited: false });
  const hero = node(EXAMPLE_TREE, HERO);
  assert.equal(readField(hero, "style", "padding", "mobile").inherited, false);
});

test("writeFieldOps: one field of every kind is accepted", () => {
  const cases: Array<[string, "content" | "style" | "advanced", string, unknown]> = [
    [HERO, "style", "direction", "row"], // enum (row needs a mobile direction, set below)
    [HEADING, "content", "text", "ข้อความใหม่ &amp; ทดสอบ"], // text
    [HERO, "style", "minHeight", { value: 60, unit: "vh" }], // length
    [HERO, "style", "padding", { top: 10, right: 20, bottom: 10, left: 20, unit: "px" }], // box
    [HERO, "style", "gap", { row: 8, column: 16, unit: "px" }], // gap
    [HEADING, "style", "color", "#112233"], // color (replaces a token)
    [HEADING, "style", "typography", { fontFamily: "Kanit", fontWeight: 600, fontSize: { value: 32, unit: "px" } }], // typography
    [HERO, "style", "border", { style: "dashed", width: 2 }], // border
    [HERO, "style", "shadow", { x: 0, y: 4, blur: 12, spread: 0, color: "#00000033" }], // shadow
    [HEADING, "content", "link", { pageId: "cm4contact01" }], // link
    [BUTTON, "content", "link", { url: "https://example.com", newTab: true }], // link url
    [ICONBOX, "content", "icon", { value: "fas fa-bolt", library: "fa-solid" }], // icon
    [HERO, "advanced", "zIndex", 5], // number
    [HERO, "advanced", "cssId", "hero-a"], // cssId
    [HERO, "advanced", "cssClasses", ["a-b", "c-d"]], // cssClasses
  ];
  for (const [id, section, key, value] of cases) {
    const n = node(EXAMPLE_TREE, id);
    let ops = writeFieldOps(n, section, key, "desktop", value);
    assert.equal(ops.length, 1, `${section}.${key}`);
    if (key === "direction") ops = ops.concat([{ op: "set", id, path: "responsive.mobile.style.direction", value: "column", expectHash: n.h }]);
    const r = apply(EXAMPLE_TREE, ops);
    assert.deepEqual(readField(node(r.doc, id), section, key, "desktop").value, value, `${section}.${key}`);
  }
  // boolean: the catalogue has no boolean field today, so only the default value is checked.
  assert.equal(defaultValueFor({ kind: { k: "boolean" } }), false);
});

test("writeFieldOps: a literal on a token field removes the token", () => {
  const h = node(EXAMPLE_TREE, HEADING);
  const r = apply(EXAMPLE_TREE, writeFieldOps(h, "style", "color", "desktop", "#112233"));
  assert.deepEqual(readField(node(r.doc, HEADING), "style", "color", "desktop"), { value: "#112233", tokenId: undefined, inherited: false });
});

test("responsive write lands under responsive.mobile and reset removes it", () => {
  const h = node(EXAMPLE_TREE, HEADING);
  const ops = writeFieldOps(h, "style", "align", "mobile", "start");
  assert.equal(ops[0] && ops[0].op === "set" ? ops[0].path : "", "responsive.mobile.style.align");
  const r = apply(EXAMPLE_TREE, ops);
  const h2 = node(r.doc, HEADING);
  assert.equal(h2.responsive.mobile?.style?.align, "start");
  assert.deepEqual(readField(h2, "style", "align", "mobile"), { value: "start", tokenId: undefined, inherited: false });
  assert.deepEqual(readField(h2, "style", "align", "tablet"), { value: "center", tokenId: undefined, inherited: true });
  // unset
  const un = apply(r.doc, resetFieldOps(h2, "style", "align", "mobile"));
  assert.equal(node(un.doc, HEADING).responsive.mobile, undefined);
  assert.equal(readField(node(un.doc, HEADING), "style", "align", "mobile").inherited, true);
  // writeFieldOps with an empty value is an unset too
  const un2 = apply(r.doc, writeFieldOps(h2, "style", "align", "mobile", undefined));
  assert.equal(node(un2.doc, HEADING).responsive.mobile, undefined);
});

test("non-responsive fields are not written on tablet/mobile", () => {
  const h = node(EXAMPLE_TREE, HEADING);
  assert.deepEqual(writeFieldOps(h, "content", "tag", "mobile", "h2"), []);
  assert.deepEqual(writeTokenOps(h, "style", "color", "mobile", "color.text"), []);
});

test("token write is accepted and readField returns it; typography token on mobile", () => {
  const h = node(EXAMPLE_TREE, HEADING);
  const r = apply(EXAMPLE_TREE, writeTokenOps(h, "style", "color", "desktop", "color.accent"));
  assert.equal(readField(node(r.doc, HEADING), "style", "color", "desktop").tokenId, "color.accent");
  const lit = apply(EXAMPLE_TREE, writeFieldOps(h, "style", "typography", "desktop", { fontFamily: "Kanit" }));
  const back = apply(lit.doc, writeTokenOps(node(lit.doc, HEADING), "style", "typography", "desktop", "type.h2"));
  assert.deepEqual(readField(node(back.doc, HEADING), "style", "typography", "desktop"), { value: undefined, tokenId: "type.h2", inherited: false });
  const mob = apply(EXAMPLE_TREE, writeTokenOps(h, "style", "typography", "mobile", "type.h3"));
  assert.equal(readField(node(mob.doc, HEADING), "style", "typography", "mobile").tokenId, "type.h3");
  assert.equal(readField(node(mob.doc, HEADING), "style", "typography", "mobile").inherited, false);
  // removing the token of a G field without a literal is refused by the tree (E-041): the UI keeps a literal first.
  const rm = applyPatch(
    EXAMPLE_TREE,
    { pageId: EXAMPLE_TREE.pageId, baseRevision: EXAMPLE_TREE.revision, origin: "editor", ops: writeTokenOps(h, "style", "color", "desktop", null) },
    { actor: "editor", takenIds: collectDocumentIds(EXAMPLE_TREE.nodes) },
  );
  assert.equal(rm.ok, false);
});

test("hidden ops follow responsive.hidden.<device>", () => {
  const h = node(EXAMPLE_TREE, HEADING);
  const r = apply(EXAMPLE_TREE, hiddenOps(h, "mobile", true));
  assert.equal(isHidden(node(r.doc, HEADING), "mobile"), true);
  assert.equal(isHidden(node(r.doc, HEADING), "tablet"), false);
  const off = apply(r.doc, hiddenOps(node(r.doc, HEADING), "mobile", false));
  assert.equal(node(off.doc, HEADING).responsive.hidden, undefined);
});

test("tokensFor: colour, typography and space families", () => {
  const color = specOf(node(EXAMPLE_TREE, HEADING), "style", "color");
  const typo = specOf(node(EXAMPLE_TREE, HEADING), "style", "typography");
  const pad = specOf(node(EXAMPLE_TREE, HERO), "style", "padding");
  const dir = specOf(node(EXAMPLE_TREE, HERO), "style", "direction");
  assert.ok(color && typo && pad && dir);
  assert.ok(tokensFor(color, TOKEN_IDS).every((t) => t.indexOf("color.") === 0) && tokensFor(color, TOKEN_IDS).length === 8);
  assert.ok(tokensFor(typo, TOKEN_IDS).every((t) => t.indexOf("type.") === 0));
  assert.ok(tokensFor(pad, TOKEN_IDS).every((t) => t.indexOf("space.") === 0));
  assert.deepEqual(tokensFor(dir, TOKEN_IDS), []);
});

test("tokenToLiteral: colour, typography, space", () => {
  const color = specOf(node(EXAMPLE_TREE, HEADING), "style", "color");
  const typo = specOf(node(EXAMPLE_TREE, HEADING), "style", "typography");
  const gap = specOf(node(EXAMPLE_TREE, HERO), "style", "gap");
  assert.ok(color && typo && gap);
  assert.equal(tokenToLiteral(color, "color.accent", ctx), "#E4572E");
  assert.deepEqual(tokenToLiteral(typo, "type.h1", ctx), {
    fontFamily: "Kanit", fontWeight: 700, fontSize: { value: 40, unit: "px" }, lineHeight: { value: 1.2, unit: "em" },
  });
  assert.deepEqual(tokenToLiteral(gap, "space.gap", ctx), { row: 24, column: 24, unit: "px" });
  assert.equal(tokenToLiteral(color, "color.nope", ctx), undefined);
});

test("text encode/decode: plain paragraphs round trip and are escaped", () => {
  const stored = encodeText("rich", "บรรทัดแรก\nบรรทัดสอง\n\nย่อหน้าใหม่ <b> & ทดสอบ");
  assert.equal(stored, "<p>บรรทัดแรก<br />บรรทัดสอง</p><p>ย่อหน้าใหม่ &lt;b&gt; &amp; ทดสอบ</p>");
  assert.equal(decodeText("rich", stored), "บรรทัดแรก\nบรรทัดสอง\n\nย่อหน้าใหม่ <b> & ทดสอบ");
  assert.equal(encodeText("inline", "A & B"), "A &amp; B");
  assert.equal(decodeText("inline", "A &amp; B"), "A & B");
  // the stored values are accepted by the tree
  apply(EXAMPLE_TREE, writeFieldOps(node(EXAMPLE_TREE, TEXT), "content", "html", "desktop", stored));
});
