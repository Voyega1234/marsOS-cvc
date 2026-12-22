import { test } from "node:test";
import assert from "node:assert/strict";
import { bangkokDay, bangkokHour, digestText, isBangkokWorkday, slackEscape, type DigestItem } from "./digest";
import { ALERT_ITEMS_IN_DIGEST } from "./types";

test("isBangkokWorkday is Monday to Friday by the Bangkok calendar", () => {
  // 2026-12-21 is a Monday.
  assert.equal(isBangkokWorkday(new Date("2026-12-21T01:00:00Z")), true);
  assert.equal(isBangkokWorkday(new Date("2026-12-25T01:00:00Z")), true);
  assert.equal(isBangkokWorkday(new Date("2026-12-26T01:00:00Z")), false);
  assert.equal(isBangkokWorkday(new Date("2026-12-27T01:00:00Z")), false);
  // Friday 18:00 UTC is already Saturday 01:00 in Bangkok.
  assert.equal(isBangkokWorkday(new Date("2026-12-25T18:00:00Z")), false);
  // Sunday 18:00 UTC is already Monday 01:00 in Bangkok.
  assert.equal(isBangkokWorkday(new Date("2026-12-27T18:00:00Z")), true);
});

test("bangkokDay and bangkokHour cross the UTC day boundary", () => {
  const a = new Date("2026-12-21T16:59:59Z");
  assert.equal(bangkokDay(a), "2026-12-21");
  assert.equal(bangkokHour(a), 23);
  const b = new Date("2026-12-21T17:00:00Z");
  assert.equal(bangkokDay(b), "2026-12-22");
  assert.equal(bangkokHour(b), 0);
  const c = new Date("2026-12-31T20:30:00Z");
  assert.equal(bangkokDay(c), "2027-01-01");
  assert.equal(bangkokHour(c), 3);
});

test("slackEscape", () => {
  assert.equal(slackEscape("a & <b> c"), "a &amp; &lt;b&gt; c");
});

const item = (n: number, term = "Acme", kind: DigestItem["kind"] = "brand"): DigestItem => ({
  term,
  kind,
  url: `https://example.com/${n}`,
  title: `Title ${n}`,
  domain: "example.com",
  source: "news",
});

test("digestText groups by term and shows the header, counts and page link", () => {
  const text = digestText({
    projectName: "My <Project>",
    day: "2026-12-22",
    items: [item(1), item(2, "ครีมกันแดด", "keyword"), item(3)],
    total: 3,
    brandHits: 2,
    pageUrl: "https://app.example.com/seeding/p1/alerts",
  });
  const lines = text.split("\n");
  assert.equal(lines[0], "*Google Alerts: My &lt;Project&gt;* · 2026-12-22");
  assert.equal(lines[1], "พบ content ใหม่ 3 รายการ (เอ่ยถึงแบรนด์ 2 รายการ)");
  assert.ok(lines.includes("*แบรนด์: Acme* (2)"));
  assert.ok(lines.includes("*Keyword: ครีมกันแดด* (1)"));
  assert.ok(lines.includes("• <https://example.com/1|Title 1> · example.com · Google News"));
  assert.ok(text.indexOf("Title 3") < text.indexOf("ครีมกันแดด"));
  assert.equal(lines[lines.length - 1], "ดูทั้งหมด: https://app.example.com/seeding/p1/alerts");
  assert.ok(!text.includes("และอีก"));
});

test("digestText leaves out the brand part without hits and the link without a page", () => {
  const text = digestText({ projectName: "P", day: "2026-12-22", items: [item(1)], total: 1, brandHits: 0, pageUrl: null });
  assert.ok(text.includes("พบ content ใหม่ 1 รายการ\n"));
  assert.ok(!text.includes("เอ่ยถึงแบรนด์"));
  assert.ok(!text.includes("ดูทั้งหมด"));
});

test("digestText caps the items and counts the rest", () => {
  const items = Array.from({ length: ALERT_ITEMS_IN_DIGEST + 5 }, (_, i) => item(i + 1));
  const text = digestText({ projectName: "P", day: "2026-12-22", items, total: items.length, brandHits: 0, pageUrl: null });
  assert.equal(text.split("\n").filter((l) => l.startsWith("•")).length, ALERT_ITEMS_IN_DIGEST);
  assert.ok(text.includes("และอีก 5 รายการ"));
});

test("digestText keeps a link title safe", () => {
  const text = digestText({
    projectName: "P",
    day: "2026-12-22",
    items: [{ ...item(1), title: "a | b <c>\nd & e", url: "https://example.com/x y|z" }],
    total: 1,
    brandHits: 0,
    pageUrl: null,
  });
  const bullet = text.split("\n").find((l) => l.startsWith("•")) ?? "";
  assert.equal(bullet, "• <https://example.com/x%20y%7Cz|a b c d &amp; e> · example.com · Google News");
});
