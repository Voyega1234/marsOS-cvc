import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyUrl } from "../classify";
import { alertNote, alertPostData, classifyAlertUrl, parsePromoteIds } from "./link";
import { ALERT_ITEMS_ON_PAGE } from "./types";

test("classifyAlertUrl refuses a hidden Google link and text that is no address", () => {
  assert.equal(classifyAlertUrl("https://www.google.com/goto?url=abc"), null);
  assert.equal(classifyAlertUrl("not a link"), null);
  assert.equal(classifyAlertUrl(""), null);
});

test("classifyAlertUrl gives the same post key as a Seeding search", () => {
  const url = "https://pantip.com/topic/12345678";
  const c = classifyAlertUrl(url);
  assert.ok(c);
  assert.equal(c.postKey, classifyUrl(url)?.postKey);
  assert.equal(c.platform, "pantip");
  assert.equal(c.answerable, true);
});

test("a news page is a web page that cannot be answered", () => {
  const c = classifyAlertUrl("https://news.example.com/2026/12/story");
  assert.ok(c);
  assert.equal(c.platform, "web");
  assert.equal(c.answerable, false);
});

test("alertPostData builds the Seeding row", () => {
  const d = alertPostData({ url: " https://pantip.com/topic/12345678 ", title: "  หัวข้อ  ", snippet: " คำอธิบาย ", term: "ชื่อแบรนด์" });
  assert.ok(d);
  assert.equal(d.url, "https://pantip.com/topic/12345678");
  assert.equal(d.title, "หัวข้อ");
  assert.equal(d.description, "คำอธิบาย");
  assert.equal(d.platform, "pantip");
  assert.equal(d.answerable, true);
  assert.equal(d.note, "จาก Google Alerts (คำ: ชื่อแบรนด์)");
});

test("alertPostData cuts long text, falls back to the address and keeps an empty snippet null", () => {
  const d = alertPostData({ url: "https://news.example.com/a", title: "", snippet: "  ", term: "" });
  assert.ok(d);
  assert.equal(d.title, "https://news.example.com/a");
  assert.equal(d.description, null);
  assert.equal(d.note, "จาก Google Alerts");
  const long = alertPostData({ url: "https://news.example.com/b", title: "ก".repeat(900), snippet: "ข".repeat(5000), term: "x" });
  assert.ok(long);
  assert.equal(Array.from(long.title).length, 500);
  assert.equal(Array.from(long.description ?? "").length, 2000);
});

test("alertPostData is null for a page that cannot be a post", () => {
  assert.equal(alertPostData({ url: "https://www.google.com/goto?url=abc", title: "t", snippet: null, term: "x" }), null);
});

test("alertNote cuts a long term", () => {
  assert.ok(alertNote("x".repeat(500)).length < 200);
});

test("parsePromoteIds keeps strings once and refuses empty or too many", () => {
  assert.deepEqual(parsePromoteIds({ itemIds: ["a", " a ", "b", 3, "", null] }), ["a", "b"]);
  assert.throws(() => parsePromoteIds({}), /อย่างน้อย 1/);
  assert.throws(() => parsePromoteIds({ itemIds: "a" }), /อย่างน้อย 1/);
  const many = Array.from({ length: ALERT_ITEMS_ON_PAGE + 1 }, (_, i) => `id${i}`);
  assert.throws(() => parsePromoteIds({ itemIds: many }), /ไม่เกิน/);
});
