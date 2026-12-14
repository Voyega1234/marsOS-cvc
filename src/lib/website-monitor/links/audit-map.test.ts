import test from "node:test";
import assert from "node:assert/strict";
import { emptyStoredFacts, externalUrlInput, internalUrlInput, pageRecordOf, parseStoredFacts, weekReportOf, type WeekGroupRow } from "./audit-map";
import { MAX_RULE_URLS, type PageFacts } from "./audit-model";
import { CRAWL_FACTS_VERSION } from "./crawler-types";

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

const crawl = { words: 420, textRatio: 0.234, h2Count: 3, emptyHeadings: 1, headingJumps: 2, schemaTypes: ["Article", "WebSite"], og: 15, tw: 3, images: 7 };

test("a page with crawl facts stores them flattened with the headers and link counts", () => {
  const r = pageRecordOf({ url: "https://example.com/a", foundOn: null, result: { ...result, secHeaders: 5 }, facts: { ...facts, crawl }, links: { internal: 12, external: 4 } });
  assert.equal(r.facts.v, CRAWL_FACTS_VERSION);
  assert.equal(r.facts.words, 420);
  assert.equal(r.facts.textRatio, 0.234);
  assert.deepEqual(r.facts.schemaTypes, ["Article", "WebSite"]);
  assert.equal(r.facts.sec, 5);
  assert.equal(r.facts.linksIn, 12);
  assert.equal(r.facts.linksOut, 4);
  assert.equal(r.facts.images, 7);
  // Without header bits or link counts the values are zero.
  const bare = pageRecordOf({ url: "https://example.com/a", foundOn: null, result, facts: { ...facts, crawl } });
  assert.equal(bare.facts.sec, 0);
  assert.equal(bare.facts.linksIn, 0);
  assert.equal(bare.facts.linksOut, 0);
});

test("a page without crawl facts stores exactly the older keys", () => {
  const r = pageRecordOf({ url: "https://example.com/a", foundOn: null, result: { ...result, secHeaders: 3 }, facts, links: { internal: 1, external: 1 } });
  assert.deepEqual(Object.keys(r.facts).sort(), ["hops", "hreflang", "imagesNoAlt", "imagesNoAltCount", "mixedContent", "ogUrl"]);
});

test("the crawl keys survive the JSON round trip and reach the audit rules", () => {
  const link = { urlHash: "h", url: "https://example.com/a", kind: "page", httpStatus: 200, error: null, finalUrl: null, foundOn: null };
  const row = pageRecordOf({ url: link.url, foundOn: null, result: { ...result, secHeaders: 9 }, facts: { ...facts, crawl }, links: { internal: 2, external: 1 } });
  const stored = JSON.parse(JSON.stringify(row.facts));
  const parsed = parseStoredFacts(stored);
  assert.deepEqual(parsed, row.facts);
  const input = internalUrlInput(link, { ...row, facts: stored });
  assert.deepEqual(input.facts?.crawl, crawl);
});

test("an old row without the keys, or with another version, has no crawl facts", () => {
  const link = { urlHash: "h", url: "https://example.com/a", kind: "page", httpStatus: 200, error: null, finalUrl: null, foundOn: null };
  const old = pageRecordOf({ url: link.url, foundOn: null, result, facts });
  assert.equal(internalUrlInput(link, old).facts?.crawl, undefined);
  assert.equal("crawl" in (internalUrlInput(link, old).facts ?? {}), false);
  const future = { ...old, facts: { ...old.facts, v: CRAWL_FACTS_VERSION + 1, words: 5 } };
  assert.equal(parseStoredFacts(future.facts).words, undefined);
  assert.equal(parseStoredFacts(future.facts).v, undefined);
  assert.equal(internalUrlInput(link, future).facts?.crawl, undefined);
});

test("parseStoredFacts leaves out a crawl key of the wrong type", () => {
  const parsed = parseStoredFacts({ v: CRAWL_FACTS_VERSION, words: "12", textRatio: 0.5, h2Count: null, og: 3, schemaTypes: ["A", 1], linksIn: NaN, images: 2 });
  assert.equal(parsed.v, CRAWL_FACTS_VERSION);
  assert.equal(parsed.words, undefined);
  assert.equal(parsed.textRatio, 0.5);
  assert.equal(parsed.h2Count, undefined);
  assert.equal(parsed.og, 3);
  assert.equal(parsed.schemaTypes, undefined);
  assert.equal(parsed.linksIn, undefined);
  assert.equal(parsed.images, 2);
  // An incomplete set gives no crawl facts to the rules.
  const link = { urlHash: "h", url: "https://example.com/a", kind: "page", httpStatus: 200, error: null, finalUrl: null, foundOn: null };
  const row = pageRecordOf({ url: link.url, foundOn: null, result, facts });
  assert.equal(internalUrlInput(link, { ...row, facts: { v: CRAWL_FACTS_VERSION, words: 3 } }).facts?.crawl, undefined);
});

test("external rows come from the link row only", () => {
  const e = externalUrlInput({ urlHash: "x", url: "https://other.com/p.png", kind: "target", httpStatus: 404, error: null, finalUrl: null, foundOn: "https://example.com/" });
  assert.equal(e.internal, false);
  assert.equal(e.kind, "image");
  assert.equal(e.status, 404);
});

function row(over: Partial<WeekGroupRow> = {}): WeekGroupRow {
  return { rule: "title_missing", level: "error", part: "open", n: 1, urls: ["https://example.com/a"], ...over };
}

