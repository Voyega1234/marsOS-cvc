/** Run: npx tsx src/lib/website-builder/tree/validate-tree.test.ts */
import test from "node:test";
import assert from "node:assert/strict";
import { CATALOGUE } from "./catalogue";
import type { Catalogue } from "./catalogue";
import { computeTreeHashes } from "./canonical";
import { EXAMPLE_TREE_INPUT } from "./fixtures/example-tree";
import { isRecord } from "./guards";
import { isNodeId } from "./ids";
import type { ValidateResult } from "./validate-tree";
import { validateDocument } from "./validate-tree";

type Rec = Record<string, unknown>;

/** A fresh, mutable copy of the §8 example as plain JSON. */
function fresh(): Rec {
  const copy: Rec = JSON.parse(JSON.stringify(EXAMPLE_TREE_INPUT));
  return copy;
}

function at(root: Rec, ...keys: string[]): Rec {
  let cur: unknown = root;
  for (const k of keys) {
    assert.ok(isRecord(cur), `not an object before ${k}`);
    cur = cur[k];
  }
  assert.ok(isRecord(cur), `not an object at ${keys.join(".")}`);
  return cur;
}

const node = (d: Rec, id: string): Rec => at(d, "nodes", id);
const has = (r: ValidateResult, code: string, path?: string): boolean =>
  r.issues.some((i) => i.code === code && (path === undefined || i.path === path));
const codes = (r: ValidateResult): string[] => r.issues.map((i) => `${i.code} ${i.path}`);

function heading(id: string, parentId: string): Rec {
  return {
    id, type: "heading", parentId, children: [], content: { text: "Hi", tag: "h2" }, style: {}, advanced: {}, responsive: {},
    tokens: { "style.color": "color.primary", "style.typography": "type.h1" }, assets: {},
  };
}

function container(id: string, parentId: string | null, children: string[] = []): Rec {
  return { id, type: "container", parentId, children, content: {}, style: {}, advanced: {}, responsive: {}, tokens: {}, assets: {} };
}

function imageNode(id: string, parentId: string, assets: Rec): Rec {
  return { id, type: "image", parentId, children: [], content: {}, style: {}, advanced: {}, responsive: {}, tokens: {}, assets };
}

/** Appends `child` under `parentId` in `d`. */
function attach(d: Rec, parentId: string, child: Rec): void {
  const parent = node(d, parentId);
  const kids = parent.children;
  assert.ok(Array.isArray(kids));
  kids.push(child.id);
  at(d, "nodes")[String(child.id)] = child;
}

const hexId = (n: number): string => n.toString(16).padStart(7, "0");

test("§8 example validates with zero errors and zero warnings", () => {
  const r = validateDocument(EXAMPLE_TREE_INPUT);
  assert.deepEqual(r.issues, []);
  assert.equal(r.ok, true);
  assert.ok(r.doc);
  assert.equal(Object.keys(r.doc.nodes).length, 11);
  for (const n of Object.values(r.doc.nodes)) {
    assert.deepEqual(n.validation, { status: "ok", issues: [] });
    assert.match(n.h, /^sha256:[0-9a-f]{64}$/);
    assert.deepEqual(n.compat, { requires: ["container"], minElementor: "3.25.0" });
  }
  assert.deepEqual(r.doc.nodes.a1c3e50?.el, { elType: "container" });
  assert.deepEqual(r.doc.nodes["2b7d4f1"]?.el, { elType: "widget", widgetType: "heading" });
  assert.deepEqual(r.doc.nodes["5e09a3c"]?.el, { elType: "widget", widgetType: "text-editor" });
  assert.equal(r.doc.treeHash, computeTreeHashes(r.doc).treeHash);
});

test("derived fields sent by a client are discarded and recomputed", () => {
  const d = fresh();
  const h = node(d, "2b7d4f1");
  h.el = { elType: "container" };
  h.h = "sha256:forged";
  h.validation = { status: "error", issues: [{ code: "E-999", path: "x", severity: "error" }] };
  h.compat = { requires: ["pro"], minElementor: "9.9.9" };
  d.treeHash = "sha256:forged";
  const r = validateDocument(d);
  assert.equal(r.ok, true);
  assert.deepEqual(r.doc?.nodes["2b7d4f1"]?.el, { elType: "widget", widgetType: "heading" });
  assert.deepEqual(r.doc?.nodes["2b7d4f1"]?.compat.requires, ["container"]);
  assert.equal(r.doc?.nodes["2b7d4f1"]?.validation.status, "ok");
  assert.notEqual(r.doc?.nodes["2b7d4f1"]?.h, "sha256:forged");
  assert.equal(r.doc?.treeHash, validateDocument(EXAMPLE_TREE_INPUT).doc?.treeHash);
  // checkDerived flags a stored el that differs from the catalogue.
  assert.ok(has(validateDocument(d, { checkDerived: true }), "E-005", "nodes.2b7d4f1.el"));
});

test("the caller's object is not modified", () => {
  const d = fresh();
  const before = JSON.stringify(d);
  validateDocument(d);
  assert.equal(JSON.stringify(d), before);
});

