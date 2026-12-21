import { test } from "node:test";
import assert from "node:assert/strict";
import { rowsToHtmlTable, rowsToTsv } from "./sheet";

test("tsv: tabs between cells, newline between rows, no BOM, no trailing newline", () => {
  const out = rowsToTsv([["a", "b"], ["c", ""]]);
  assert.equal(out, "a\tb\nc\t");
  assert.notEqual(out.charCodeAt(0), 0xfeff);
});

test("tsv: cells with tab, newline or quote are quoted with doubled quotes", () => {
  assert.equal(rowsToTsv([["a\tb", "x"]]), '"a\tb"\tx');
  assert.equal(rowsToTsv([["line1\nline2"]]), '"line1\nline2"');
  assert.equal(rowsToTsv([['say "hi"']]), '"say ""hi"""');
  assert.equal(rowsToTsv([["plain, comma"]]), "plain, comma");
});

test("tsv: multi-line Thai reply stays in one cell", () => {
  const out = rowsToTsv([["คะแนน", "บรรทัด 1\nบรรทัด 2"]]);
  assert.equal(out, 'คะแนน\t"บรรทัด 1\nบรรทัด 2"');
});

test("html: a table with td cells", () => {
  const out = rowsToHtmlTable([["a", "b"], ["c", "d"]]);
  assert.ok(out.startsWith("<table>") && out.endsWith("</table>"));
  assert.equal((out.match(/<td>/g) ?? []).length, 4);
  assert.equal((out.match(/<tr>/g) ?? []).length, 2);
  assert.notEqual(out.charCodeAt(0), 0xfeff);
});

test("html: text is escaped so a script cannot run", () => {
  const out = rowsToHtmlTable([['<script>alert("x")</script> & co']]);
  assert.ok(!out.includes("<script>"));
  assert.ok(out.includes("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; co"));
});

test("html: newlines become same-cell line breaks", () => {
  const out = rowsToHtmlTable([["a\nb\r\nc"]]);
  assert.equal(out, '<table><tr><td>a<br style="mso-data-placement:same-cell">b<br style="mso-data-placement:same-cell">c</td></tr></table>');
});

test("html: only the rows asked for are green", () => {
  const out = rowsToHtmlTable([["h"], ["ready"], ["todo"]], (r) => r[0] === "ready");
  assert.equal((out.match(/background-color/g) ?? []).length, 1);
  assert.ok(out.includes('<td style="background-color:#d9ead3">ready</td>'));
});
