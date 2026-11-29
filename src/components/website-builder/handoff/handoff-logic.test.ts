import test from "node:test";
import assert from "node:assert/strict";
import type { FigmaChangeDto, FigmaNodeChangesDto } from "@/lib/website-builder/interchange-types";
import {
  MAX_STITCH_HTML_BYTES, acceptFlaggedIds, applyCount, asColor, byteLength, checkFileSize, checkHtmlText, checkTextLength,
  figmaWarnings, formatValue, groupIssues, issueText, nodeTypeLabel, parseEditsFile, selectableChangeIds, showCurrent,
  rootSections, stitchApplyErrorText, stitchPosition,
} from "./handoff-logic";

function change(id: string, status: FigmaChangeDto["status"], selectable: boolean): FigmaChangeDto {
  return {
    id, kind: "prop", status, reason: "X", reasonText: "x", bp: "desktop", prop: "text",
    before: "a", after: "b", current: "a", flagged: status !== "accept", selectable, note: null,
  };
}

const nodes: FigmaNodeChangesDto[] = [
  { nodeId: "n1", label: "heading: A", changes: [change("n1|d|text", "accept", false), change("n1|d|color", "flag", true)] },
  { nodeId: "n2", label: "text: B", changes: [change("n2|d|text", "conflict", true), change("n2|d|gap", "flag", true)] },
  { nodeId: null, label: "new", changes: [change("add1", "flag", false)] },
];

test("formatValue: strings, numbers, null, empty", () => {
  assert.equal(formatValue("hello"), "hello");
  assert.equal(formatValue(12), "12");
  assert.equal(formatValue(null), "ไม่มีค่า");
  assert.equal(formatValue(undefined), "-");
  assert.equal(formatValue(""), "(ว่าง)");
  assert.equal(formatValue(true), "true");
});

test("formatValue: objects as short JSON, capped at 80 chars", () => {
  assert.equal(formatValue({ a: 1 }), '{"a":1}');
  const long = formatValue({ text: "x".repeat(200) });
  assert.equal(long.length, 80);
  assert.ok(long.endsWith("…"));
  assert.equal(formatValue("y".repeat(100)).length, 80);
});

test("asColor accepts hex / rgb and rejects anything else", () => {
  assert.equal(asColor("#fff"), "#fff");
  assert.equal(asColor("#1A2B3C"), "#1A2B3C");
  assert.equal(asColor("rgb(1, 2, 3)"), "rgb(1, 2, 3)");
  assert.equal(asColor("red"), null);
  assert.equal(asColor("url(javascript:alert(1))"), null);
  assert.equal(asColor("#12"), null);
  assert.equal(asColor(5), null);
});

test("showCurrent only when the page value differs from before and after", () => {
  assert.equal(showCurrent({ before: "a", after: "b", current: "a" }), false);
  assert.equal(showCurrent({ before: "a", after: "b", current: "b" }), false);
  assert.equal(showCurrent({ before: "a", after: "b", current: "c" }), true);
  assert.equal(showCurrent({ before: { x: 1 }, after: { x: 2 }, current: { x: 1 } }), false);
});

test("selectableChangeIds lists flag and conflict boxes only", () => {
  assert.deepEqual(selectableChangeIds(nodes), ["n1|d|color", "n2|d|text", "n2|d|gap"]);
});

test("acceptFlaggedIds keeps preview order and drops unknown or non-selectable ids", () => {
  const ticked = new Set(["n2|d|gap", "n1|d|color", "ghost", "n1|d|text", "add1"]);
  assert.deepEqual(acceptFlaggedIds(nodes, ticked), ["n1|d|color", "n2|d|gap"]);
  assert.deepEqual(acceptFlaggedIds(nodes, new Set()), []);
});

test("applyCount = accept + ticked selectable", () => {
  assert.equal(applyCount(nodes, new Set()), 1);
  assert.equal(applyCount(nodes, new Set(["n1|d|color", "n2|d|text"])), 3);
  assert.equal(applyCount(nodes, new Set(["add1", "ghost", "n1|d|text"])), 1);
});