test("V-001: schemaVersion, kind and envelope shape", () => {
  const a = fresh();
  a.schemaVersion = 2;
  assert.ok(has(validateDocument(a), "E-001", "schemaVersion"));
  const b = fresh();
  b.kind = "popup";
  assert.ok(has(validateDocument(b), "E-001", "kind"));
  assert.ok(has(validateDocument(null), "E-001", "$"));
  assert.ok(has(validateDocument("text"), "E-001", "$"));
  const c = fresh();
  delete c.nodes;
  assert.ok(has(validateDocument(c), "E-001", "nodes"));
  assert.equal(validateDocument(c).doc, null);
});

test("V-002: ids must be 7 lowercase hex and equal their map key", () => {
  const d = fresh();
  at(d, "nodes")["ABCDEFG"] = container("ABCDEFG", null);
  assert.ok(has(validateDocument(d), "E-002", "nodes.ABCDEFG"));
  const e = fresh();
  node(e, "2b7d4f1").id = "2b7d4f2";
  assert.ok(has(validateDocument(e), "E-002", "nodes.2b7d4f1.id"));
  const f = fresh();
  const nodes = at(f, "nodes");
  nodes.A1C3E50 = nodes.a1c3e50;
  delete nodes.a1c3e50;
  assert.equal(validateDocument(f).ok, false);
});

test("V-002: an id used by another document of the project is rejected", () => {
  const r = validateDocument(EXAMPLE_TREE_INPUT, { otherIds: new Set(["6a9e2b0"]) });
  assert.ok(has(r, "E-002", "nodes.6a9e2b0.id"));
  assert.equal(r.doc, null);
});

test("V-002: duplicate repeater ids are rejected, even against a node id", () => {
  const items: Catalogue = {
    ...CATALOGUE,
    list: {
      type: "list", el: { elType: "widget", widgetType: "icon-list" }, tier: "P1", requires: ["container"], children: "none",
      content: { items: { kind: { k: "items", min: 1, max: 50, item: { text: { kind: { k: "text", cls: "plain", max: 100 }, required: true } } } } },
      style: {},
    },
  };
  const d = fresh();
  attach(d, "a1c3e50", {
    id: "1111111", type: "list", parentId: "a1c3e50", children: [], style: {}, advanced: {}, responsive: {}, tokens: {}, assets: {},
    content: { items: [{ id: "2222222", text: "a" }, { id: "2222222", text: "b" }, { id: "2b7d4f1", text: "c" }] },
  });
  const r = validateDocument(d, { catalogue: items });
  assert.ok(has(r, "E-002", "nodes.1111111.content.items[1].id"));
  // Integer-like keys iterate first, so the clash is reported on whichever path claims the id second.
  assert.ok(has(r, "E-002", "nodes.1111111.content.items[2].id") || has(r, "E-002", "nodes.2b7d4f1.id"));
  assert.equal(has(r, "E-002", "nodes.1111111.content.items[0].id"), false);
});

test("V-003: a missing child, a wrong parentId and a child listed twice", () => {
  const a = fresh();
  (node(a, "a1c3e50").children as unknown[]).push("fffffff");
  assert.ok(has(validateDocument(a), "E-003", "nodes.a1c3e50.children[3]"));
  const b = fresh();
  node(b, "2b7d4f1").parentId = "c4a8e21";
  assert.ok(has(validateDocument(b), "E-003"));
  const c = fresh();
  (node(c, "c4a8e21").children as unknown[]).push("2b7d4f1");
  assert.ok(has(validateDocument(c), "E-003"));
  const e = fresh();
  at(e, "nodes", "2b7d4f1").parentId = null;
  assert.ok(has(validateDocument(e), "E-003", "nodes.2b7d4f1.parentId") || has(validateDocument(e), "E-003"));
});

test("V-003: a root that is listed twice or has a parent", () => {
  const a = fresh();
  (a.roots as unknown[]).push("a1c3e50");
  assert.ok(has(validateDocument(a), "E-003"));
  const b = fresh();
  node(b, "a1c3e50").parentId = "c4a8e21";
  assert.ok(has(validateDocument(b), "E-003"));
});

test("V-004: orphan nodes and cycles", () => {
  const a = fresh();
  at(a, "nodes")["1234567"] = container("1234567", null);
  const ra = validateDocument(a);
  assert.ok(has(ra, "E-004", "nodes.1234567"));
  assert.equal(ra.doc, null);

  // Isolated cycle: x -> y -> x, nobody in roots points at them.
  const b = fresh();
  at(b, "nodes")["aaaaaaa"] = container("aaaaaaa", "bbbbbbb", ["bbbbbbb"]);
  at(b, "nodes")["bbbbbbb"] = container("bbbbbbb", "aaaaaaa", ["aaaaaaa"]);
  const rb = validateDocument(b);
  assert.ok(has(rb, "E-004"));
  assert.ok(rb.issues.some((i) => i.code === "E-004" && i.path.endsWith(".children")), "cycle reported on a children list");

  // Cycle reachable from a root: card 3d0c1a4 lists the root row as its child.
  const c = fresh();
  node(c, "6a9e2b0").children = ["c4a8e21"];
  assert.ok(has(validateDocument(c), "E-004"));
  assert.equal(validateDocument(c).ok, false);
});

