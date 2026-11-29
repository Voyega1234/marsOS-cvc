/** Run: npx tsx src/lib/website-builder/interop/figma/plugin/core.test.ts */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { EXAMPLE_DESIGN_SYSTEM as DS } from "../../../elementor/fixtures";
import { EXAMPLE_TREE } from "../../../tree/fixtures/example-tree";
import { collectDocumentIds } from "../../../tree/ids";
import { applyPatch } from "../../../tree/patch";
import type { PatchSuccess, WbPatch } from "../../../tree/patch-types";
import type { WbDocument, WbNodeInput } from "../../../tree/types";
import { validateDocument } from "../../../tree/validate-tree";
import type { DiffItem, FigmaEdits, FigmaProps } from "../exchange-types";
import { exportToFigma } from "../export";
import { propsHash } from "../hash";
import { buildFigmaPatch, previewFigmaImport } from "../import";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const Core = require("./src/core.js") as any;

const HERO = "a1c3e50";
const HEADING = "2b7d4f1";
const BUTTON = "9f2b6d8";
const FEATURES = "c4a8e21";
const CARD1 = "3d0c1a4";
const CARD2 = "7f13c55";
const CARD3 = "0c6e9d2";

const { exchange, snapshot } = exportToFigma(EXAMPLE_TREE, DS, { docId: "doc_home", exportId: "exp_0001", baseRevision: EXAMPLE_TREE.revision });

// ---------- a tiny stand-in for what main.js does: plan -> Figma-like nodes -> plain snapshot ----------

type Sn = Record<string, any>;
let seq = 0;

const paint = (hex: string): Sn => {
  const c = Core.hexToColor(hex);
  return { type: "SOLID", visible: true, opacity: c.a, color: { r: c.r, g: c.g, b: c.b } };
};

function simulate(spec: Sn): Sn {
  const o: Sn = { figmaId: `${++seq}:${seq}`, name: spec.name, pluginData: { ...spec.pluginData }, visible: spec.visible !== false, opacity: 1, rotation: 0, layoutPositioning: "AUTO", effects: [] };
  o.layoutSizingHorizontal = spec.size.h;
  o.layoutSizingVertical = spec.size.v;
  o.width = spec.size.width ?? 100;
  o.height = spec.size.height ?? 50;
  if (spec.kind === "text") {
    const t = spec.text;
    o.type = "TEXT";
    o.characters = t.characters;
    o.fontSize = t.fontSize;
    o.fontName = { family: t.fontFamily, style: t.fontStyle };
    o.lineHeight = t.lineHeight === null ? { unit: "AUTO" } : { unit: "PIXELS", value: t.lineHeight };
    o.letterSpacing = { unit: "PIXELS", value: t.letterSpacing };
    o.textAlignHorizontal = t.textAlignHorizontal;
    o.fills = [paint(t.color)];
    return o;
  }
  o.fills = spec.kind === "image" ? [paint("#e5e7eb")] : spec.fill ? [paint(spec.fill.hex)] : [];
  o.strokes = spec.stroke ? [paint(spec.stroke.hex)] : [];
  o.strokeWeight = spec.stroke ? spec.stroke.weight : 0;
  o.cornerRadius = spec.radius;
  if (spec.kind === "image") {
    o.type = "RECTANGLE";
    return o;
  }
  o.type = "FRAME";
  o.minHeight = spec.size.minHeight;
  const l = spec.layout;
  o.layoutMode = l ? l.mode : "NONE";
  if (l) {
    Object.assign(o, { itemSpacing: l.gap, layoutWrap: l.wrap ? "WRAP" : "NO_WRAP", primaryAxisAlignItems: l.primary, counterAxisAlignItems: l.counter, paddingTop: l.pt, paddingRight: l.pr, paddingBottom: l.pb, paddingLeft: l.pl });
  }
  o.children = spec.children.map(simulate);
  return o;
}

