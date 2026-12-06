import { test } from "node:test";
import assert from "node:assert/strict";
import { figmaOutline } from "./figma-outline";
import { SOURCE_LIMITS } from "./types";

type J = Record<string, unknown>;
const wrap = (structure: unknown): J => ({ metadata: {}, designTokens: {}, structure, summary: {} });
const ok = (j: unknown) => {
  const r = figmaOutline(j);
  assert.equal(r.ok, true, r.ok ? "" : r.problem);
  if (!r.ok) throw new Error("unreachable");
  return r.value;
};
const lines = (j: unknown) => ok(j).text.split("\n");

test("refuses non-objects and files without a node tree", () => {
  assert.equal(figmaOutline(null).ok, false);
  assert.equal(figmaOutline("x").ok, false);
  assert.equal(figmaOutline([]).ok, false);
  assert.equal(figmaOutline({ metadata: {}, summary: {} }).ok, false);
  assert.equal(figmaOutline(wrap([])).ok, false);
});

test("frame line: size variants, layout variants, gap, fill, radius", () => {
  const l = lines(
    wrap([
      { type: "FRAME", name: "A", width: 1440, height: 820, layoutMode: "HORIZONTAL", itemSpacing: 24, fills: [{ type: "SOLID", color: { r: 1, g: 0, b: 0.5 } }], cornerRadius: 12, children: [{ type: "TEXT", characters: "x" }, { type: "TEXT", characters: "y" }] },
      { type: "FRAME", name: "B", size: { width: 100, height: 50 }, layout: { mode: "VERTICAL", gap: 8 }, backgroundColor: "#FFF", children: [{ type: "TEXT", text: "x" }, { type: "TEXT", text: "y" }] },
      { type: "FRAME", name: "C", absoluteBoundingBox: { width: 10, height: 20 }, fill: "#102030", gap: 4, children: [{ type: "TEXT", content: "x" }, { type: "TEXT", content: "y" }] },
    ]),
  );
  assert.equal(l[0], 'F "A" 1440x820 row gap24 bg#ff0080 r12');
  assert.ok(l.includes('F "B" 100x50 col gap8 bg#ffffff'));
  assert.ok(l.includes('F "C" 10x20 gap4 bg#102030'));
});

test("unknown parts are omitted", () => {
  const l = lines(wrap({ type: "FRAME", name: "Bare", children: [{ type: "TEXT", characters: "a" }, { type: "TEXT", characters: "b" }] }));
  assert.equal(l[0], 'F "Bare"');
});

test("text line: font variants and 200 char cap", () => {
  const l = lines(
    wrap({
      type: "FRAME",
      name: "P",
      children: [
        { type: "TEXT", characters: "Hello", fontSize: 48, fontWeight: 700, fontFamily: "Inter" },
        { type: "TEXT", characters: "Sub", style: { fontSize: 16, fontWeight: 400, fontFamily: "Prompt" } },
        { type: "TEXT", characters: "Typo", typography: { fontSize: 20, fontWeight: 500, fontName: { family: "Kanit" } } },
        { type: "TEXT", characters: "x".repeat(300), fontSize: 12 },
        { type: "TEXT", characters: "plain" },
      ],
    }),
  );
  assert.equal(l[1], '  T 48/700 "Hello"');
  assert.equal(l[2], '  T 16/400 "Sub"');
  assert.equal(l[3], '  T 20/500 "Typo"');
  assert.equal(l[4], `  T 12 "${"x".repeat(200)}"`);
  assert.equal(l[5], '  T "plain"');
  const v = ok(wrap({ type: "FRAME", children: [{ type: "TEXT", characters: "a", fontFamily: "Inter" }, { type: "TEXT", characters: "b", style: { fontFamily: "Inter" } }, { type: "TEXT", characters: "c", fontFamily: "Prompt" }] }));
  assert.deepEqual(v.fonts, ["Inter", "Prompt"]);
});

test("images", () => {
  const l = lines(
    wrap({
      type: "FRAME",
      name: "P",
      children: [
        { type: "IMAGE", name: "pic", width: 600, height: 400 },
        { type: "RECTANGLE", name: "photo", width: 10, height: 10, fills: [{ type: "IMAGE" }] },
      ],
    }),
  );
  assert.equal(l[1], '  I "pic" 600x400');
  assert.equal(l[2], '  I "photo" 10x10');
});

