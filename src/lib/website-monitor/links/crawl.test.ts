import test from "node:test";
import assert from "node:assert/strict";
import { areaRank, planUrls } from "./crawl";

const item = (url: string, foundOn = "seed") => ({ url, hash: url, foundOn });
const base = { siteHost: "example.com", checkExternal: false, maxPages: 2, maxRows: 100, pageRows: 0, totalRows: 0 };

test("internal URLs are pages until maxPages, then targets and truncated", () => {
  const r = planUrls({ ...base, items: [item("https://example.com/a"), item("https://www.example.com/b"), item("https://example.com/c")] });
  assert.deepEqual(r.rows.map((x) => x.kind), ["page", "page", "target"]);
  assert.equal(r.truncated, true);
});

test("pages already in the scan count against the limit", () => {
  const r = planUrls({ ...base, pageRows: 2, totalRows: 2, items: [item("https://example.com/a")] });
  assert.equal(r.rows[0].kind, "target");
  assert.equal(r.truncated, true);
});

test("files are targets and do not mean truncation", () => {
  const r = planUrls({ ...base, items: [item("https://example.com/a.pdf"), item("https://example.com/b.jpg")] });
  assert.deepEqual(r.rows.map((x) => x.kind), ["target", "target"]);
  assert.equal(r.truncated, false);
});

test("external URLs are kept only when checkExternal is on, always as targets", () => {
  const items = [item("https://other.com/x")];
  assert.equal(planUrls({ ...base, items }).rows.length, 0);
  const on = planUrls({ ...base, checkExternal: true, items });
  assert.equal(on.rows.length, 1);
  assert.equal(on.rows[0].kind, "target");
  assert.equal(on.rows[0].internal, false);
});

test("the row cap stops the working set and marks truncated", () => {
  const r = planUrls({ ...base, maxPages: 50, maxRows: 2, items: [item("https://example.com/a"), item("https://example.com/b"), item("https://example.com/c")] });
  assert.equal(r.rows.length, 2);
  assert.equal(r.truncated, true);
});

test("areaRank orders content before menus and footers", () => {
  assert.ok(areaRank("content") < areaRank("page"));
  assert.ok(areaRank("page") < areaRank("menu"));
  assert.ok(areaRank("menu") < areaRank("footer"));
});

test("a resource is a target, never counts as a page and never sets truncated by the page limit", () => {
  const r = planUrls({
    ...base,
    maxPages: 1,
    items: [{ ...item("https://example.com/alternate-page"), resource: true }, { ...item("https://example.com/a"), resource: false }, item("https://example.com/b")],
  });
  assert.deepEqual(r.rows.map((x) => x.kind), ["target", "page", "target"]);
  // only /b (a real page over the limit) marks truncation
  assert.equal(r.truncated, true);
  const only = planUrls({ ...base, maxPages: 0, items: [{ ...item("https://example.com/x"), resource: true }] });
  assert.equal(only.rows[0].kind, "target");
  assert.equal(only.truncated, false);
});

test("maxPages 0 means no page limit: every internal URL is a page and nothing is truncated", () => {
  const items = Array.from({ length: 600 }, (_, i) => item(`https://example.com/p${i}`));
  const r = planUrls({ ...base, maxPages: 0, maxRows: 1000, pageRows: 5000, totalRows: 0, items });
  assert.equal(r.rows.length, 600);
  assert.ok(r.rows.every((x) => x.kind === "page"));
  assert.equal(r.truncated, false);
});

test("without a page limit the row cap still stops the scan and marks truncated", () => {
  const r = planUrls({ ...base, maxPages: 0, maxRows: 2, items: [item("https://example.com/a"), item("https://example.com/b"), item("https://example.com/c")] });
  assert.deepEqual(r.rows.map((x) => x.kind), ["page", "page"]);
  assert.equal(r.truncated, true);
});