test("V-005: unknown type is an error; an html widget is also E-050", () => {
  const a = fresh();
  node(a, "2b7d4f1").type = "carousel";
  const ra = validateDocument(a);
  assert.ok(has(ra, "E-005", "nodes.2b7d4f1.type"));
  assert.equal(ra.doc, null);
  const b = fresh();
  node(b, "2b7d4f1").type = "html";
  const rb = validateDocument(b);
  assert.ok(has(rb, "E-005"));
  assert.ok(has(rb, "E-050"));
  // P1 types are not in the P0 catalogue yet.
  const c = fresh();
  node(c, "2b7d4f1").type = "opaque";
  assert.ok(has(validateDocument(c), "E-005"));
});

test("V-010: depth 8 is allowed, depth 9 is not", () => {
  const build = (depth: number): Rec => {
    const d = fresh();
    d.roots = [hexId(1)];
    d.nodes = {};
    const nodes = at(d, "nodes");
    for (let i = 1; i <= depth; i++) {
      nodes[hexId(i)] = container(hexId(i), i === 1 ? null : hexId(i - 1), i < depth ? [hexId(i + 1)] : []);
    }
    return d;
  };
  assert.equal(validateDocument(build(8)).ok, true);
  const r = validateDocument(build(9));
  assert.ok(has(r, "E-010", `nodes.${hexId(9)}`));
  assert.equal(r.ok, false);
});

test("V-010: 40 children are allowed, 41 are not", () => {
  const build = (count: number): Rec => {
    const d = fresh();
    d.roots = [hexId(1)];
    d.nodes = {};
    const nodes = at(d, "nodes");
    const kids: string[] = [];
    for (let i = 0; i < count; i++) {
      const id = hexId(i + 2);
      kids.push(id);
      nodes[id] = heading(id, hexId(1));
    }
    nodes[hexId(1)] = container(hexId(1), null, kids);
    return d;
  };
  assert.equal(validateDocument(build(40)).ok, true);
  assert.ok(has(validateDocument(build(41)), "E-010", `nodes.${hexId(1)}.children`));
});

test("V-010: 1200 nodes are allowed, 1201 are not", () => {
  const build = (count: number): Rec => {
    const d = fresh();
    d.nodes = {};
    const nodes = at(d, "nodes");
    const roots: string[] = [];
    for (let i = 1; i <= count; i++) {
      roots.push(hexId(i));
      nodes[hexId(i)] = container(hexId(i), null);
    }
    d.roots = roots;
    return d;
  };
  assert.equal(validateDocument(build(1200)).ok, true);
  assert.ok(has(validateDocument(build(1201)), "E-010", "nodes"));
});

test("V-010: a document over 2 MB is rejected before anything else", () => {
  const d = fresh();
  node(d, "a1c3e50").padding = "x".repeat(2 * 1024 * 1024 + 10);
  const r = validateDocument(d);
  assert.deepEqual(codes(r), ["E-010 $"]);
  assert.equal(r.doc, null);
});

test("V-011: only containers (and items-type components) have children", () => {
  const d = fresh();
  attach(d, "2b7d4f1", heading("1111111", "2b7d4f1"));
  assert.ok(has(validateDocument(d), "E-011", "nodes.2b7d4f1.children"));
});

test("CS-12: accordion with 3 items and 2 children is E-011", () => {
  const accordion: Catalogue = {
    ...CATALOGUE,
    accordion: {
      type: "accordion", el: { elType: "widget", widgetType: "nested-accordion" }, tier: "P1", requires: ["container", "nested-elements"],
      children: "items",
      content: { items: { kind: { k: "items", min: 1, max: 50, item: { title: { kind: { k: "text", cls: "inline", max: 300 }, required: true } } } } },
      style: {},
    },
  };
  const build = (items: number, bodies: number): Rec => {
    const d = fresh();
    attach(d, "a1c3e50", {
      id: "1000000", type: "accordion", parentId: "a1c3e50", children: [], style: {}, advanced: {}, responsive: {}, tokens: {}, assets: {},
      content: { items: Array.from({ length: items }, (_, i) => ({ id: hexId(0x2000000 + i), title: `Q${i}` })) },
    });
    for (let i = 0; i < bodies; i++) attach(d, "1000000", container(hexId(0x3000000 + i), "1000000"));
    return d;
  };
  const bad = validateDocument(build(3, 2), { catalogue: accordion });
  assert.ok(has(bad, "E-011", "nodes.1000000.children"));
  const ok = validateDocument(build(3, 3), { catalogue: accordion });
  assert.deepEqual(codes(ok), []);
  assert.deepEqual(ok.doc?.nodes["1000000"]?.compat.requires, ["container", "nested-elements"]);
  // V-022: 1..50 rows.
  assert.ok(has(validateDocument(build(0, 0), { catalogue: accordion }), "E-022", "nodes.1000000.content.items"));
  assert.ok(has(validateDocument(build(51, 51), { catalogue: accordion }), "E-022", "nodes.1000000.content.items"));
  // A body that is not a container.
  const d = build(1, 0);
  attach(d, "1000000", heading("4000000", "1000000"));
  assert.ok(has(validateDocument(d, { catalogue: accordion }), "E-011"));
});