test("drops vector-like and invisible nodes, rectangles are not printed", () => {
  const t = ok(
    wrap({
      type: "FRAME",
      name: "P",
      children: [
        { type: "VECTOR", name: "v" },
        { type: "LINE" },
        { type: "BOOLEAN_OPERATION" },
        { type: "STAR" },
        { type: "POLYGON" },
        { type: "TEXT", characters: "hidden", visible: false },
        { type: "RECTANGLE", name: "plain-rect", fills: [{ type: "SOLID", color: "#000000" }] },
        { type: "ELLIPSE", name: "dot" },
        { type: "TEXT", characters: "shown" },
      ],
    }),
  ).text;
  assert.ok(!/plain-rect|hidden|"v"|dot/.test(t));
  assert.ok(t.includes('"shown"'));
});

test("first rectangle with a fill becomes the frame background", () => {
  const l = lines(
    wrap({
      type: "FRAME",
      name: "Hero",
      children: [
        { type: "RECTANGLE", fills: [{ type: "SOLID", color: { r: 0, g: 0, b: 1 } }] },
        { type: "TEXT", characters: "a" },
        { type: "TEXT", characters: "b" },
      ],
    }),
  );
  assert.equal(l[0], 'F "Hero" bg#0000ff');
  assert.equal(l.length >= 3, true);
});

test("a rectangle background stops a single-child frame from collapsing", () => {
  const l = lines(wrap({ type: "FRAME", name: "Card", children: [{ type: "ELLIPSE", fills: [{ color: "#112233" }] }, { type: "TEXT", characters: "x" }] }));
  assert.equal(l[0], 'F "Card" bg#112233');
  assert.equal(l[1], '  T "x"');
});

test("collapse: single-child group or frame without fill or text", () => {
  const l = lines(wrap({ type: "FRAME", name: "outer", children: [{ type: "GROUP", name: "g", children: [{ type: "TEXT", characters: "only" }] }] }));
  assert.deepEqual(l, ['T "only"']);
  // with a fill, it stays
  const l2 = lines(wrap({ type: "FRAME", name: "outer", fills: [{ color: "#ffffff" }], children: [{ type: "TEXT", characters: "only" }] }));
  assert.equal(l2[0], 'F "outer" bg#ffffff');
  // an instance is never collapsed
  const l3 = lines(wrap({ type: "INSTANCE", name: "btn", children: [{ type: "TEXT", characters: "Go" }] }));
  assert.equal(l3[0], 'F "btn"');
});

test("sections: children taller than 300 of the first frame with several frames", () => {
  const v = ok(
    wrap({
      type: "FRAME",
      name: "Page",
      width: 1440,
      height: 3000,
      children: [
        { type: "FRAME", name: "Header", height: 80, children: [{ type: "TEXT", characters: "a" }, { type: "TEXT", characters: "b" }] },
        { type: "FRAME", name: "Hero", height: 700, children: [{ type: "TEXT", characters: "a" }, { type: "TEXT", characters: "b" }] },
        { type: "FRAME", name: "Features", height: 500, children: [{ type: "TEXT", characters: "a" }, { type: "TEXT", characters: "b" }] },
      ],
    }),
  );
  assert.deepEqual(v.sections, ["Hero", "Features"]);
  const unknown = ok(
    wrap({
      type: "FRAME",
      children: [
        { type: "FRAME", name: "One", children: [{ type: "TEXT", characters: "a" }, { type: "TEXT", characters: "b" }] },
        { type: "FRAME", name: "Two", children: [{ type: "TEXT", characters: "a" }, { type: "TEXT", characters: "b" }] },
      ],
    }),
  );
  assert.deepEqual(unknown.sections, ["One", "Two"]);
});