function pagesOf(): Sn[] {
  const res = Core.planImport(JSON.parse(JSON.stringify(exchange)));
  assert.equal(res.ok, true, res.error);
  return res.plan.pages.map((p: Sn) => simulate(p.root));
}

function find(sn: Sn, id: string): Sn {
  if (sn.pluginData && sn.pluginData.id === id && !sn.pluginData.role) return sn;
  for (const c of sn.children ?? []) {
    const r = c && find(c, id);
    if (r) return r;
  }
  return null as unknown as Sn;
}
const page = (pages: Sn[], bp: string): Sn => pages.find((p) => p.pluginData.bp === bp) as Sn;
const mustFind = (sn: Sn, id: string): Sn => {
  const n = find(sn, id);
  assert.ok(n, `node ${id} not in snapshot`);
  return n;
};
const edit = (edits: FigmaEdits, id: string, bp: string) => edits.nodes.find((n) => n.marsosId === id && n.bp === bp) as FigmaEdits["nodes"][number];

function build(pages: Sn[]): { edits: FigmaEdits; report: Sn } {
  const r = Core.buildEdits(JSON.parse(JSON.stringify(pages)));
  assert.equal(r.ok, true, r.error);
  return r;
}

function applyOk(doc: WbDocument, patch: WbPatch): PatchSuccess {
  const r = applyPatch(doc, patch, { actor: "import", takenIds: collectDocumentIds(doc.nodes) });
  assert.equal(r.ok, true, r.ok ? "" : JSON.stringify(r.issues));
  if (!r.ok) throw new Error("unreachable");
  const v = validateDocument(r.doc);
  assert.equal(v.issues.filter((i) => i.severity === "error").length, 0, JSON.stringify(v.issues));
  return r;
}
const findItem = (items: DiffItem[], key: string): DiffItem => {
  const i = items.find((x) => x.key === key);
  assert.ok(i, `no item ${key}; have ${items.map((x) => x.key).join(", ")}`);
  return i as DiffItem;
};

// ---------- tests ----------

test("hash functions are identical to hash.ts", () => {
  const samples: FigmaProps[] = [
    {},
    { gap: 24.004, background: "#F6F4EF", text: "สวัสดี", wrap: false, direction: "row" },
    { color: "#abc", borderColor: "#112233FF", fontSize: 16, backgroundToken: "color.x", opacity: 0 },
  ];
  for (const p of samples) assert.equal(Core.propsHash(p), propsHash(p), JSON.stringify(p));
  assert.equal(Core.normHex("#ABC"), "#aabbcc");
  assert.equal(Core.colorToHex({ r: 1, g: 0.5, b: 0 }, 1), "#ff8000");
  assert.equal(Core.colorToHex({ r: 0, g: 0, b: 0 }, 0.5), "#00000080");
});