test("V-012: page roots must be containers; section-template has exactly one root; header/footer need hello-* or Pro", () => {
  const a = fresh();
  at(a, "nodes")["1111111"] = heading("1111111", "a1c3e50");
  (a.roots as unknown[]).push("1111111");
  node(a, "1111111").parentId = null;
  assert.ok(has(validateDocument(a), "E-012", "roots[2]"));
  const b = fresh();
  b.kind = "section-template";
  at(b, "settings").slug = "";
  assert.ok(has(validateDocument(b), "E-012", "roots"));
  const c = fresh();
  c.kind = "header";
  at(c, "settings").slug = "";
  assert.ok(has(validateDocument(c), "E-012", "roots"));
  assert.equal(has(validateDocument(c, { proTemplates: true }), "E-012"), false);
});

test("V-020: unknown keys and out-of-range enums", () => {
  const d = fresh();
  node(d, "2b7d4f1").content = { text: "x", tag: "h9", bogus: 1 };
  node(d, "2b7d4f1").style = { align: "left" };
  const r = validateDocument(d);
  assert.ok(has(r, "E-020", "nodes.2b7d4f1.content.tag"));
  assert.ok(has(r, "E-020", "nodes.2b7d4f1.content.bogus"));
  assert.ok(has(r, "E-020", "nodes.2b7d4f1.style.align"));
  const e = fresh();
  node(e, "a1c3e50").content = { htmlTag: "a" }; // link containers are not in the MVP
  assert.ok(has(validateDocument(e), "E-020", "nodes.a1c3e50.content.htmlTag"));
  const f = fresh();
  node(f, "a1c3e50").advanced = { position: "absolute" };
  assert.ok(has(validateDocument(f), "E-020", "nodes.a1c3e50.advanced.position"));
  const g = fresh();
  node(g, "2b7d4f1").content = {}; // required text missing
  assert.ok(has(validateDocument(g), "E-020", "nodes.2b7d4f1.content.text"));
});

test("V-020: a container takes padding/margin/width from style, not from advanced", () => {
  const d = fresh();
  node(d, "a1c3e50").advanced = { padding: { top: 1, right: 1, bottom: 1, left: 1 } };
  assert.ok(has(validateDocument(d), "E-020", "nodes.a1c3e50.advanced.padding"));
  const e = fresh();
  node(e, "2b7d4f1").advanced = { padding: { top: 1, right: 1, bottom: 1, left: 1 }, cssId: "hero", cssClasses: ["a", "b"], zIndex: 3 };
  assert.deepEqual(codes(validateDocument(e)), []);
});

test("V-021: string lengths and css id / class patterns", () => {
  const a = fresh();
  node(a, "9f2b6d8").content = { text: "x".repeat(81) };
  assert.ok(has(validateDocument(a), "E-021", "nodes.9f2b6d8.content.text"));
  const b = fresh();
  node(b, "2b7d4f1").content = { text: "x".repeat(2001) };
  assert.ok(has(validateDocument(b), "E-021", "nodes.2b7d4f1.content.text"));
  const c = fresh();
  node(c, "5e09a3c").content = { html: `<p>${"x".repeat(20001)}</p>` };
  assert.ok(has(validateDocument(c), "E-021", "nodes.5e09a3c.content.html"));
  const d = fresh();
  node(d, "9f2b6d8").content = { text: "x", link: { url: `https://example.com/${"a".repeat(2048)}` } };
  assert.ok(has(validateDocument(d), "E-021", "nodes.9f2b6d8.content.link.url"));
  const e = fresh();
  node(e, "a1c3e50").advanced = { cssId: "1bad", cssClasses: ["ok", "Bad", "a", "b", "c", "d"] };
  const re = validateDocument(e);
  assert.ok(has(re, "E-021", "nodes.a1c3e50.advanced.cssId"));
  assert.ok(has(re, "E-021", "nodes.a1c3e50.advanced.cssClasses"));
  assert.ok(has(re, "E-021", "nodes.a1c3e50.advanced.cssClasses[1]"));
  const f = fresh();
  at(f, "settings").title = "";
  assert.ok(has(validateDocument(f), "E-021", "settings.title"));
});

test("V-023: numbers must be finite with <= 4 decimals and units must be allowed", () => {
  const a = fresh();
  at(node(a, "a1c3e50"), "style").minHeight = { value: 70.12345, unit: "vh" };
  assert.ok(has(validateDocument(a), "E-023", "nodes.a1c3e50.style.minHeight.value"));
  const b = fresh();
  at(node(b, "a1c3e50"), "style").minHeight = { value: 70, unit: "pt" };
  assert.ok(has(validateDocument(b), "E-023", "nodes.a1c3e50.style.minHeight.unit"));
  const c = fresh();
  at(node(c, "a1c3e50"), "style").gap = { row: -1, column: 24 };
  assert.ok(has(validateDocument(c), "E-023", "nodes.a1c3e50.style.gap.row"));
  const d = fresh();
  at(node(d, "a1c3e50"), "style").gap = { row: "24", column: 24 };
  assert.ok(has(validateDocument(d), "E-023", "nodes.a1c3e50.style.gap.row"));
  const e = fresh();
  at(node(e, "a1c3e50"), "style").minHeight = { value: 70.1234, unit: "vh" };
  assert.equal(has(validateDocument(e), "E-023"), false);
});