test("figmaWarnings", () => {
  assert.deepEqual(figmaWarnings({ revisionChanged: false, treeChanged: false, pageChanged: false, baseRevision: 3, currentRevision: 3 }), []);
  const w = figmaWarnings({ revisionChanged: true, treeChanged: true, pageChanged: true, baseRevision: 3, currentRevision: 5 });
  assert.equal(w.length, 2);
  assert.ok(w[0].includes("3") && w[0].includes("5"));
  assert.equal(figmaWarnings({ revisionChanged: false, treeChanged: null, pageChanged: true, baseRevision: 1, currentRevision: 1 }).length, 1);
});

test("stitchPosition: end, before a root, unknown root", () => {
  const roots = ["a", "b", "c"];
  assert.deepEqual(stitchPosition(roots, "end"), { parentId: null, index: 3 });
  assert.deepEqual(stitchPosition(roots, "b"), { parentId: null, index: 1 });
  assert.deepEqual(stitchPosition(roots, "a"), { parentId: null, index: 0 });
  assert.deepEqual(stitchPosition(roots, "gone"), { parentId: null, index: 3 });
  assert.deepEqual(stitchPosition([], "end"), { parentId: null, index: 0 });
});

test("byteLength counts UTF-8 bytes", () => {
  assert.equal(byteLength("abc"), 3);
  assert.equal(byteLength("สวัสดี"), 18);
  assert.equal(byteLength("😀"), 4);
  assert.equal(byteLength("é"), 2);
});

test("file size checks", () => {
  assert.equal(checkFileSize(10, 100, "x").ok, true);
  assert.equal(checkFileSize(0, 100, "x").ok, false);
  assert.equal(checkFileSize(101, 100, "x").ok, false);
  assert.equal(checkHtmlText("   ").ok, false);
  assert.equal(checkHtmlText("<p>hi</p>").ok, true);
  assert.equal(checkHtmlText("a".repeat(MAX_STITCH_HTML_BYTES + 1)).ok, false);
  assert.equal(checkTextLength("abc", 5, "DESIGN.md").ok, true);
  assert.equal(checkTextLength("abcdef", 5, "DESIGN.md").ok, false);
});

test("parseEditsFile: Thai error on bad JSON, accepts objects only", () => {
  const bad = parseEditsFile("{nope");
  assert.equal(bad.ok, false);
  if (!bad.ok) assert.ok(bad.message.includes("JSON"));
  assert.equal(parseEditsFile("[1,2]").ok, false);
  assert.equal(parseEditsFile("null").ok, false);
  const good = parseEditsFile('{"format":"x"}');
  assert.equal(good.ok, true);
  if (good.ok) assert.equal(good.value.format, "x");
});

test("groupIssues orders error, warning, info and keeps unknown last", () => {
  const g = groupIssues([
    { severity: "info", n: 1 }, { severity: "error", n: 2 }, { severity: "warning", n: 3 }, { severity: "odd", n: 4 }, { severity: "error", n: 5 },
  ]);
  assert.deepEqual(g.map((x) => x.severity), ["error", "warning", "info", "odd"]);
  assert.equal(g[0].items.length, 2);
});

test("labels and error texts", () => {
  assert.equal(nodeTypeLabel("heading"), "หัวข้อ");
  assert.equal(nodeTypeLabel("weird"), "weird");
  assert.ok(issueText("IMAGE_NEEDS_UPLOAD"));
  assert.equal(issueText("NOPE"), null);
  assert.ok(stitchApplyErrorText("PENDING_IMAGES", "x").includes("ตัดรูป"));
  assert.equal(stitchApplyErrorText("OTHER", "fallback"), "fallback");
});

test("rootSections labels roots with a text excerpt from the first descendant", () => {
  const doc = {
    roots: ["a", "b", "ghost"],
    nodes: {
      a: { type: "container", content: {}, children: ["h"] },
      h: { type: "heading", content: { text: "<b>ยินดีต้อนรับ</b>" }, children: [] },
      b: { type: "container", content: {}, children: [] },
    },
  };
  const s = rootSections(doc);
  assert.equal(s.length, 2);
  assert.equal(s[0].label, "1. กล่อง: ยินดีต้อนรับ");
  assert.equal(s[1].label, "2. กล่อง");
});
