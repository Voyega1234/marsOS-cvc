import test from "node:test";
import assert from "node:assert/strict";
import { ISSUES_CSV_HEADER, csvCell, csvLine, issueCsvRow, toCsv } from "./audit-csv";
import { AUDIT_RULE_BY_ID } from "./audit-types";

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

test("the issues export ends with the recommendation column", () => {
  assert.equal(ISSUES_CSV_HEADER[ISSUES_CSV_HEADER.length - 1], "แนะนำให้ทำ");
  const firstSeenAt = new Date("2026-12-01T00:00:00.000Z");
  const row = issueCsvRow({ level: "error", rule: "page_404", url: "https://example.com/a", detail: null, firstSeenAt });
  assert.equal(row.length, ISSUES_CSV_HEADER.length);
  assert.equal(row[2], AUDIT_RULE_BY_ID.page_404.title);
  assert.equal(row[5], "2026-12-01T00:00:00.000Z");
  assert.equal(row[row.length - 1], AUDIT_RULE_BY_ID.page_404.fix);
  const unknown = issueCsvRow({ level: "notice", rule: "nope", url: "https://example.com/b", detail: "x", firstSeenAt });
  assert.equal(unknown[2], "nope");
  assert.equal(unknown[unknown.length - 1], "");
});
