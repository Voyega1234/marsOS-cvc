import { test } from "node:test";
import assert from "node:assert/strict";
import { buildDocx, buildZip } from "../profile-import/test-zip";
import { parseDocxStructure, docStructureToText } from "./docx-structure";
import { SOURCE_LIMITS } from "./types";

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const doc = (body: string) => `<?xml version="1.0"?><w:document ${W}><w:body>${body}</w:body></w:document>`;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const p = (text: string, style?: string, extraPPr = "") =>
  `<w:p>${style || extraPPr ? `<w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ""}${extraPPr}</w:pPr>` : ""}<w:r><w:t xml:space="preserve">${esc(text)}</w:t></w:r></w:p>`;
const li = (text: string, numId: number, ilvl = 0) => p(text, undefined, `<w:numPr><w:ilvl w:val="${ilvl}"/><w:numId w:val="${numId}"/></w:numPr>`);
const tc = (inner: string, span = 0) => `<w:tc><w:tcPr>${span ? `<w:gridSpan w:val="${span}"/>` : ""}</w:tcPr>${inner}</w:tc>`;
const tr = (...cells: string[]) => `<w:tr>${cells.join("")}</w:tr>`;
const tbl = (...rows: string[]) => `<w:tbl><w:tblPr/>${rows.join("")}</w:tbl>`;
const raw = (xml: string, numbering?: string) =>
  buildZip([
    { name: "word/document.xml", data: xml },
    ...(numbering ? [{ name: "word/numbering.xml", data: numbering }] : []),
  ]);

const NUMBERING = `<w:numbering ${W}>
<w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl><w:lvl w:ilvl="1"><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum>
<w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl><w:lvl w:ilvl="1"><w:numFmt w:val="lowerLetter"/></w:lvl></w:abstractNum>
<w:num w:numId="5"><w:abstractNumId w:val="0"/></w:num>
<w:num w:numId="6"><w:abstractNumId w:val="1"/></w:num>
</w:numbering>`;

test("headings, levels, Title and a pre-heading section", async () => {
  const bytes = buildDocx([
    { text: "Intro text" },
    { text: "Main title", style: "Title" },
    { text: "First", style: "Heading1" },
    { text: "Body one" },
    { text: "Sub", style: "heading 2" },
    { text: "Deep", style: "HEADING3" },
  ]);
  const d = await parseDocxStructure(bytes);
  assert.deepEqual(d.sections.map((s) => [s.ref, s.heading, s.level]), [
    ["S1", "", 0],
    ["S2", "Main title", 1],
    ["S3", "First", 1],
    ["S4", "Sub", 2],
    ["S5", "Deep", 3],
  ]);
  assert.deepEqual(d.sections[0].blocks, [{ t: "para", text: "Intro text" }]);
  assert.deepEqual(d.sections[2].blocks, [
    { t: "heading", level: 1, text: "First" },
    { t: "para", text: "Body one" },
  ]);
  assert.equal(d.blockCount, 6);
  assert.equal(d.truncated, false);
});

test("no pre-heading section when the document starts with a heading", async () => {
  const d = await parseDocxStructure(buildDocx([{ text: "A", style: "Heading1" }]));
  assert.equal(d.sections.length, 1);
  assert.equal(d.sections[0].ref, "S1");
});

test("lists with numbering.xml: bullet, numbered, levels, merged", async () => {
  const xml = doc(p("H", "Heading1") + li("a", 5) + li("b", 5, 1) + p("break") + li("one", 6) + li("two", 6) + li("two-a", 6, 1));
  const d = await parseDocxStructure(raw(xml, NUMBERING));
  const blocks = d.sections[0].blocks;
  assert.deepEqual(blocks[1], { t: "list", ordered: false, items: [{ level: 0, text: "a" }, { level: 1, text: "b" }] });
  assert.equal(blocks[2].t, "para");
  assert.deepEqual(blocks[3], {
    t: "list",
    ordered: true,
    items: [{ level: 0, text: "one" }, { level: 0, text: "two" }, { level: 1, text: "two-a" }],
  });
});

test("lists without numbering.xml are unordered", async () => {
  const d = await parseDocxStructure(raw(doc(li("x", 9) + li("y", 9))));
  assert.deepEqual(d.sections[0].blocks, [{ t: "list", ordered: false, items: [{ level: 0, text: "x" }, { level: 0, text: "y" }] }]);
});