test("V-031: only tablet, mobile and hidden; only keys marked R", () => {
  const a = fresh();
  node(a, "a1c3e50").responsive = { laptop: { style: {} } };
  assert.ok(has(validateDocument(a), "E-031", "responsive.laptop") || has(validateDocument(a), "E-031", "nodes.a1c3e50.responsive.laptop"));
  const b = fresh();
  node(b, "a1c3e50").responsive = { mobile: { style: { contentWidth: "full" } } }; // contentWidth is not R
  assert.ok(has(validateDocument(b), "E-031", "nodes.a1c3e50.responsive.mobile.style.contentWidth"));
  const c = fresh();
  node(c, "a1c3e50").responsive = { widescreen: {} };
  assert.ok(has(validateDocument(c), "E-031"));
  const d = fresh();
  node(d, "a1c3e50").responsive = { mobile: { style: { padding: { top: 8, right: 8, bottom: 8, left: 8 }, bogus: 1 } } };
  assert.ok(has(validateDocument(d), "E-020", "nodes.a1c3e50.responsive.mobile.style.bogus"));
});

test("CS-4: a row container without a mobile direction is E-032", () => {
  const d = fresh();
  at(node(d, "c4a8e21"), "responsive", "mobile", "style").direction = undefined;
  delete at(node(d, "c4a8e21"), "responsive", "mobile", "style").direction;
  const r = validateDocument(d);
  assert.ok(has(r, "E-032", "nodes.c4a8e21.responsive.mobile.style.direction"));
  assert.equal(r.ok, false);
  // A column container needs nothing.
  const e = fresh();
  assert.equal(has(validateDocument(e), "E-032"), false);
});

test("V-033: hiding a node on all three devices is an error", () => {
  const d = fresh();
  node(d, "2b7d4f1").responsive = { hidden: { desktop: true, tablet: true, mobile: true } };
  assert.ok(has(validateDocument(d), "E-033", "nodes.2b7d4f1.responsive.hidden"));
  const e = fresh();
  node(e, "2b7d4f1").responsive = { hidden: { mobile: true } };
  assert.deepEqual(codes(validateDocument(e)), []);
});

test("V-034: an override equal to the inherited value is a warning, not an error", () => {
  const d = fresh();
  node(d, "2b7d4f1").responsive = { mobile: { style: { align: "center" } } }; // base align is already center
  const r = validateDocument(d);
  assert.ok(has(r, "W-034", "nodes.2b7d4f1.responsive.mobile.style.align"));
  assert.equal(r.ok, true);
  assert.equal(r.warningCount, 1);
  assert.equal(r.doc?.nodes["2b7d4f1"]?.validation.status, "warning");
  // The mandatory mobile direction of a row container is never redundant.
  const e = fresh();
  at(node(e, "c4a8e21"), "responsive", "mobile", "style").direction = "row";
  assert.equal(has(validateDocument(e), "W-034", "nodes.c4a8e21.responsive.mobile.style.direction"), false);
});

test("CS-3: a heading with neither a colour token nor a literal is E-041", () => {
  const d = fresh();
  delete at(node(d, "2b7d4f1"), "tokens")["style.color"];
  const r = validateDocument(d);
  assert.ok(has(r, "E-041", "nodes.2b7d4f1.style.color"));
  assert.equal(has(r, "E-041", "nodes.2b7d4f1.style.typography"), false);
  assert.equal(r.doc?.nodes["2b7d4f1"]?.validation.status, "error");
  // A literal satisfies the rule (and raises the off-system warning W-044).
  at(node(d, "2b7d4f1"), "style").color = "#112233";
  const ok = validateDocument(d);
  assert.equal(ok.ok, true);
  assert.ok(has(ok, "W-044", "nodes.2b7d4f1.style.color"));
  // A literal that is in the palette does not warn.
  assert.equal(has(validateDocument(d, { palette: new Set(["#112233"]) }), "W-044"), false);
  // Typography is a G control too.
  const e = fresh();
  delete at(node(e, "2b7d4f1"), "tokens")["style.typography"];
  assert.ok(has(validateDocument(e), "E-041", "nodes.2b7d4f1.style.typography"));
});

test("CS-2: a token and a literal at the same path is E-042", () => {
  const d = fresh();
  at(node(d, "2b7d4f1"), "style").color = "#112233"; // token style.color is already set
  const r = validateDocument(d);
  assert.ok(has(r, "E-042", "style.color") || has(r, "E-042", "nodes.2b7d4f1.style.color"));
  assert.equal(r.ok, false);
  // Same rule for a responsive path.
  const e = fresh();
  node(e, "2b7d4f1").responsive = { mobile: { style: { typography: { fontSize: { value: 28, unit: "px" } } } } };
  at(node(e, "2b7d4f1"), "tokens")["responsive.mobile.style.typography"] = "type.h1";
  assert.ok(has(validateDocument(e), "E-042", "nodes.2b7d4f1.responsive.mobile.style.typography"));
});