test("plan: three frames, ids and hashes from the export, tokens, fonts, auto layout", () => {
  const res = Core.planImport(JSON.parse(JSON.stringify(exchange)));
  assert.equal(res.ok, true);
  const plan = res.plan;
  assert.deepEqual(plan.pages.map((p: Sn) => p.bp), ["desktop", "tablet", "mobile"]);
  assert.deepEqual(plan.pages.map((p: Sn) => p.width), [1440, 768, 390]);
  assert.ok(plan.pages[1].x > plan.pages[0].x + 1440);
  const root = plan.pages[0].root;
  assert.equal(root.pluginData.id, "$page");
  assert.equal(root.pluginData.exp, "exp_0001");
  assert.equal(root.layout.mode, "VERTICAL");
  assert.equal(root.size.h, "FIXED");
  assert.deepEqual(JSON.parse(root.pluginData.ids).sort(), Object.keys(snapshot.nodes).sort());
  for (const p of plan.pages) {
    const stack = [...p.root.children];
    while (stack.length) {
      const n = stack.pop();
      if (n.pluginData.role) continue;
      const snap = snapshot.nodes[n.pluginData.id];
      assert.ok(snap, n.pluginData.id);
      assert.equal(n.pluginData.h, snap.bps[p.bp as "desktop"].hash, `${n.pluginData.id} ${p.bp}`);
      assert.equal(n.pluginData.type, snap.type);
      stack.push(...n.children);
    }
  }
  const hero = find(simulate(plan.pages[0].root), HERO);
  assert.equal(hero.layoutMode, "VERTICAL");
  assert.equal(hero.itemSpacing, 24);
  const kinds = new Map<string, string>(plan.pages[0].root.children.map((c: Sn) => [c.pluginData.id, c.kind]));
  assert.equal(kinds.get(HERO), "frame");
  const toks = plan.tokens as Sn[];
  assert.deepEqual(toks.find((t) => t.id === "color.primary"), { id: "color.primary", name: "color/primary", kind: "COLOR", hex: "#1b2b3a" });
  assert.equal(toks.find((t) => t.id === "space.card")?.kind, "FLOAT");
  assert.equal(toks.find((t) => t.id === "type.h1")?.kind, "TEXT_STYLE");
  assert.ok((plan.fonts as Sn[]).some((f) => f.family === "Kanit" && f.style === "Bold"));
  assert.equal(Core.planImport({ format: "other" }).ok, false);
  assert.equal(Core.planImport({ ...exchange, version: 2 }).ok, false);
});

test("untouched frames: every hash gate stays closed and MarsOS sees no change", () => {
  const { edits, report } = build(pagesOf());
  assert.equal(edits.format, "marsos.figma-edits");
  assert.equal(edits.exportId, "exp_0001");
  assert.equal(edits.docId, "doc_home");
  assert.equal(edits.nodes.length, Object.keys(snapshot.nodes).length * 3);
  const changed = edits.nodes.filter((n) => n.hashNow !== n.hashAtExport).map((n) => `${n.marsosId}|${n.bp}`);
  assert.deepEqual(changed, []);
  assert.deepEqual(edits.added, []);
  assert.deepEqual(edits.removed, []);
  assert.deepEqual(report.unsupported, []);
  assert.deepEqual(report.warnings, []);
  const preview = previewFigmaImport(EXAMPLE_TREE, snapshot, edits, DS);
  assert.equal(preview.items.length, 0, JSON.stringify(preview.items));
  assert.deepEqual(buildFigmaPatch(EXAMPLE_TREE, preview, []).ops, []);
});