test("weekReportOf: every part is sorted by errors, warnings, notices, then larger count, then rule id", () => {
  const w = weekReportOf(
    [
      row({ rule: "redirect_3xx", level: "notice", n: 50 }),
      row({ rule: "title_duplicate", level: "warning", n: 5 }),
      row({ rule: "page_404", level: "error", n: 1 }),
      row({ rule: "broken_image", level: "error", n: 2 }),
      row({ rule: "h1_missing", level: "warning", n: 5 }),
      row({ rule: "a_rule", level: "error", n: 2 }),
      row({ rule: "title_missing", level: "error", part: "fixed", n: 1 }),
      row({ rule: "redirect_3xx", level: "notice", part: "fixed", n: 9 }),
      row({ rule: "page_404", level: "error", part: "fresh", n: 4 }),
    ],
    null,
  );
  assert.deepEqual(
    w.open.map((x) => [x.rule, x.count]),
    [["a_rule", 2], ["broken_image", 2], ["page_404", 1], ["h1_missing", 5], ["title_duplicate", 5], ["redirect_3xx", 50]],
  );
  assert.deepEqual(w.fixed.map((x) => x.rule), ["title_missing", "redirect_3xx"]);
  assert.deepEqual(w.fresh.map((x) => [x.rule, x.count]), [["page_404", 4]]);
});

test("weekReportOf: rows with no count, an unknown part or an unknown level are skipped", () => {
  const w = weekReportOf(
    [
      row({ rule: "zero", n: 0 }),
      row({ rule: "negative", n: -3 }),
      row({ rule: "not_a_number", n: Number.NaN }),
      row({ rule: "bad_part", part: "later" }),
      row({ rule: "bad_level", level: "critical" }),
      row({ rule: "kept" }),
    ],
    null,
  );
  assert.deepEqual(w.open.map((x) => x.rule), ["kept"]);
  assert.equal(w.fixed.length, 0);
  assert.equal(w.fresh.length, 0);
  assert.equal(w.gone, 0);
});

test("weekReportOf: gone rows are only summed", () => {
  const w = weekReportOf([row({ part: "gone", n: 4 }), row({ rule: "page_404", part: "gone", n: 3 }), row({ part: "gone", n: 0 }), row({ rule: "kept" })], null);
  assert.equal(w.gone, 7);
  assert.deepEqual(w.open.map((x) => x.rule), ["kept"]);
  assert.equal(w.fixed.length + w.fresh.length, 0);
});

test("weekReportOf: two rows of one rule in one part merge, keep the more serious level and the distinct URLs", () => {
  const w = weekReportOf(
    [
      row({ rule: "h1_missing", level: "notice", n: 2, urls: ["https://example.com/1", "https://example.com/2"] }),
      row({ rule: "h1_missing", level: "warning", n: 3, urls: ["https://example.com/2", "https://example.com/3", "https://example.com/4"] }),
      row({ rule: "h1_missing", level: "notice", n: 1, urls: ["https://example.com/5"] }),
      row({ rule: "h1_missing", level: "notice", part: "fresh", n: 7, urls: ["https://example.com/9"] }),
    ],
    null,
  );
  assert.equal(w.open.length, 1);
  assert.equal(w.open[0].count, 6);
  assert.equal(w.open[0].level, "warning");
  assert.deepEqual(w.open[0].urls, ["https://example.com/1", "https://example.com/2", "https://example.com/3", "https://example.com/4", "https://example.com/5"]);
  // The same rule in another part is a separate line.
  assert.equal(w.fresh.length, 1);
  assert.equal(w.fresh[0].count, 7);
  assert.equal(w.fresh[0].level, "notice");
});

test("weekReportOf: a rule keeps at most MAX_RULE_URLS URLs; urls null gives []; since is passed through", () => {
  assert.equal(MAX_RULE_URLS, 100);
  const many = Array.from({ length: MAX_RULE_URLS + 6 }, (_, i) => `https://example.com/${i}`);
  const w = weekReportOf([row({ urls: many }), row({ rule: "h1_missing", level: "warning", urls: null })], null);
  assert.deepEqual(w.open.find((x) => x.rule === "title_missing")!.urls, many.slice(0, MAX_RULE_URLS));
  // Two rows of one rule together have more than the limit: the merged list stops at the limit.
  const half = (from: number) => Array.from({ length: 60 }, (_, i) => `https://example.com/m${from + i}`);
  const merged = weekReportOf([row({ rule: "page_404", urls: half(0) }), row({ rule: "page_404", urls: half(60) })], null);
  assert.equal(merged.open[0].urls.length, MAX_RULE_URLS);
  assert.equal(merged.open[0].urls[MAX_RULE_URLS - 1], "https://example.com/m99");
  assert.deepEqual(w.open.find((x) => x.rule === "h1_missing")!.urls, []);
  assert.equal(w.since, null);
  const d = new Date("2026-12-01T00:00:00Z");
  assert.equal(weekReportOf([], d).since, d);
  const empty = weekReportOf([], null);
  assert.deepEqual([empty.open, empty.fixed, empty.fresh, empty.gone], [[], [], [], 0]);
});

test("a 404 answered with an HTML error page is still an image by its extension", () => {
  const r = pageRecordOf({ url: "https://example.com/img/x.png", foundOn: "https://example.com/a", result: { ...result, status: 404, contentType: "text/html" }, facts: null });
  assert.equal(r.kind, "image");
  assert.equal(r.contentType, "text/html");
});
