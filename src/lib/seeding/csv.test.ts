import { test } from "node:test";
import assert from "node:assert/strict";
import {
  exportRows as exportRowsOf,
  guardCell,
  KEYWORD_CELL,
  KIND_NEW_POST,
  KIND_REPLY,
  postsToCsv,
  READY_LABELS,
  rowsToCsv,
  STATUS_CELL,
} from "./csv";
import { makePost as post } from "./test-post";
import type { DraftDTO, MentionEntry } from "./types";

const COLS = 16;
const exportRows = (posts: Parameters<typeof exportRowsOf>[0], origin = "") => exportRowsOf(posts, origin);
const entry = (over: Partial<MentionEntry> & { name: string }): MentionEntry => ({ count: 0, people: 0, inPost: false, signals: [], sample: null, ...over });

test("starts with a BOM and uses CRLF", () => {
  const out = postsToCsv([post()]);
  assert.equal(out.charCodeAt(0), 0xfeff);
  const lines = out.slice(1).split("\r\n");
  assert.equal(lines.length, 3);
  assert.equal(lines[2], "");
});

test("header has the 16 agreed columns in order", () => {
  const head = exportRows([])[0];
  assert.deepEqual(head, [
    "ประเภทงาน", "คะแนน", "อันดับดีสุด", "Keyword", "Platform", "หัวข้อ", "ลิงก์", "จำนวนคน comment", "คู่แข่งที่ถูกพูดถึง",
    "น่าจะมี seeding", "ข้อความที่จะใช้ตอบ", "ลิงก์รูป", "ผู้รับผิดชอบ", "สถานะ", "หมายเหตุ", "ลิงก์เว็บเราในคำตอบ",
  ]);
  assert.equal(exportRows([post()])[1].length, COLS);
});

test("a plain post fills the columns", () => {
  const row = exportRows([post()], "https://app.test")[1];
  assert.deepEqual(row, [
    "ตอบ comment", "55 (เบื้องต้น)", "2", "ครีมกันแดด (#4) | sunscreen (#2)", "Pantip", "หัวข้อ", "https://pantip.com/topic/1", "~20", "", "", "", "", "", "ยังไม่ทำ", "", "",
  ]);
});

test("score: number, provisional marker, empty when not answerable", () => {
  assert.equal(exportRows([post({ scoreProvisional: false, score: 80 })])[1][1], "80");
  assert.equal(exportRows([post({ scoreProvisional: true, score: 0 })])[1][1], "0 (เบื้องต้น)");
  assert.equal(exportRows([post({ answerable: false, score: 70 })])[1][1], "");
});

test("people: read count wins, else ~hint, else empty", () => {
  assert.equal(exportRows([post({ commentReadAt: "2026-12-21T00:00:00Z", commenters: 7, commentHint: 20 })])[1][7], "7");
  assert.equal(exportRows([post({ commentReadAt: "2026-12-21T00:00:00Z", commenters: 0, commentHint: 20 })])[1][7], "0");
  assert.equal(exportRows([post({ commentReadAt: null, commenters: 7, commentHint: 20 })])[1][7], "~20");
  assert.equal(exportRows([post({ commentHint: null })])[1][7], "");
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
  assert.equal(row[8], "Anessa (3) | Biore (ในโพสต์) | Skin (1)");
  assert.equal(row[9], "Anessa: มีลิงก์หรือช่องทางขาย, คนเดิมพูดถึงซ้ำในโพสต์นี้ | Skin: คนเดิมพูดถึงในโพสต์อื่นด้วย");
});

test("the reply of a chosen post is the final text when set, else the suggestion", () => {
  const ready = { workStatus: "ready" as const };
  assert.equal(exportRows([post({ ...ready, finalReply: "final", suggestedReply: "sug" })])[1][10], "final");
  assert.equal(exportRows([post({ ...ready, finalReply: "   ", suggestedReply: "sug" })])[1][10], "sug");
  assert.equal(exportRows([post({ ...ready, finalReply: null, suggestedReply: null })])[1][10], "");
  assert.equal(exportRows([post({ workStatus: "done", finalReply: "final" })])[1][10], "final");
});

test("the page of our website that stands in the reply is the last column", () => {
  assert.equal(exportRows([post({ workStatus: "ready", replyLink: "https://example.com/a" })])[1][15], "https://example.com/a");
  assert.equal(exportRows([post({ workStatus: "ready" })])[1][15], "");
});

test("image link uses the origin; empty without an image", () => {
  assert.equal(exportRows([post({ workStatus: "ready", imageId: "img1" })], "https://app.test")[1][11], "https://app.test/api/seeding/images/img1");
  assert.equal(exportRows([post({ workStatus: "ready" })], "https://app.test")[1][11], "");
});