test("T4: a responsive token override is allowed (h1 uses the h2 scale on mobile)", () => {
  const d = fresh();
  at(node(d, "2b7d4f1"), "tokens")["responsive.mobile.style.typography"] = "type.h3";
  assert.deepEqual(codes(validateDocument(d)), []);
});

test("V-043: tokens must exist in the design system and match the field kind", () => {
  const known = new Set(["color.primary", "color.text", "color.accent", "color.accentText", "color.background", "color.surface", "color.border",
    "type.h1", "type.h3", "type.lead", "type.body", "type.button"]);
  assert.deepEqual(codes(validateDocument(EXAMPLE_TREE_INPUT, { tokenIds: known })), []);
  const a = fresh();
  at(node(a, "2b7d4f1"), "tokens")["style.color"] = "color.missing";
  assert.ok(has(validateDocument(a, { tokenIds: known }), "E-043", "nodes.2b7d4f1.tokens.style.color"));
  assert.equal(has(validateDocument(a), "E-043"), false); // format-only without a design system
  const b = fresh();
  at(node(b, "2b7d4f1"), "tokens")["style.color"] = "type.h1"; // typography token on a colour field
  assert.ok(has(validateDocument(b), "E-043", "nodes.2b7d4f1.tokens.style.color"));
  const c = fresh();
  at(node(c, "2b7d4f1"), "tokens")["style.color"] = "not a token";
  assert.ok(has(validateDocument(c), "E-043"));
  const d = fresh();
  at(node(d, "2b7d4f1"), "tokens")["style.align"] = "color.primary"; // not a tokenable field
  assert.ok(has(validateDocument(d), "E-020", "nodes.2b7d4f1.tokens.style.align"));
  const e = fresh();
  at(node(e, "2b7d4f1"), "tokens")["style.nope"] = "color.primary";
  assert.ok(has(validateDocument(e), "E-020", "nodes.2b7d4f1.tokens.style.nope"));
  const f = fresh();
  at(f, "settings").bodyBackgroundToken = "color.background";
  assert.deepEqual(codes(validateDocument(f)), []);
  assert.ok(has(validateDocument(f, { tokenIds: new Set<string>() }), "E-043", "settings.bodyBackgroundToken"));
});

test("T5: a spacing token is allowed on padding and rejected on a colour path", () => {
  const d = fresh();
  delete at(node(d, "c4a8e21"), "style").padding;
  at(node(d, "c4a8e21"), "tokens")["style.padding"] = "space.section";
  assert.deepEqual(codes(validateDocument(d)), []);
  at(node(d, "c4a8e21"), "tokens")["style.background"] = "space.section";
  assert.ok(has(validateDocument(d), "E-043"));
});

test("V-045: font family must be in the Elementor font list", () => {
  const d = fresh();
  delete at(node(d, "2b7d4f1"), "tokens")["style.typography"];
  at(node(d, "2b7d4f1"), "style").typography = { fontFamily: "Comic Sans MS", fontWeight: 700 };
  assert.ok(has(validateDocument(d), "E-045", "nodes.2b7d4f1.style.typography.fontFamily"));
  at(node(d, "2b7d4f1"), "style").typography = { fontFamily: "Kanit", fontWeight: 700 };
  assert.deepEqual(codes(validateDocument(d)), []);
  at(node(d, "2b7d4f1"), "style").typography = { fontFamily: "Comic Sans MS" };
  assert.deepEqual(codes(validateDocument(d, { fonts: new Set(["Comic Sans MS"]) })), []);
});

test("V-050: dynamic tags, custom css and custom attributes are rejected", () => {
  const a = fresh();
  at(node(a, "2b7d4f1"), "style").custom_css = "selector{color:red}";
  assert.ok(has(validateDocument(a), "E-050", "nodes.2b7d4f1.style.custom_css"));
  const b = fresh();
  at(node(b, "2b7d4f1"), "content").__dynamic__ = { title: "[elementor-tag]" };
  assert.ok(has(validateDocument(b), "E-050", "nodes.2b7d4f1.content.__dynamic__"));
  const c = fresh();
  at(node(c, "9f2b6d8"), "content").link = { pageId: "cm4contact01", custom_attributes: "onclick|alert(1)" };
  assert.ok(has(validateDocument(c), "E-050", "nodes.9f2b6d8.content.link.custom_attributes"));
  const d = fresh();
  at(node(d, "9f2b6d8"), "content").link = { pageId: "cm4contact01", custom_attributes: "" };
  assert.equal(has(validateDocument(d), "E-050"), false);
  const e = fresh();
  at(node(e, "a1c3e50"), "advanced")._attributes = "x|y";
  assert.ok(has(validateDocument(e), "E-050", "nodes.a1c3e50.advanced._attributes"));
});