test("edits round trip: text, colour, gap, order, mobile padding; rotation and opacity reported as unsupported", () => {
  const pages = pagesOf();
  const d = page(pages, "desktop");
  mustFind(d, HERO).itemSpacing = 32;
  mustFind(d, HEADING).characters = "ข้อความใหม่จาก Figma";
  mustFind(d, BUTTON).fills = [paint("#F6F4EF")]; // = token color.surface
  mustFind(d, CARD2).rotation = 12;
  mustFind(d, HEADING).opacity = 0.5;
  const features = mustFind(d, FEATURES);
  const card3 = features.children.pop();
  features.children.unshift(card3);
  mustFind(page(pages, "mobile"), HERO).paddingTop = 48;

  const { edits, report } = build(pages);
  const hero = edit(edits, HERO, "desktop");
  assert.notEqual(hero.hashNow, hero.hashAtExport);
  assert.equal(hero.props.gap, 32);
  assert.equal(edit(edits, HEADING, "desktop").props.text, "ข้อความใหม่จาก Figma");
  assert.equal(edit(edits, BUTTON, "desktop").props.background, "#f6f4ef");
  assert.equal(edit(edits, CARD3, "desktop").index, 0);
  assert.equal(edit(edits, CARD1, "desktop").index, 1);
  assert.deepEqual(edit(edits, CARD2, "desktop").rejects, [{ code: "ROTATION", value: 12 }]);
  assert.deepEqual(edit(edits, HEADING, "desktop").rejects, [{ code: "OPACITY", value: 0.5 }]);
  assert.deepEqual(report.unsupported.map((u: Sn) => [u.marsosId, u.code]).sort(), [[CARD2, "ROTATION"], [HEADING, "OPACITY"]].sort());
  // untouched nodes stay untouched
  assert.equal(edit(edits, CARD1, "tablet").hashNow, edit(edits, CARD1, "tablet").hashAtExport);

  // JSON round trip (the file travels as text) -> MarsOS preview and patch
  const file = JSON.parse(JSON.stringify(edits)) as FigmaEdits;
  const preview = previewFigmaImport(EXAMPLE_TREE, snapshot, file, DS);
  const rotation = findItem(preview.items, `${CARD2}|desktop|reject:ROTATION`);
  assert.equal(rotation.class, "reject");
  assert.equal(rotation.figma, 12);
  assert.equal(findItem(preview.items, `${HEADING}|desktop|reject:OPACITY`).class, "reject");
  assert.equal(findItem(preview.items, `${HERO}|desktop|gap`).class, "accept");
  assert.equal(findItem(preview.items, `${HEADING}|desktop|text`).class, "accept");
  assert.equal(findItem(preview.items, `${BUTTON}|desktop|background`).class, "accept");
  assert.equal(findItem(preview.items, `${CARD3}|move`).class, "accept");
  assert.equal(findItem(preview.items, `${HERO}|mobile|paddingTop`).class, "accept");
  assert.equal(preview.items.filter((i) => i.class === "reject").length, 2);
  assert.equal(preview.items.filter((i) => i.class === "conflict").length, 0);

  const patch = buildFigmaPatch(EXAMPLE_TREE, preview, []);
  const r = applyOk(EXAMPLE_TREE, patch);
  const heroNode = r.doc.nodes[HERO] as WbNodeInput;
  assert.deepEqual(heroNode.style.gap, { row: 32, column: 24 });
  assert.equal((r.doc.nodes[HEADING] as WbNodeInput).content.text, "ข้อความใหม่จาก Figma");
  assert.equal((r.doc.nodes[BUTTON] as WbNodeInput).tokens["style.background"], "color.surface");
  assert.deepEqual((r.doc.nodes[FEATURES] as WbNodeInput).children, [CARD3, CARD1, CARD2]);
  assert.deepEqual(heroNode.responsive.mobile?.style?.padding, { top: 48, right: 16, bottom: 64, left: 16 });
  assert.deepEqual(heroNode.style.padding, (EXAMPLE_TREE.nodes[HERO] as WbNodeInput).style.padding); // desktop untouched
  // nothing the designer could not express leaked into the tree
  assert.deepEqual((r.doc.nodes[CARD2] as WbNodeInput).style, (EXAMPLE_TREE.nodes[CARD2] as WbNodeInput).style);
});

test("effects, blur, absolute position, gradient fill and removed auto layout are reported, not dropped", () => {
  const pages = pagesOf();
  const d = page(pages, "desktop");
  const card = mustFind(d, CARD1);
  card.effects = [{ type: "DROP_SHADOW", visible: true }, { type: "LAYER_BLUR", visible: true }];
  card.layoutPositioning = "ABSOLUTE";
  const hero = mustFind(d, HERO);
  hero.fills = [{ type: "GRADIENT_LINEAR", visible: true, opacity: 1 }];
  mustFind(d, FEATURES).layoutMode = "NONE";
  const { edits } = build(pages);
  const codes = (id: string) => edit(edits, id, "desktop").rejects.map((r) => r.code).sort();
  assert.deepEqual(codes(CARD1), ["ABSOLUTE_POSITION", "BLUR", "EFFECTS"]);
  assert.ok(codes(HERO).indexOf("GRADIENT_FILL") >= 0);
  assert.deepEqual(codes(FEATURES), ["NO_AUTO_LAYOUT"]);
});