test("a post the team has not chosen shows no reply, no picture and no link of ours", () => {
  for (const workStatus of ["todo", "doing", "skip"] as const) {
    const row = exportRows([post({ workStatus, finalReply: "f", suggestedReply: "s", imageId: "img1", replyLink: "https://example.com/a" })], "https://app.test")[1];
    assert.deepEqual([row[10], row[11], row[15]], ["", "", ""], workStatus);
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
  assert.equal(row[3], "'=kw (#1)");
  assert.equal(row[5], "'=HYPERLINK(\"x\")");
  assert.equal(row[10], "'=cmd|' /C calc'!A0");
  assert.equal(row[12], "'@bob");
  assert.equal(row[14], "'-1");
  const out = postsToCsv([p]);
  assert.ok(out.includes('"\'@bob"'));
});

test("competitor names and signal text are guarded", () => {
  const row = exportRows([post({ mentions: { own: null, competitors: [entry({ name: "=evil", count: 1, signals: ["promo"] })] } })])[1];
  assert.equal(row[8], "'=evil (1)");
  assert.ok(row[9].startsWith("'=evil"));
});

test("posts without rank or count leave those cells empty", () => {
  const row = exportRows([post({ ranks: [], commentHint: null })])[1];
  assert.equal(row[2], "");
  assert.equal(row[3], "");
  assert.equal(row[7], "");
});

test("no posts gives only the header", () => {
  assert.equal(postsToCsv([]).slice(1).split("\r\n").length, 2);
  assert.equal(exportRows([]).length, 1);
});

test("postsToCsv equals rowsToCsv(exportRows)", () => {
  const ps = [post(), post({ id: "p2", title: "x" })];
  assert.equal(postsToCsv(ps, "https://o"), rowsToCsv(exportRows(ps, "https://o")));
});

const draft = (over: Partial<DraftDTO> = {}): DraftDTO => ({
  id: "d1",
  projectId: "p",
  searchId: "s",
  keyword: "ครีมกันแดด",
  title: "หัวข้อโพสต์",
  titleOptions: ["หัวข้อโพสต์"],
  body: "เนื้อหา",
  hashtags: ["#กันแดด", "#ผิว"],
  imagePlan: [],
  imageIds: ["i1", "i2"],
  imageStatus: "done",
  imageError: null,
  selected: true,
  workStatus: "todo",
  assignee: null,
  note: null,
  costUsd: 0,
  createdAt: "2026-12-23T00:00:00Z",
  ...over,
});

test("new Lemon8 posts come after the replies and say they are new posts", () => {
  const rows = exportRowsOf([post()], "https://app.test", [draft({ workStatus: "ready", assignee: "ฝ้าย", note: "=x" })]);
  assert.equal(rows.length, 3);
  assert.equal(rows[1][0], KIND_REPLY);
  const row = rows[2];
  assert.equal(row.length, COLS);
  assert.deepEqual(row, [
    KIND_NEW_POST, "", "", "ครีมกันแดด", "Lemon8", "หัวข้อโพสต์", "", "", "", "",
    "หัวข้อโพสต์\n\nเนื้อหา\n\n#กันแดด #ผิว",
    "https://app.test/api/seeding/images/i1\nhttps://app.test/api/seeding/images/i2",
    "ฝ้าย", "พร้อมโพสต์", "'=x", "",
  ]);
  assert.ok(READY_LABELS.includes(row[STATUS_CELL]));
});

test("a new post carries its text and pictures at every status except skip", () => {
  for (const workStatus of ["todo", "doing", "ready", "done"] as const) {
    const row = exportRowsOf([], "https://app.test", [draft({ workStatus })])[1];
    assert.equal(row[10], "หัวข้อโพสต์\n\nเนื้อหา\n\n#กันแดด #ผิว", workStatus);
    assert.equal(row[11], "https://app.test/api/seeding/images/i1\nhttps://app.test/api/seeding/images/i2", workStatus);
  }
  const skipped = exportRowsOf([], "https://app.test", [draft({ workStatus: "skip" })])[1];
  assert.deepEqual([skipped[10], skipped[11]], ["", ""]);
  assert.equal(skipped[5], "หัวข้อโพสต์");
});

test("a new post without pictures leaves the picture cell empty", () => {
  const row = exportRowsOf([], "https://app.test", [draft({ imageIds: [] })])[1];
  assert.equal(row[11], "");
  assert.notEqual(row[10], "");
});

test("new post title and keyword are guarded", () => {
  const row = exportRowsOf([], "", [draft({ title: "=cmd", keyword: "+kw" })])[1];
  assert.equal(row[5], "'=cmd");
  assert.equal(row[KEYWORD_CELL], "'+kw");
});
