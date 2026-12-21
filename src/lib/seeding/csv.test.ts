import { test } from "node:test";
import assert from "node:assert/strict";
import { guardCell, postsToCsv } from "./csv";
import type { PostDTO } from "./types";

function post(over: Partial<PostDTO> = {}): PostDTO {
  return {
    id: "p1",
    url: "https://pantip.com/topic/1",
    platform: "pantip",
    kind: "post",
    answerable: true,
    title: "หัวข้อ",
    description: null,
    domain: "pantip.com",
    commentHint: 20,
    selected: true,
    workStatus: "todo",
    assignee: null,
    note: null,
    ranks: [
      { searchId: "s1", keyword: "ครีมกันแดด", rank: 4 },
      { searchId: "s2", keyword: "sunscreen", rank: 2 },
    ],
    ...over,
  };
}

test("starts with a BOM and uses CRLF", () => {
  const out = postsToCsv([post()]);
  assert.equal(out.charCodeAt(0), 0xfeff);
  const lines = out.slice(1).split("\r\n");
  assert.equal(lines.length, 3);
  assert.equal(lines[2], "");
});

test("every cell is quoted and the row has the agreed columns", () => {
  const out = postsToCsv([post()]);
  const row = out.slice(1).split("\r\n")[1];
  assert.equal(row, '"2","ครีมกันแดด (#4) | sunscreen (#2)","Pantip","หัวข้อ","https://pantip.com/topic/1","20","","ยังไม่ทำ",""');
  const head = out.slice(1).split("\r\n")[0];
  assert.ok(head.startsWith('"อันดับดีสุด","Keyword","Platform"'));
  assert.equal(head.split('","').length, 9);
});

test("quotes are doubled and newlines stay inside the cell", () => {
  const out = postsToCsv([post({ title: 'say "hi"\nline2', note: "a,b" })]);
  assert.ok(out.includes('"say ""hi""\nline2"'));
  assert.ok(out.includes('"a,b"'));
});

test("formula guard on text cells", () => {
  for (const v of ["=1+1", "+1", "-1", "@SUM(A1)", "  =cmd", "\tx", "\rx"]) assert.equal(guardCell(v), "'" + v, JSON.stringify(v));
  for (const v of ["hello", "", "1=1", "ครีม"]) assert.equal(guardCell(v), v);
  const out = postsToCsv([post({ title: "=HYPERLINK(\"x\")", assignee: "@bob", note: "-1" })]);
  assert.ok(out.includes("\"'=HYPERLINK(\"\"x\"\")\""));
  assert.ok(out.includes('"\'@bob"'));
  assert.ok(out.includes('"\'-1"'));
});

test("posts without rank or count leave those cells empty", () => {
  const out = postsToCsv([post({ ranks: [], commentHint: null })]);
  assert.ok(out.includes('"","","Pantip"'));
  assert.ok(out.includes('"https://pantip.com/topic/1","","",'));
});

test("no posts gives only the header", () => {
  assert.equal(postsToCsv([]).slice(1).split("\r\n").length, 2);
});
