import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanPageUrl, emptyPageRow, pageTableRows, sortPageRows, sourcePageOf } from "./sourcePage";

test("cleanPageUrl keeps the address only", () => {
  assert.equal(cleanPageUrl("https://www.example.com/promo/?phone=0812345678#form"), "https://www.example.com/promo/");
  assert.equal(cleanPageUrl("https://user:pass@example.com/a"), "https://example.com/a");
  assert.equal(cleanPageUrl("https://example.com/%E0%B8%9A%E0%B8%97"), "https://example.com/บท");
  for (const bad of ["javascript:alert(1)", "/promo", "", null, 12, "https://", `https://example.com/${"a".repeat(1001)}`]) {
    assert.equal(cleanPageUrl(bad), undefined);
  }
});

test("the pressed page wins over the page the visit started on", () => {
  const page = sourcePageOf("https://www.example.com/contact/", "https://example.com/?gclid=x");
  assert.deepEqual([page.kind, page.key, page.label, page.host], ["pressed", "example.com/contact", "/contact", "example.com"]);
  const entry = sourcePageOf(undefined, "https://example.com/?gclid=x");
  assert.deepEqual([entry.kind, entry.key, entry.label, entry.href], ["entry", "example.com/", "หน้าแรก ( / )", "https://example.com/"]);
});

test("www, trailing slash, query and encoding do not split a page", () => {
  const plain = sourcePageOf(null, "https://www.example.com/บริการ/");
  const encoded = sourcePageOf(null, `https://example.com/${encodeURIComponent("บริการ")}?a=1`);
  assert.equal(plain.key, encoded.key);
  assert.equal(plain.label, "/บริการ");
  assert.equal(sourcePageOf(null, "https://example.com/100%").label, "/100%");
});

test("our own link pages are direct links, everything unusable is unknown", () => {
  for (const own of ["/go/YOUR-PROJECT-SLUG?utm_source=x", "/t/YOUR-PROJECT-SLUG", "https://hub.example/liff/YOUR-PROJECT-SLUG?liff.state=x"]) {
    assert.equal(sourcePageOf(null, own).kind, "direct");
  }
  for (const bad of [null, undefined, "", "about:blank", "javascript:alert(1)"]) {
    const page = sourcePageOf(null, bad);
    assert.deepEqual([page.kind, page.href], ["unknown", null]);
  }
});

const row = (path: string, leads: number, over = {}) => ({
  ...emptyPageRow(sourcePageOf(`https://example.com${path}`, null)),
  leads,
  ...over,
});

test("the page with the most added friends is first, rows without a page are last", () => {
  const unknown = { ...emptyPageRow(sourcePageOf(null, null)), leads: 99 };
  const keys = sortPageRows([unknown, row("/a", 2, { revenue: 9000 }), row("/b", 5)]).map((r) => r.page.key);
  assert.deepEqual(keys, ["example.com/b", "example.com/a", "unknown"]);
});

test("pages past the limit are added up in one row, so the totals stay the same", () => {
  const rows = Array.from({ length: 10 }, (_, i) => row(`/p${i}`, 10 - i, { btnClicks: 1 }));
  const list = pageTableRows([...rows, { ...emptyPageRow(sourcePageOf(null, null)), leads: 3 }], null, 4);
  assert.deepEqual(list.map((r) => r.cur.leads), [10, 9, 8, 7, 21, 3]);
  assert.equal(list[4].cur.page.label, "หน้าอื่น ๆ (6 หน้า)");
  assert.equal(list[4].cur.btnClicks, 6);
  assert.equal(list[0].prev, null);
  assert.equal(pageTableRows(rows.slice(0, 5), null, 4).length, 5);
});

test("a comparison lists pages of either period", () => {
  const list = pageTableRows([row("/new", 2)], [row("/old", 4)], 8);
  assert.deepEqual(
    list.map((r) => [r.cur.page.label, r.cur.leads, r.prev?.leads]),
    [["/new", 2, 0], ["/old", 0, 4]],
  );
});
