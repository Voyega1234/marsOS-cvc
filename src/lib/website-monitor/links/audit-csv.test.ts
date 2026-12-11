import test from "node:test";
import assert from "node:assert/strict";
import { csvCell, csvLine, toCsv } from "./audit-csv";

test("plain text is left alone, quotes and commas are escaped", () => {
  assert.equal(csvCell("abc"), "abc");
  assert.equal(csvCell('say "hi", ok'), '"say ""hi"", ok"');
  assert.equal(csvCell("two\nlines"), '"two\nlines"');
});

test("a cell that starts with = + - @ gets a single quote", () => {
  for (const s of ["=1+1", "+1", "-1", "@SUM(A1)"]) assert.equal(csvCell(s), `'${s}`);
  assert.equal(csvCell("=HYPERLINK(\"x\",\"y\")"), `"'=HYPERLINK(""x"",""y"")"`);
});

test("numbers, booleans and empty values", () => {
  assert.equal(csvCell(-1), "-1");
  assert.equal(csvCell(0), "0");
  assert.equal(csvCell(null), "");
  assert.equal(csvCell(undefined), "");
  assert.equal(csvCell(true), "true");
  assert.equal(csvCell(NaN), "");
});

test("toCsv starts with a BOM and uses CRLF", () => {
  const out = toCsv(["a", "b"], [["x", 1], ["ไทย", null]]);
  assert.equal(out.charCodeAt(0), 0xfeff);
  assert.equal(out.slice(1), "a,b\r\nx,1\r\nไทย,\r\n");
  assert.equal(csvLine(["a", "b,c"]), 'a,"b,c"');
});