test("V-051: unsafe text is E-051 from the editor, W-051 from AI/import, E-052 at compile", () => {
  const d = fresh();
  at(node(d, "2b7d4f1"), "content").text = '<p onclick="x()">Hello</p>';
  const editor = validateDocument(d);
  assert.ok(has(editor, "E-051", "nodes.2b7d4f1.content.text"));
  assert.equal(editor.ok, false);
  const ai = validateDocument(d, { textMode: "ai" });
  assert.ok(has(ai, "W-051", "nodes.2b7d4f1.content.text"));
  assert.equal(ai.ok, true);
  assert.ok(has(validateDocument(d, { textMode: "import" }), "W-051"));
  assert.ok(has(validateDocument(d, { textMode: "compile" }), "E-052", "nodes.2b7d4f1.content.text"));
  // rich text: h2 is never allowed, script is never allowed.
  const e = fresh();
  at(node(e, "5e09a3c"), "content").html = "<h2>Title</h2><script>alert(1)</script>";
  assert.ok(has(validateDocument(e), "E-051", "nodes.5e09a3c.content.html"));
  // plain text (button): markup is not allowed.
  const f = fresh();
  at(node(f, "9f2b6d8"), "content").text = "<b>Go</b>";
  assert.ok(has(validateDocument(f), "E-051", "nodes.9f2b6d8.content.text"));
});

test("V-053: link schemes and page references", () => {
  const bad = ["javascript:alert(1)", "data:text/html,x", "vbscript:x", "//evil.example", "ftp://x.example", "JAVASCRIPT:alert(1)", "java\nscript:x"];
  for (const url of bad) {
    const d = fresh();
    at(node(d, "9f2b6d8"), "content").link = { url };
    assert.ok(has(validateDocument(d), "E-053", "nodes.9f2b6d8.content.link.url"), url);
  }
  for (const url of ["https://example.com/a", "http://example.com", "mailto:a@example.com", "tel:+66123456", "/contact", "#faq"]) {
    const d = fresh();
    at(node(d, "9f2b6d8"), "content").link = { url, newTab: true };
    assert.deepEqual(codes(validateDocument(d)), [], url);
  }
  const e = fresh();
  at(node(e, "9f2b6d8"), "content").link = { pageId: "bad id!" };
  assert.ok(has(validateDocument(e), "E-053", "nodes.9f2b6d8.content.link.pageId"));
  const f = fresh();
  at(node(f, "9f2b6d8"), "content").link = { url: "/a", pageId: "cm4contact01" };
  assert.ok(has(validateDocument(f), "E-020", "nodes.9f2b6d8.content.link"));
});

test("CS-11: an image without alt is E-071; decorative:true is accepted", () => {
  const withAssets = (assets: Rec): ValidateResult => {
    const d = fresh();
    attach(d, "a1c3e50", imageNode("1111111", "a1c3e50", assets));
    return validateDocument(d);
  };
  const noAlt = withAssets({ "content.image": { assetId: "asset1" } });
  assert.ok(has(noAlt, "E-071", "nodes.1111111.assets.content.image"));
  assert.equal(noAlt.ok, false);
  assert.ok(has(withAssets({ "content.image": { assetId: "asset1", alt: "   " } }), "E-071"));
  const okAlt = withAssets({ "content.image": { assetId: "asset1", alt: "ห้องรับแขก" } });
  assert.deepEqual(codes(okAlt), []);
  const deco = withAssets({ "content.image": { assetId: "asset1", decorative: true } });
  assert.deepEqual(codes(deco), []);
  assert.ok(has(withAssets({ "content.image": { assetId: "asset1", decorative: true, alt: "x" } }), "E-071"));
  assert.ok(has(withAssets({ "content.image": { assetId: "asset1", alt: "x".repeat(251) } }), "E-021"));
  // The container background image needs no alt.
  const d = fresh();
  at(node(d, "a1c3e50"), "assets")["style.backgroundImage"] = { assetId: "asset2" };
  assert.deepEqual(codes(validateDocument(d)), []);
});

test("V-070: asset references: required slot, existence, size, slot type", () => {
  const build = (assets: Rec): Rec => {
    const d = fresh();
    attach(d, "a1c3e50", imageNode("1111111", "a1c3e50", assets));
    return d;
  };
  assert.ok(has(validateDocument(build({})), "E-070", "nodes.1111111.assets.content.image"));
  const good = build({ "content.image": { assetId: "asset1", alt: "x" } });
  const lookup = new Map([["asset1", { bytes: 1000 }]]);
  assert.deepEqual(codes(validateDocument(good, { assets: lookup })), []);
  assert.ok(has(validateDocument(good, { assets: new Map() }), "E-070", "nodes.1111111.assets.content.image.assetId"));
  const big = new Map([["asset1", { bytes: 4 * 1024 * 1024 + 1 }]]);
  assert.ok(has(validateDocument(good, { assets: big }), "E-070"));
  const edge = new Map([["asset1", { bytes: 4 * 1024 * 1024 }]]);
  assert.equal(has(validateDocument(good, { assets: edge }), "E-070"), false);
  assert.ok(has(validateDocument(build({ "content.image": { assetId: "asset1", alt: "x" }, "content.caption": { assetId: "asset1" } })), "E-020", "nodes.1111111.assets.content.caption"));
  assert.ok(has(validateDocument(build({ "content.image": { assetId: "bad id", alt: "x" } })), "E-070"));
  // An asset slot never takes a literal.
  const lit = build({ "content.image": { assetId: "asset1", alt: "x" } });
  node(lit, "1111111").content = { image: "https://example.com/a.jpg" };
  assert.ok(has(validateDocument(lit), "E-020", "nodes.1111111.content.image"));
});