test("colors: most used first, capped at 8, written as the last lines", () => {
  const kids: J[] = [];
  for (let i = 0; i < 10; i++) kids.push({ type: "FRAME", name: `f${i}`, backgroundColor: `#00000${i}`, children: [{ type: "TEXT", characters: "a", fontFamily: "Inter" }, { type: "TEXT", characters: "b" }] });
  kids.push({ type: "FRAME", name: "dup", backgroundColor: "#000003", children: [{ type: "TEXT", characters: "a" }, { type: "TEXT", characters: "b" }] });
  const v = ok(wrap({ type: "FRAME", name: "P", children: kids }));
  assert.equal(v.colors.length, 8);
  assert.equal(v.colors[0], "#000003");
  const l = v.text.split("\n");
  assert.ok(l[l.length - 2].startsWith("colors: #000003"));
  assert.equal(l[l.length - 1], "fonts: Inter");
});

test("node count cap and depth cap refuse the file", () => {
  const many = { type: "FRAME", children: Array.from({ length: SOURCE_LIMITS.figmaNodes + 1 }, () => ({ type: "TEXT", characters: "a" })) };
  assert.equal(figmaOutline(wrap(many)).ok, false);
  let deep: J = { type: "TEXT", characters: "leaf" };
  for (let i = 0; i < SOURCE_LIMITS.figmaDepth + 1; i++) deep = { type: "FRAME", children: [deep, { type: "TEXT", characters: "s" }] };
  assert.equal(figmaOutline(wrap(deep)).ok, false);
  let fine: J = { type: "TEXT", characters: "leaf" };
  for (let i = 0; i < SOURCE_LIMITS.figmaDepth - 1; i++) fine = { type: "FRAME", children: [fine, { type: "TEXT", characters: "s" }] };
  assert.equal(figmaOutline(wrap(fine)).ok, true);
});

test("character cap cuts the deepest levels first", () => {
  const sections = Array.from({ length: 40 }, (_, s) => ({
    type: "FRAME",
    name: `Section ${s}`,
    height: 500,
    children: [
      { type: "FRAME", name: "inner", children: Array.from({ length: 8 }, (_, i) => ({ type: "TEXT", characters: `line ${i} ${"w".repeat(60)}` })) },
      { type: "TEXT", characters: "x" },
    ],
  }));
  const v = ok(wrap({ type: "FRAME", name: "Page", children: sections }));
  assert.equal(v.truncated, true);
  assert.ok(v.text.length <= SOURCE_LIMITS.figmaChars);
  assert.ok(v.text.includes('F "Page"'));
  assert.ok(!v.text.includes("line 0"));
  assert.ok(v.text.includes("colors:") || v.text.includes("Section 0"));
});

test("a small tree is not truncated; a single object root works", () => {
  const v = ok(wrap({ type: "FRAME", name: "P", children: [{ type: "TEXT", characters: "a" }, { type: "TEXT", characters: "b" }] }));
  assert.equal(v.truncated, false);
  assert.equal(v.nodeCount, 3);
});

test("styles-based exporter: size.w/h, styles.layout, styles.bg rgb(), styles.text, styles.radius", () => {
  const v = ok(
    wrap({
      type: "FRAME",
      name: "Page",
      size: { w: 1900, h: 900 },
      styles: { layout: { direction: "column", gap: 16 }, bg: "rgb(255, 128, 0)", radius: 8 },
      children: [
        { type: "TEXT", name: "", size: { w: 300, h: 20 }, content: "Hello", styles: { bg: "rgb(0, 0, 0)", text: { family: "Noto Sans", size: 14, weight: "500" } } },
        { type: "FRAME", name: "Row", size: { w: 100, h: 40 }, styles: { layout: { direction: "row", gap: 0 }, bg: "rgba(0, 0, 0, 0)" }, children: [{ type: "TEXT", content: "a" }, { type: "TEXT", content: "b" }] },
      ],
    }),
  );
  const l = v.text.split("\n");
  assert.equal(l[0], 'F "Page" 1900x900 col gap16 bg#ff8000 r8');
  assert.equal(l[1], '  T 14/500 "Hello"');
  assert.equal(l[2], '  F "Row" 100x40 row');
  assert.deepEqual(v.colors, ["#ff8000"]);
  assert.deepEqual(v.fonts, ["Noto Sans"]);
});
