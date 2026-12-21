import { test } from "node:test";
import assert from "node:assert/strict";
import { exportRows as exportRowsOf, guardCell, postsToCsv, rowsToCsv, STATUS_CELL } from "./csv";
import { makePost as post } from "./test-post";
import type { MentionEntry } from "./types";

const COLS = 15;
const exportRows = (posts: Parameters<typeof exportRowsOf>[0], origin = "") => exportRowsOf(posts, origin);
const entry = (over: Partial<MentionEntry> & { name: string }): MentionEntry => ({ count: 0, people: 0, inPost: false, signals: [], sample: null, ...over });

test("starts with a BOM and uses CRLF", () => {
  const out = postsToCsv([post()]);
  assert.equal(out.charCodeAt(0), 0xfeff);
  const lines = out.slice(1).split("\r\n");
  assert.equal(lines.length, 3);
  assert.equal(lines[2], "");
});

test("header has the 15 agreed columns in order", () => {
  const head = exportRows([])[0];
  assert.deepEqual(head, [
    "คะแนน", "อันดับดีสุด", "Keyword", "Platform", "หัวข้อ", "ลิงก์", "จำนวนคน comment", "คู่แข่งที่ถูกพูดถึง",
    "น่าจะมี seeding", "ข้อความที่จะใช้ตอบ", "ลิงก์รูป", "ผู้รับผิดชอบ", "สถานะ", "หมายเหตุ", "ลิงก์เว็บเราในคำตอบ",
  ]);
  assert.equal(exportRows([post()])[1].length, COLS);
});

test("a plain post fills the columns", () => {
  const row = exportRows([post()], "https://app.test")[1];
  assert.deepEqual(row, [
    "55 (เบื้องต้น)", "2", "ครีมกันแดด (#4) | sunscreen (#2)", "Pantip", "หัวข้อ", "https://pantip.com/topic/1", "~20", "", "", "", "", "", "ยังไม่ทำ", "", "",
  ]);
});

test("score: number, provisional marker, empty when not answerable", () => {
  assert.equal(exportRows([post({ scoreProvisional: false, score: 80 })])[1][0], "80");
  assert.equal(exportRows([post({ scoreProvisional: true, score: 0 })])[1][0], "0 (เบื้องต้น)");
  assert.equal(exportRows([post({ answerable: false, score: 70 })])[1][0], "");
});

test("people: read count wins, else ~hint, else empty", () => {
  assert.equal(exportRows([post({ commentReadAt: "2026-12-21T00:00:00Z", commenters: 7, commentHint: 20 })])[1][6], "7");
  assert.equal(exportRows([post({ commentReadAt: "2026-12-21T00:00:00Z", commenters: 0, commentHint: 20 })])[1][6], "0");
  assert.equal(exportRows([post({ commentReadAt: null, commenters: 7, commentHint: 20 })])[1][6], "~20");
  assert.equal(exportRows([post({ commentHint: null })])[1][6], "");
});

test("competitors with counts, 'in post' and signals", () => {
  const row = exportRows([
    post({
      mentions: {
        own: null,
        competitors: [
          entry({ name: "Anessa", count: 3, people: 2, signals: ["promo", "repeat"] }),
          entry({ name: "Biore", count: 0, inPost: true }),
          entry({ name: "Skin", count: 1, people: 1, signals: ["cross"] }),
        ],
      },
    }),
  ])[1];
  assert.equal(row[7], "Anessa (3) | Biore (ในโพสต์) | Skin (1)");
  assert.equal(row[8], "Anessa: มีลิงก์หรือช่องทางขาย, คนเดิมพูดถึงซ้ำในโพสต์นี้ | Skin: คนเดิมพูดถึงในโพสต์อื่นด้วย");
});

test("the reply of a chosen post is the final text when set, else the suggestion", () => {
  const ready = { workStatus: "ready" as const };
  assert.equal(exportRows([post({ ...ready, finalReply: "final", suggestedReply: "sug" })])[1][9], "final");
  assert.equal(exportRows([post({ ...ready, finalReply: "   ", suggestedReply: "sug" })])[1][9], "sug");
  assert.equal(exportRows([post({ ...ready, finalReply: null, suggestedReply: null })])[1][9], "");
  assert.equal(exportRows([post({ workStatus: "done", finalReply: "final" })])[1][9], "final");
});