test("settings: slug and template", () => {
  const a = fresh();
  at(a, "settings").slug = "Bad Slug";
  assert.ok(has(validateDocument(a), "E-020", "settings.slug"));
  const b = fresh();
  at(b, "settings").template = "elementor_canvas";
  assert.deepEqual(codes(validateDocument(b)), []);
  at(b, "settings").template = "other";
  assert.ok(has(validateDocument(b), "E-020", "settings.template"));
});

test("node validation.status and issues are filled per node and capped at 50", () => {
  const d = fresh();
  const content = at(node(d, "a1c3e50"), "advanced");
  content.cssClasses = Array.from({ length: 80 }, () => "Bad");
  const r = validateDocument(d);
  const n = r.doc?.nodes.a1c3e50;
  assert.equal(n?.validation.status, "error");
  assert.equal(n?.validation.issues.length, 50);
  assert.equal(r.doc?.nodes["2b7d4f1"]?.validation.status, "ok");
});

test("a valid but erroneous document still returns a normalised doc with hashes", () => {
  const d = fresh();
  delete at(node(d, "2b7d4f1"), "tokens")["style.color"];
  const r = validateDocument(d);
  assert.equal(r.ok, false);
  assert.ok(r.doc);
  assert.match(r.doc.treeHash, /^sha256:[0-9a-f]{64}$/);
  assert.ok(isNodeId("2b7d4f1"));
});

test("hashes change only along the edited path after revalidation (CS-10 through the validator)", () => {
  const before = validateDocument(EXAMPLE_TREE_INPUT).doc;
  assert.ok(before);
  const d = fresh();
  at(node(d, "7f13c55"), "style").padding = { top: 40, right: 32, bottom: 32, left: 32 };
  const after = validateDocument(d).doc;
  assert.ok(after);
  assert.notEqual(after.nodes["7f13c55"]?.h, before.nodes["7f13c55"]?.h);
  for (const id of Object.keys(before.nodes)) {
    if (id !== "7f13c55") assert.equal(after.nodes[id]?.h, before.nodes[id]?.h, id);
  }
  assert.notEqual(after.treeHash, before.treeHash);
});

test("an icon name Elementor Free does not ship is E-020 (Font Awesome 5 names only)", () => {
  const good = fresh();
  assert.equal(has(validateDocument(good), "E-020"), false);
  const bad = fresh();
  at(node(bad, "6a9e2b0"), "content").icon = { value: "fas fa-shield-halved", library: "fa-solid" };
  assert.ok(has(validateDocument(bad), "E-020", "nodes.6a9e2b0.content.icon.value"));
  const wrongSet = fresh();
  at(node(wrongSet, "6a9e2b0"), "content").icon = { value: "far fa-bolt", library: "fa-regular" };
  assert.ok(has(validateDocument(wrongSet), "E-020", "nodes.6a9e2b0.content.icon.value"));
});

function videoNode(id: string, parentId: string, content: Rec, children: string[] = []): Rec {
  return { id, type: "video", parentId, children, content, style: {}, advanced: {}, responsive: {}, tokens: {}, assets: {} };
}

test("video node: a YouTube URL validates; bad or missing URL, bad aspect and children are errors", () => {
  const good = fresh();
  attach(good, "a1c3e50", videoNode("2222222", "a1c3e50", { youtubeUrl: "https://youtu.be/dQw4w9WgXcQ", aspect: "4:3" }));
  const ok = validateDocument(good);
  assert.deepEqual(ok.issues, []);
  assert.deepEqual(ok.doc?.nodes["2222222"]?.el, { elType: "widget", widgetType: "video" });

  const badUrl = fresh();
  attach(badUrl, "a1c3e50", videoNode("2222222", "a1c3e50", { youtubeUrl: "https://vimeo.com/12345678901" }));
  assert.ok(has(validateDocument(badUrl), "E-020", "nodes.2222222.content.youtubeUrl"));

  const missing = fresh();
  attach(missing, "a1c3e50", videoNode("2222222", "a1c3e50", {}));
  assert.ok(has(validateDocument(missing), "E-020", "nodes.2222222.content.youtubeUrl"));

  const badAspect = fresh();
  attach(badAspect, "a1c3e50", videoNode("2222222", "a1c3e50", { youtubeUrl: "https://youtu.be/dQw4w9WgXcQ", aspect: "21:9" }));
  assert.ok(has(validateDocument(badAspect), "E-020", "nodes.2222222.content.aspect"));

  const kids = fresh();
  attach(kids, "a1c3e50", videoNode("2222222", "a1c3e50", { youtubeUrl: "https://youtu.be/dQw4w9WgXcQ" }, ["3333333"]));
  attach(kids, "2222222", heading("3333333", "2222222"));
  assert.ok(has(validateDocument(kids), "E-011", "nodes.2222222.children"));
});