test("tables: rows, multi-paragraph cells, gridSpan, nested tables", async () => {
  const nested = tbl(tr(tc(p("n1")), tc(p("n2"))));
  const xml = doc(
    tbl(
      tr(tc(p("Name")), tc(p("Value"))),
      tr(tc(p("line1") + p("line2")), tc(p("v"))),
      tr(tc(p("merged"), 2)),
      tr(tc(p("outer") + nested), tc(p("z"))),
    ) + p("after"),
  );
  const d = await parseDocxStructure(raw(xml));
  const t = d.sections[0].blocks[0];
  assert.equal(t.t, "table");
  if (t.t !== "table") return;
  assert.deepEqual(t.rows, [["Name", "Value"], ["line1 / line2", "v"], ["merged"], ["outer / n1 / n2", "z"]]);
  assert.equal(d.tableCount, 1);
  assert.deepEqual(d.sections[0].blocks[1], { t: "para", text: "after" });
});

test("table caps: rows and cells", async () => {
  const wide = tr(...Array.from({ length: 20 }, (_, i) => tc(p(`c${i}`))));
  const xml = doc(tbl(...Array.from({ length: 250 }, () => wide)));
  const d = await parseDocxStructure(raw(xml));
  const t = d.sections[0].blocks[0];
  if (t.t !== "table") throw new Error("expected table");
  assert.equal(t.rows.length, 200);
  assert.equal(t.rows[0].length, 12);
});

test("entities, tabs, breaks, hyperlinks, collapsed whitespace", async () => {
  const xml = doc(
    `<w:p><w:r><w:t>Tom &amp; Jerry</w:t></w:r><w:r><w:tab/></w:r><w:r><w:t>a</w:t><w:br/><w:t>b</w:t></w:r>` +
      `<w:hyperlink r:id="x"><w:r><w:t xml:space="preserve">  link   text </w:t></w:r></w:hyperlink></w:p>`,
  );
  const d = await parseDocxStructure(raw(xml));
  assert.deepEqual(d.sections[0].blocks, [{ t: "para", text: "Tom & Jerry a b link text" }]);
});

test("deleted text skipped, inserted text kept", async () => {
  const xml = doc(
    `<w:p><w:r><w:t>keep </w:t></w:r><w:del w:id="1"><w:r><w:t>gone</w:t></w:r></w:del><w:ins w:id="2"><w:r><w:t>added</w:t></w:r></w:ins></w:p>`,
  );
  const d = await parseDocxStructure(raw(xml));
  assert.deepEqual(d.sections[0].blocks, [{ t: "para", text: "keep added" }]);
});

test("paragraph length is capped at 2000 chars", async () => {
  const d = await parseDocxStructure(buildDocx([{ text: "x".repeat(5000) }]));
  assert.equal((d.sections[0].blocks[0] as { text: string }).text.length, 2000);
});

test("truncation by block count and by text size", async () => {
  const many = await parseDocxStructure(buildDocx(Array.from({ length: 2500 }, (_, i) => ({ text: `p${i}` }))));
  assert.equal(many.truncated, true);
  assert.equal(many.blockCount, 2000);

  const big = await parseDocxStructure(buildDocx(Array.from({ length: 40 }, () => ({ text: "y".repeat(1900) }))));
  assert.equal(big.truncated, true);
  assert.ok(big.blockCount < 40);
});

test("not a Word document", async () => {
  await assert.rejects(parseDocxStructure(buildZip([{ name: "other.xml", data: "<a/>" }])), /not a Word document/);
});

test("docStructureToText renders an exact outline", async () => {
  const xml = doc(
    p("Preface line") +
      p("Products", "Heading1") +
      p("We sell things.") +
      li("alpha", 5) +
      li("beta", 5, 1) +
      p("Steps:") +
      li("first", 6) +
      li("second", 6) +
      tbl(tr(tc(p("Model")), tc(p("Price"))), tr(tc(p("A")), tc(p("10")))) +
      p("Contact", "Heading2") +
      p("Call us."),
  );
  const d = await parseDocxStructure(raw(xml, NUMBERING));
  const expected = [
    "## [S1]",
    "Preface line",
    "## [S2] Products",
    "We sell things.",
    "- alpha",
    "  - beta",
    "Steps:",
    "1. first",
    "2. second",
    "| Model | Price |",
    "| A | 10 |",
    "## [S3] Contact",
    "Call us.",
  ].join("\n");
  assert.equal(docStructureToText(d), expected);
});

test("docStructureToText cuts on a line boundary", async () => {
  const d = await parseDocxStructure(buildDocx([{ text: "H", style: "Heading1" }, { text: "aaaa" }, { text: "bbbb" }]));
  assert.equal(docStructureToText(d, 17), "## [S1] H\naaaa");
  assert.ok(docStructureToText(d).length <= SOURCE_LIMITS.docChars);
});
