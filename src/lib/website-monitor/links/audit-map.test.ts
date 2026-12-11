import test from "node:test";
import assert from "node:assert/strict";
import { emptyStoredFacts, externalUrlInput, groupNewByRule, internalUrlInput, pageRecordOf, parseStoredFacts } from "./audit-map";
import type { PageFacts } from "./audit-model";

const result = { status: 200, finalUrl: "https://example.com/a", error: null, redirected: false, contentType: "text/html", ttfbMs: 120, hops: 0 };
const facts: PageFacts = {
  title: "T", description: "D", h1: "H", h1Count: 2, canonical: "https://example.com/a", noindex: true, nofollow: false, ogUrl: null,
  hreflang: [{ lang: "th", url: "https://example.com/th" }], imagesNoAlt: ["https://example.com/i.png"], imagesNoAltCount: 3, mixedContent: [], resources: [],
};

test("a read page fills the columns and the stored facts", () => {
  const r = pageRecordOf({ url: "https://example.com/a", foundOn: "sitemap", result, facts });
  assert.equal(r.kind, "page");
  assert.equal(r.title, "T");
  assert.equal(r.h1Count, 2);
  assert.equal(r.noindex, true);
  assert.equal(r.inSitemap, true);
  assert.equal(r.redirectUrl, null);
  assert.equal(r.facts.imagesNoAltCount, 3);
});

test("anything that was not read keeps the defaults and empty facts with its hops", () => {
  const r = pageRecordOf({ url: "https://example.com/old", foundOn: "https://example.com/", result: { ...result, status: 200, finalUrl: "https://example.com/new", redirected: true, hops: 2 }, facts: null });
  assert.equal(r.redirectUrl, "https://example.com/new");
  assert.equal(r.title, null);
  assert.equal(r.h1Count, 0);
  assert.equal(r.inSitemap, false);
  assert.deepEqual(r.facts, emptyStoredFacts(2));
});

test("parseStoredFacts survives bad JSON", () => {
  assert.deepEqual(parseStoredFacts(null), emptyStoredFacts(0));
  assert.deepEqual(parseStoredFacts("x"), emptyStoredFacts(0));
  assert.equal(parseStoredFacts({ hops: 3, imagesNoAlt: ["a", 1], hreflang: [{ lang: "th" }] }).hops, 3);
  assert.deepEqual(parseStoredFacts({ imagesNoAlt: ["a", 1] }).imagesNoAlt, ["a"]);
});

test("internalUrlInput rebuilds facts only for a page that was read cleanly", () => {
  const link = { urlHash: "h", url: "https://example.com/a", kind: "page", httpStatus: 200, error: null, finalUrl: null, foundOn: "sitemap" };
  const row = pageRecordOf({ url: link.url, foundOn: "sitemap", result, facts });
  const page = { ...row, facts: row.facts };
  const ok = internalUrlInput(link, page);
  assert.equal(ok.bodyRead, true);
  assert.equal(ok.facts?.title, "T");
  assert.equal(ok.facts?.imagesNoAltCount, 3);
  assert.equal(internalUrlInput({ ...link, kind: "target" }, page).facts, null);
  assert.equal(internalUrlInput(link, { ...page, redirectUrl: "https://example.com/z" }).facts, null);
  assert.equal(internalUrlInput(link, null).facts, null);
  assert.equal(internalUrlInput(link, null).status, 200);
});

test("external rows come from the link row only", () => {
  const e = externalUrlInput({ urlHash: "x", url: "https://other.com/p.png", kind: "target", httpStatus: 404, error: null, finalUrl: null, foundOn: "https://example.com/" });
  assert.equal(e.internal, false);
  assert.equal(e.kind, "image");
  assert.equal(e.status, 404);
});

test("groupNewByRule: errors first, then biggest count, 3 URLs, no notices", () => {
  const issues = [
    ...Array.from({ length: 5 }, (_, i) => ({ rule: "title_duplicate", level: "warning", url: `https://e.com/w${i}` })),
    { rule: "page_404", level: "error", url: "https://e.com/a" },
    { rule: "redirect_3xx", level: "notice", url: "https://e.com/n" },
    { rule: "broken_image", level: "error", url: "https://e.com/b1" },
    { rule: "broken_image", level: "error", url: "https://e.com/b2" },
  ];
  const g = groupNewByRule(issues);
  assert.deepEqual(g.map((x) => [x.rule, x.count]), [["broken_image", 2], ["page_404", 1], ["title_duplicate", 5]]);
  assert.equal(g[2].urls.length, 3);
});

test("a 404 answered with an HTML error page is still an image by its extension", () => {
  const r = pageRecordOf({ url: "https://example.com/img/x.png", foundOn: "https://example.com/a", result: { ...result, status: 404, contentType: "text/html" }, facts: null });
  assert.equal(r.kind, "image");
  assert.equal(r.contentType, "text/html");
});
