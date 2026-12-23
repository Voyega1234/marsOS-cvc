import { test } from "node:test";
import assert from "node:assert/strict";
import { KEYWORD_CELL, NOTE_CELL, STATUS_CELL } from "../csv";
import { PLATFORM_LABEL, WORK_STATUS_LABEL, type PostDTO } from "../types";
import { alertExportRows, virtualPost } from "./export";
import type { AlertItemDTO } from "./types";

function item(over: Partial<AlertItemDTO> = {}): AlertItemDTO {
  return {
    id: "i1",
    alertId: "a1",
    term: "ชื่อแบรนด์",
    kind: "brand",
    source: "rss",
    url: "https://news.example.com/story",
    title: "ข่าว",
    snippet: "เนื้อหา",
    domain: "news.example.com",
    platform: "web",
    publishedAt: null,
    firstSeenAt: "2026-12-22T03:00:00.000Z",
    brandHit: true,
    names: [],
    sent: false,
    postId: null,
    answerable: false,
    canPromote: true,
    ...over,
  };
}

test("a page that is not in Seeding exports its link, title and term", () => {
  const rows = alertExportRows([item()], new Map(), "https://app.example.com");
  assert.equal(rows.length, 2);
  assert.equal(rows[0].length, rows[1].length);
  assert.equal(rows[1][1], "", "no score for a page nobody scored");
  assert.equal(rows[1][KEYWORD_CELL], "ชื่อแบรนด์");
  assert.equal(rows[1][4], PLATFORM_LABEL.web);
  assert.equal(rows[1][5], "ข่าว");
  assert.equal(rows[1][6], "https://news.example.com/story");
  assert.equal(rows[1][STATUS_CELL], WORK_STATUS_LABEL.todo);
  assert.equal(rows[1][NOTE_CELL], "จาก Google Alerts (คำ: ชื่อแบรนด์)");
});

test("a page that is in Seeding exports its real post, once", () => {
  const post: PostDTO = { ...virtualPost(item()), id: "p1", answerable: true, score: 71, scoreProvisional: false, workStatus: "ready", finalReply: "คำตอบ", note: "โน้ตของทีม" };
  const rows = alertExportRows(
    [item({ id: "i1", postId: "p1" }), item({ id: "i2", postId: "p1", term: "อีกคำ" }), item({ id: "i3", url: "https://news.example.com/other" })],
    new Map([["p1", post]]),
    "",
  );
  assert.equal(rows.length, 3);
  assert.equal(rows[1][1], "71");
  assert.equal(rows[1][10], "คำตอบ");
  assert.equal(rows[1][STATUS_CELL], WORK_STATUS_LABEL.ready);
  assert.equal(rows[1][NOTE_CELL], "โน้ตของทีม");
  assert.equal(rows[1][KEYWORD_CELL], "ชื่อแบรนด์");
  assert.equal(rows[2][6], "https://news.example.com/other");
});

test("a term a spreadsheet could read as a formula is guarded", () => {
  const rows = alertExportRows([item({ term: "=cmd()" })], new Map(), "");
  assert.equal(rows[1][KEYWORD_CELL], "'=cmd()");
});

test("an unknown platform is exported as a web page", () => {
  assert.equal(virtualPost(item({ platform: "something-new" })).platform, "web");
});