test("deleted, added and duplicated nodes", () => {
  const pages = pagesOf();
  const d = page(pages, "desktop");
  const hero = mustFind(d, HERO);
  hero.children = hero.children.filter((c: Sn) => c.pluginData.id !== BUTTON);
  hero.children.push({ figmaId: "90:1", name: "H2: Neue", type: "TEXT", pluginData: {}, visible: true, characters: "หัวข้อใหม่", fontSize: 28, fontName: { family: "Kanit", style: "Bold" }, lineHeight: { unit: "AUTO" }, letterSpacing: { unit: "PIXELS", value: 0 }, textAlignHorizontal: "CENTER", fills: [paint("#123456")], effects: [] });
  hero.children.push({ figmaId: "90:2", name: "Pen drawing", type: "VECTOR", pluginData: {}, visible: true, effects: [] });
  const features = mustFind(d, FEATURES);
  const copy = JSON.parse(JSON.stringify(mustFind(d, CARD1)));
  copy.figmaId = "90:3";
  features.children.push(copy); // same plugin data, same parent: the original (first) keeps the id
  const { edits, report } = build(pages);
  assert.deepEqual(edits.removed, [BUTTON]);
  const heading = edits.added.find((a) => a.figmaId === "90:1");
  assert.ok(heading);
  assert.equal(heading?.kind, "heading");
  assert.equal(heading?.parentMarsosId, HERO);
  assert.equal(heading?.index, 1 + 1); // after the heading and the text that are still there
  assert.deepEqual(heading?.props, { text: "หัวข้อใหม่", fontFamily: "Kanit", fontWeight: 700, fontSize: 28, letterSpacing: 0, textAlign: "center", color: "#123456", visible: true } as FigmaProps);
  const dup = edits.added.find((a) => a.figmaId === "90:3");
  assert.equal(dup?.kind, "container");
  assert.equal(dup?.parentMarsosId, FEATURES);
  assert.equal(edits.nodes.filter((n) => n.marsosId === CARD1 && n.bp === "desktop").length, 1);
  assert.ok(report.unsupported.some((u: Sn) => u.figmaId === "90:2" && u.code === "VECTOR"));
  // MarsOS side: added text is FLAG, the removal is FLAG, nothing is applied unticked
  const preview = previewFigmaImport(EXAMPLE_TREE, snapshot, JSON.parse(JSON.stringify(edits)), DS);
  assert.equal(findItem(preview.items, `${BUTTON}|remove`).class, "flag");
  assert.equal(findItem(preview.items, "add|90:1").class, "flag");
  assert.deepEqual(buildFigmaPatch(EXAMPLE_TREE, preview, []).ops, []);
});

test("code.js is core.js + main.js and parses; the manifest is a file-only plugin", () => {
  const dir = __dirname;
  const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")) as Record<string, unknown>;
  assert.equal(manifest.name, "MarsOS Website Bridge for Figma");
  assert.equal(manifest.main, "code.js");
  assert.equal(manifest.ui, "ui.html");
  assert.deepEqual(manifest.editorType, ["figma"]);
  assert.deepEqual((manifest.networkAccess as { allowedDomains: string[] }).allowedDomains, ["none"]);
  const html = readFileSync(join(dir, "ui.html"), "utf8");
  assert.ok(!/<script[^>]+src=|<link[^>]+href=|https?:\/\//i.test(html), "ui.html must not load or mention external resources");
  const code = readFileSync(join(dir, "src/core.js"), "utf8") + "\n" + readFileSync(join(dir, "src/main.js"), "utf8");
  assert.doesNotThrow(() => new Function("figma", "__html__", code));
  assert.ok(!/\bfigma\.[A-Za-z]/.test(readFileSync(join(dir, "src/core.js"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "")), "core.js must not reference the figma global");
});