test("the page of our website that stands in the reply is the last column", () => {
  assert.equal(exportRows([post({ workStatus: "ready", replyLink: "https://example.com/a" })])[1][14], "https://example.com/a");
  assert.equal(exportRows([post({ workStatus: "ready" })])[1][14], "");
});

test("image link uses the origin; empty without an image", () => {
  assert.equal(exportRows([post({ workStatus: "ready", imageId: "img1" })], "https://app.test")[1][10], "https://app.test/api/seeding/images/img1");
  assert.equal(exportRows([post({ workStatus: "ready" })], "https://app.test")[1][10], "");
});

test("a post the team has not chosen shows no reply, no picture and no link of ours", () => {
  for (const workStatus of ["todo", "doing", "skip"] as const) {
    const row = exportRows([post({ workStatus, finalReply: "f", suggestedReply: "s", imageId: "img1", replyLink: "https://example.com/a" })], "https://app.test")[1];
    assert.deepEqual([row[9], row[10], row[14]], ["", "", ""], workStatus);
  }
  assert.equal(exportRows([post({ workStatus: "ready" })])[1][STATUS_CELL], "พร้อมตอบ");
});

test("quotes are doubled and newlines (multi-line replies) stay inside the cell", () => {
  const out = postsToCsv([post({ title: 'say "hi"\nline2', note: "a,b", workStatus: "ready", finalReply: "บรรทัด 1\r\nบรรทัด 2" })]);
  assert.ok(out.includes('"say ""hi""\nline2"'));
  assert.ok(out.includes('"a,b"'));
  assert.ok(out.includes('"บรรทัด 1\r\nบรรทัด 2"'));
});

test("every cell is quoted", () => {
  const row = rowsToCsv([["a", "b,c"], ["", "x"]]).slice(1).split("\r\n");
  assert.deepEqual(row.slice(0, 2), ['"a","b,c"', '"","x"']);
});

test("formula guard on text cells, in rows and in the CSV", () => {
  for (const v of ["=1+1", "+1", "-1", "@SUM(A1)", "  =cmd", "\tx", "\rx"]) assert.equal(guardCell(v), "'" + v, JSON.stringify(v));
  for (const v of ["hello", "", "1=1", "ครีม"]) assert.equal(guardCell(v), v);
  const p = post({ title: '=HYPERLINK("x")', assignee: "@bob", note: "-1", workStatus: "ready", finalReply: "=cmd|' /C calc'!A0", ranks: [{ searchId: "s", keyword: "=kw", rank: 1 }] });
  const row = exportRows([p])[1];
  assert.equal(row[2], "'=kw (#1)");
  assert.equal(row[4], "'=HYPERLINK(\"x\")");
  assert.equal(row[9], "'=cmd|' /C calc'!A0");
  assert.equal(row[11], "'@bob");
  assert.equal(row[13], "'-1");
  const out = postsToCsv([p]);
  assert.ok(out.includes('"\'@bob"'));
});

test("competitor names and signal text are guarded", () => {
  const row = exportRows([post({ mentions: { own: null, competitors: [entry({ name: "=evil", count: 1, signals: ["promo"] })] } })])[1];
  assert.equal(row[7], "'=evil (1)");
  assert.ok(row[8].startsWith("'=evil"));
});

test("posts without rank or count leave those cells empty", () => {
  const row = exportRows([post({ ranks: [], commentHint: null })])[1];
  assert.equal(row[1], "");
  assert.equal(row[2], "");
  assert.equal(row[6], "");
});

test("no posts gives only the header", () => {
  assert.equal(postsToCsv([]).slice(1).split("\r\n").length, 2);
  assert.equal(exportRows([]).length, 1);
});

test("postsToCsv equals rowsToCsv(exportRows)", () => {
  const ps = [post(), post({ id: "p2", title: "x" })];
  assert.equal(postsToCsv(ps, "https://o"), rowsToCsv(exportRows(ps, "https://o")));
});
