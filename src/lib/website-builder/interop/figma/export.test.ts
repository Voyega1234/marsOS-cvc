/** Run: npx tsx src/lib/website-builder/interop/figma/export.test.ts */
import test from "node:test";
import assert from "node:assert/strict";
import { EXAMPLE_DESIGN_SYSTEM } from "../../elementor/fixtures";
import { EXAMPLE_TREE } from "../../tree/fixtures/example-tree";
import type { WbDocument } from "../../tree/types";
import { PAGE_FRAME_ID, type Bp, type FigmaFrameNode } from "./exchange-types";
import { exportToFigma } from "./export";
import { canonicalProps, propsHash } from "./hash";

const OPTS = { docId: "doc_home", exportId: "exp_0001", baseRevision: EXAMPLE_TREE.revision };
const HERO = "a1c3e50";
const HEADING = "2b7d4f1";
const FEATURES = "c4a8e21";
const BUTTON = "9f2b6d8";

const run = (doc: WbDocument = EXAMPLE_TREE) => exportToFigma(doc, EXAMPLE_DESIGN_SYSTEM, OPTS);

function walk(n: FigmaFrameNode, out: Map<string, FigmaFrameNode> = new Map()): Map<string, FigmaFrameNode> {
  if (n.id !== PAGE_FRAME_ID) out.set(n.id, n);
  n.children.forEach((c) => walk(c, out));
  return out;
}

test("export is deterministic (byte-identical JSON)", () => {
  const a = run();
  const b = run();
  assert.equal(JSON.stringify(a.exchange), JSON.stringify(b.exchange));
  assert.equal(JSON.stringify(a.snapshot), JSON.stringify(b.snapshot));
  assert.equal(a.exchange.format, "marsos.figma-exchange");
  assert.deepEqual(a.exchange.breakpoints.map((x) => [x.name, x.width]), [["desktop", 1440], ["tablet", 768], ["mobile", 390]]);
});

test("every exported node id exists in the tree and vice versa, for every breakpoint", () => {
  const { exchange, snapshot } = run();
  const treeIds = Object.keys(EXAMPLE_TREE.nodes).sort();
  for (const bp of ["desktop", "tablet", "mobile"] as Bp[]) {
    assert.deepEqual(Array.from(walk(exchange.frames[bp]).keys()).sort(), treeIds, bp);
  }
  assert.deepEqual(Object.keys(snapshot.nodes).sort(), treeIds);
  assert.deepEqual(snapshot.roots, EXAMPLE_TREE.roots);
  // structure mirrors the tree
  const d = walk(exchange.frames.desktop);
  for (const id of treeIds) assert.deepEqual((d.get(id) as FigmaFrameNode).children.map((c) => c.id), EXAMPLE_TREE.nodes[id]?.children);
});

test("responsive overrides are resolved per breakpoint", () => {
  const { exchange } = run();
  const hero = (bp: Bp) => (walk(exchange.frames[bp]).get(HERO) as FigmaFrameNode).props;
  assert.equal(hero("desktop").paddingTop, 96);
  assert.equal(hero("tablet").paddingTop, 96);
  assert.equal(hero("mobile").paddingTop, 64);
  assert.equal(hero("mobile").paddingLeft, 16);
  const feat = (bp: Bp) => (walk(exchange.frames[bp]).get(FEATURES) as FigmaFrameNode).props;
  assert.equal(feat("desktop").direction, "row");
  assert.equal(feat("tablet").direction, "row");
  assert.equal(feat("mobile").direction, "column");
  assert.equal(hero("desktop").gap, 24);
});

test("tokens are resolved to values and keep their id", () => {
  const { exchange } = run();
  const h = (bp: Bp) => (walk(exchange.frames[bp]).get(HEADING) as FigmaFrameNode).props;
  assert.equal(h("desktop").color, "#1b2b3a");
  assert.equal(h("desktop").colorToken, "color.primary");
  assert.equal(h("desktop").typographyToken, "type.h1");
  assert.equal(h("desktop").fontFamily, "Kanit");
  assert.equal(h("desktop").fontSize, 56);
  assert.equal(h("tablet").fontSize, 44);
  assert.equal(h("mobile").fontSize, 34);
  assert.equal(h("desktop").lineHeight, 64.4); // 1.15em of 56px
  assert.equal(h("desktop").text, "เว็บไซต์ที่ลูกค้าแก้เองได้");
  const hero = (walk(exchange.frames.desktop).get(HERO) as FigmaFrameNode).props;
  assert.equal(hero.background, "#ffffff");
  assert.equal(hero.backgroundToken, "color.background");
  assert.equal(exchange.tokens["color.accent"], "#e4572e");
  assert.equal(exchange.tokens["space.card"], 32);
  assert.deepEqual(exchange.tokens["type.h3"], { fontFamily: "Kanit", fontWeight: 600, fontSize: 24, lineHeight: 31.2 });
  const btn = (walk(exchange.frames.desktop).get(BUTTON) as FigmaFrameNode).props;
  assert.equal(btn.radius, 8);
  assert.equal(btn.paddingLeft, 28);
});

test("snapshot hash equals propsHash of the exported props; page frame is synthetic", () => {
  const { exchange, snapshot } = run();
  for (const [id, sn] of Object.entries(snapshot.nodes)) {
    for (const bp of ["desktop", "tablet", "mobile"] as Bp[]) {
      const node = walk(exchange.frames[bp]).get(id) as FigmaFrameNode;
      assert.equal(sn.bps[bp].hash, propsHash(node.props));
      assert.deepEqual(sn.bps[bp].props, node.props);
    }
  }
  assert.equal(exchange.frames.mobile.id, PAGE_FRAME_ID);
  assert.equal(exchange.frames.mobile.props.width, 390);
});

test("types without a Figma meaning become opaque placeholder frames that keep their id", () => {
  const doc = JSON.parse(JSON.stringify(EXAMPLE_TREE)) as WbDocument;
  (doc.nodes["3d0c1a4"] as { type: string }).type = "gallery";
  const { exchange, snapshot } = run(doc);
  const n = walk(exchange.frames.desktop).get("3d0c1a4") as FigmaFrameNode;
  assert.equal(n.opaque, true);
  assert.deepEqual(n.props, {});
  assert.equal(snapshot.nodes["3d0c1a4"]?.opaque, true);
  assert.deepEqual(n.children.map((c) => c.id), ["6a9e2b0"]);
});

test("hash: normalised props hash equal, real change hashes differ, 8 hex chars", () => {
  const a = propsHash({ gap: 24, color: "#1B2B3A", text: "x", colorToken: "color.primary" });
  assert.match(a, /^[0-9a-f]{8}$/);
  assert.equal(a, propsHash({ text: "x", color: "#1b2b3a", gap: 24.004 }));
  assert.equal(propsHash({ color: "#fff" }), propsHash({ color: "#FFFFFF" }));
  assert.notEqual(a, propsHash({ gap: 25, color: "#1B2B3A", text: "x" }));
  assert.equal(canonicalProps({ b: 1, a: 2 } as never), '{"a":2,"b":1}');
});
