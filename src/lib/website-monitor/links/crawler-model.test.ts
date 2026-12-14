import test from "node:test";
import assert from "node:assert/strict";
import {
  analyzeItems,
  analyzePages,
  crawlerCsv,
  itemCsvRow,
  itemRow,
  pageCsvRow,
  pageRow,
  parseCrawlerParams,
  parseSources,
  viewItems,
  viewPages,
  type Analyzed,
  type CrawlerItemInput,
  type CrawlerPageInput,
} from "./crawler-model";
import {
  CRAWLER_FILTER_GROUPS,
  CRAWLER_PAGE_SIZE,
  CRAWLER_SORTS,
  OG_ALL,
  OG_IMAGE,
  OG_TITLE,
  SEC_CSP,
  SEC_HSTS,
  SEC_X_CONTENT_TYPE_OPTIONS,
  SEC_X_FRAME_OPTIONS,
  TW_ALL,
  TW_CARD,
  crawlerFilterDefs,
  type CrawlerTab,
} from "./crawler-types";

const LONG_TITLE = "A reasonably long title for a page about the product";
const LONG_DESC = "A meta description that is long enough to pass the minimum length check of the crawler, nothing more.";

/** A healthy page that matches no issue filter; each test overrides what it needs. */
function page(over: Partial<CrawlerPageInput> = {}): CrawlerPageInput {
  return {
    url: "https://example.com/a",
    title: `${LONG_TITLE} A`,
    description: `${LONG_DESC} A`,
    h1: "Heading A",
    h1Count: 1,
    canonical: "https://example.com/a",
    noindex: false,
    nofollow: false,
    inSitemap: true,
    httpStatus: 200,
    error: null,
    redirectUrl: null,
    ttfbMs: 200,
    depth: 1,
    inlinks: 3,
    imagesNoAltCount: 0,
    v: 2,
    words: 800,
    textRatio: 0.4,
    h2Count: 3,
    emptyHeadings: 0,
    headingJumps: 0,
    schemaTypeCount: 1,
    og: OG_ALL,
    tw: TW_ALL,
    sec: SEC_HSTS | SEC_CSP | SEC_X_FRAME_OPTIONS | SEC_X_CONTENT_TYPE_OPTIONS,
    linksIn: 5,
    linksOut: 2,
    images: 4,
    ...over,
  };
}

/** A page scanned before the Crawler: every fact is null. */
function oldPage(over: Partial<CrawlerPageInput> = {}): CrawlerPageInput {
  return page({
    v: null, words: null, textRatio: null, h2Count: null, emptyHeadings: null, headingJumps: null, schemaTypeCount: null,
    og: null, tw: null, sec: null, linksIn: null, linksOut: null, images: null, imagesNoAltCount: null, ...over,
  });
}

function item(over: Partial<CrawlerItemInput> = {}): CrawlerItemInput {
  return {
    url: "https://example.com/x", internal: true, httpStatus: 200, error: null, redirectUrl: null, checked: true,
    sourcePages: 2, emptyAnchors: 0, flagged: 0, noAlt: 0, noDimensions: 0, noSrcset: 0, ...over,
  };
}

/** A healthy page whose title, description, H1 and canonical are its own (no duplicates with other pages). */
function uniq(path: string, over: Partial<CrawlerPageInput> = {}): CrawlerPageInput {
  const url = `https://example.com/${path}`;
  return page({ url, canonical: url, title: `${LONG_TITLE} ${path}`, description: `${LONG_DESC} ${path}`, h1: `Heading ${path}`, ...over });
}

const PARAMS = (over: Record<string, string> = {}) => parseCrawlerParams(over);

/** Ids of the pages (by url) matching a filter, within a set of pages. */
function matching(pages: CrawlerPageInput[], filter: string): string[] {
  return analyzePages(pages).filter((a) => a.matched.has(filter)).map((a) => a.item.url);
}

test("a healthy page matches no issue filter", () => {
  const [a] = analyzePages([page()]);
  assert.deepEqual(a.issues, []);
  assert.ok(a.matched.has("all"));
  assert.ok(a.matched.has("s2xx"));
  assert.ok(!a.matched.has("issues"));
});

/** For each pages filter: a row that matches and one that does not. Duplicate filters are covered separately. */
const PAGE_CASES: Record<string, { yes: Partial<CrawlerPageInput>; no?: Partial<CrawlerPageInput> }> = {
  s2xx: { yes: {}, no: { httpStatus: 404 } },
  s3xx: { yes: { httpStatus: 200, redirectUrl: "https://example.com/new" }, no: {} },
  s4xx: { yes: { httpStatus: 404 }, no: {} },
  s5xx: { yes: { httpStatus: 503 }, no: {} },
  no_answer: { yes: { httpStatus: null, error: "timeout" }, no: {} },
  slow: { yes: { ttfbMs: 1500 }, no: { ttfbMs: 300 } },
  thin: { yes: { words: 50 }, no: { words: 500 } },
  low_ratio: { yes: { textRatio: 0.02 }, no: { textRatio: 0.3 } },
  deep: { yes: { depth: 4 }, no: { depth: 3 } },
  title_missing: { yes: { title: null }, no: {} },
  title_short: { yes: { title: "Short" }, no: {} },
  title_long: { yes: { title: "x".repeat(80) }, no: {} },
  desc_missing: { yes: { description: "" }, no: {} },
  desc_short: { yes: { description: "Too short" }, no: {} },
  desc_long: { yes: { description: "y".repeat(200) }, no: {} },
  h1_missing: { yes: { h1Count: 0, h1: null }, no: {} },
  h1_multiple: { yes: { h1Count: 2 }, no: {} },
  h2_missing: { yes: { h2Count: 0 }, no: {} },
  heading_empty: { yes: { emptyHeadings: 1 }, no: {} },
  heading_jump: { yes: { headingJumps: 2 }, no: {} },
  canonical_missing: { yes: { canonical: null }, no: {} },
  canonical_mismatch: { yes: { canonical: "https://example.com/other" }, no: { canonical: "https://example.com/no#top" } },
  noindex: { yes: { noindex: true }, no: {} },
  nofollow: { yes: { nofollow: true }, no: {} },
  not_in_sitemap: { yes: { inSitemap: false }, no: {} },
  schema_has: { yes: { schemaTypeCount: 2 }, no: { schemaTypeCount: 0 } },
  schema_missing: { yes: { schemaTypeCount: 0 }, no: { schemaTypeCount: 2 } },
  og_missing: { yes: { og: 0 }, no: {} },
  og_incomplete: { yes: { og: OG_TITLE | OG_IMAGE }, no: { og: 0 } },
  twitter_missing: { yes: { tw: 0 }, no: {} },
  twitter_incomplete: { yes: { tw: TW_CARD }, no: { tw: 0 } },
  img_no_alt: { yes: { imagesNoAltCount: 3 }, no: {} },
  hsts_missing: { yes: { sec: SEC_CSP }, no: { sec: SEC_CSP | SEC_HSTS } },
  csp_missing: { yes: { sec: SEC_HSTS }, no: {} },
  xfo_missing: { yes: { sec: SEC_HSTS }, no: {} },
  xcto_missing: { yes: { sec: SEC_HSTS }, no: {} },
};

test("every pages filter has a matching and a non-matching row", () => {
  const ids = crawlerFilterDefs("pages").map((f) => f.id);
  for (const [id, c] of Object.entries(PAGE_CASES)) {
    assert.ok(ids.includes(id), `${id} is a filter of the contract`);
    const yes = uniq("yes", c.yes);
    const no = uniq("no", c.no ?? {});
    const got = matching([yes, no], id);
    assert.ok(got.includes(yes.url), `${id} should match its row`);
    if (c.no) assert.ok(!got.includes(no.url), `${id} should not match the clean row`);
  }
  // The healthy page of the table above matches none of the problem filters.
  const clean = analyzePages([page()])[0];
  assert.deepEqual(clean.issues, []);
});

test("hsts is only judged on https pages", () => {
  const http = page({ url: "http://example.com/a", canonical: "http://example.com/a", sec: SEC_CSP });
  assert.deepEqual(matching([http], "hsts_missing"), []);
});

test("duplicate title, description, H1 and canonical need two read pages and ignore case and spacing", () => {
  const a = page({ url: "https://example.com/1", title: "Same  Title for the pages here today", description: "Same description. ".repeat(6), h1: "Same H1", canonical: "https://example.com/c" });
  const b = page({ url: "https://example.com/2", title: "same title for the pages here today", description: "same description. ".repeat(6), h1: "same h1", canonical: "https://example.com/c" });
  const c = page({ url: "https://example.com/3" });
  for (const id of ["title_dup", "desc_dup", "h1_dup", "canonical_dup"]) {
    assert.deepEqual(matching([a, b, c], id), [a.url, b.url], id);
    assert.deepEqual(matching([a, c], id), [], `${id} needs a second page`);
  }
  // A page that was not read does not make a read page a duplicate.
  const broken = page({ url: "https://example.com/4", title: a.title, httpStatus: 404 });
  assert.deepEqual(matching([a, broken], "title_dup"), []);
});

test("content filters only match read pages", () => {
  const redirect = page({ url: "https://example.com/r", redirectUrl: "https://example.com/new", title: null, ttfbMs: 5000, noindex: true });
  const failed = page({ url: "https://example.com/f", httpStatus: 500, title: null, ttfbMs: 5000 });
  const a = analyzePages([redirect, failed]);
  for (const x of a) {
    for (const id of ["title_missing", "slow", "noindex", "deep", "desc_missing", "csp_missing"]) assert.ok(!x.matched.has(id), id);
  }
  assert.ok(a[0].matched.has("s3xx"));
  assert.ok(a[1].matched.has("s5xx"));
  assert.deepEqual(a[1].issues, ["s5xx"]);
});

test("status filters: 3xx by redirect or by status, 2xx excludes redirects", () => {
  const byStatus = page({ url: "https://example.com/301", httpStatus: 301, redirectUrl: null });
  const byRedirect = page({ url: "https://example.com/rd", httpStatus: 200, redirectUrl: "https://example.com/z" });
  assert.deepEqual(matching([byStatus, byRedirect], "s3xx"), [byStatus.url, byRedirect.url]);
  assert.deepEqual(matching([byStatus, byRedirect], "s2xx"), []);
});

test("facts that are not known never match a needsNewScan filter", () => {
  const needs = crawlerFilterDefs("pages").filter((f) => f.needsNewScan).map((f) => f.id);
  assert.ok(needs.length > 5);
  const old = oldPage();
  const a = analyzePages([old])[0];
  for (const id of needs) assert.ok(!a.matched.has(id), `${id} must not match an unknown fact`);
  assert.deepEqual(a.issues, []);
  // The same facts at zero do match: unknown is not zero.
  const zero = analyzePages([page({ words: 0, schemaTypeCount: 0, og: 0, tw: 0, sec: 0, h2Count: 0 })])[0];
  for (const id of ["thin", "schema_missing", "og_missing", "twitter_missing", "csp_missing", "h2_missing"]) assert.ok(zero.matched.has(id), id);
});

test("issues are listed in the order of the contract's groups", () => {
  const p = page({ httpStatus: 200, ttfbMs: 2000, title: null, h1Count: 0, h1: null, canonical: null, imagesNoAltCount: 2, depth: 6 });
  const a = analyzePages([p])[0];
  assert.deepEqual(a.issues, ["slow", "deep", "title_missing", "h1_missing", "canonical_missing", "img_no_alt"]);
  // noindex is a filter but not an issue.
  assert.ok(!analyzePages([page({ noindex: true })])[0].issues.includes("noindex"));
  assert.ok(analyzePages([p])[0].matched.has("issues"));
  assert.deepEqual(pageRow(a).issues, a.issues);
});

test("counts hold every filter id of the tab, zero when nothing matches, and ignore the search", () => {
  const pages = [uniq("1"), uniq("2", { httpStatus: 404 })];
  const v = viewPages(analyzePages(pages), PARAMS({ q: "nothing-matches" }));
  const ids = crawlerFilterDefs("pages").map((f) => f.id);
  assert.deepEqual(Object.keys(v.counts).sort(), ids.slice().sort());
  assert.equal(v.counts.all, 2);
  assert.equal(v.counts.s4xx, 1);
  assert.equal(v.counts.issues, 1);
  assert.equal(v.counts.noindex, 0);
  assert.equal(v.total, 0);
  for (const tab of ["pages", "links", "images"] as CrawlerTab[]) {
    const all = CRAWLER_FILTER_GROUPS[tab].flatMap((g) => g.filters.map((f) => f.id));
    const counted = tab === "pages" ? viewPages([], PARAMS()) : viewItems(tab, [], PARAMS({ tab }));
    assert.deepEqual(Object.keys(counted.counts).sort(), all.sort());
    assert.ok(Object.values(counted.counts).every((n) => n === 0));
  }
});

test("search matches url and title case-insensitively", () => {
  const a = page({ url: "https://example.com/Blog/Post", title: "Hello World" });
  const b = page({ url: "https://example.com/shop", title: "Cart" });
  const all = analyzePages([a, b]);
  assert.deepEqual(viewPages(all, PARAMS({ q: "blog/post" })).rows.map((r) => r.item.url), [a.url]);
  assert.deepEqual(viewPages(all, PARAMS({ q: "WORLD" })).rows.map((r) => r.item.url), [a.url]);
  assert.equal(viewPages(all, PARAMS({ q: "zzz" })).total, 0);
  // Search is on url only for items.
  const items = analyzeItems("links", [item({ url: "https://example.com/Docs" }), item({ url: "https://other.test/" })]);
  assert.equal(viewItems("links", items, PARAMS({ tab: "links", q: "docs" })).total, 1);
});

test("sort: default is issues desc, ties are broken by url, null values go last", () => {
  const mk = uniq;
  const pages = [mk("b"), mk("a"), mk("c", { title: null }), mk("d", { words: null, ttfbMs: null })];
  const all = analyzePages(pages);
  const urls = (p: Record<string, string>, f?: Analyzed<CrawlerPageInput>[]) => viewPages(f ?? all, PARAMS(p)).rows.map((r) => r.item.url.slice(-1));
  assert.deepEqual(urls({}), ["c", "a", "b", "d"]);
  assert.deepEqual(urls({ sort: "url" }), ["a", "b", "c", "d"]);
  assert.deepEqual(urls({ sort: "url", dir: "desc" }), ["d", "c", "b", "a"]);
  assert.deepEqual(urls({ sort: "words" }), ["a", "b", "c", "d"]);
  assert.deepEqual(urls({ sort: "words", dir: "asc" }), ["a", "b", "c", "d"]);
  assert.deepEqual(urls({ sort: "ttfb", dir: "asc" }), ["a", "b", "c", "d"]);
  const unknown = PARAMS({ sort: "nonsense", dir: "sideways", filter: "nope", tab: "nope" });
  assert.equal(unknown.sort, "issues");
  assert.equal(unknown.dir, "desc");
  assert.equal(unknown.filter, "all");
  assert.equal(unknown.tab, "pages");
  for (const tab of ["pages", "links", "images"] as CrawlerTab[]) assert.equal(PARAMS({ tab }).sort, CRAWLER_SORTS[tab][0]);
  assert.equal(PARAMS({ sort: "url" }).dir, "asc");
  assert.equal(PARAMS({ tab: "links", sort: "status" }).dir, "asc");
});

test("paging: 50 per page, page is clamped", () => {
  const pages: CrawlerPageInput[] = [];
  for (let i = 0; i < 120; i += 1) pages.push(page({ url: `https://example.com/p${String(i).padStart(3, "0")}` }));
  const all = analyzePages(pages);
  const p1 = viewPages(all, PARAMS({ sort: "url" }));
  assert.equal(p1.total, 120);
  assert.equal(p1.page, 1);
  assert.equal(p1.rows.length, CRAWLER_PAGE_SIZE);
  const p3 = viewPages(all, PARAMS({ sort: "url", page: "3" }));
  assert.equal(p3.rows.length, 20);
  assert.equal(p3.rows[0].item.url, "https://example.com/p100");
  const far = viewPages(all, PARAMS({ sort: "url", page: "99" }));
  assert.equal(far.page, 3);
  assert.equal(PARAMS({ page: "-4" }).page, 1);
  assert.equal(PARAMS({ page: "abc" }).page, 1);
  const none = viewPages(all, PARAMS({ q: "zzz" }));
  assert.equal(none.page, 1);
  assert.equal(none.rows.length, 0);
  const unpaged = viewPages(all, PARAMS({ sort: "url" }), false);
  assert.equal(unpaged.rows.length, 120);
});

test("link filters", () => {
  const rows = [
    item({ url: "https://example.com/ok" }),
    item({ url: "https://example.com/gone", httpStatus: 404 }),
    item({ url: "https://example.com/err", httpStatus: 500 }),
    item({ url: "https://example.com/moved", httpStatus: 301 }),
    item({ url: "https://example.com/moved2", httpStatus: 200, redirectUrl: "https://example.com/ok" }),
    item({ url: "https://other.test/dead", internal: false, httpStatus: null, error: "dns" }),
    item({ url: "https://other.test/skip", internal: false, httpStatus: null, checked: false }),
    item({ url: "https://example.com/empty", emptyAnchors: 2 }),
  ];
  const all = analyzeItems("links", rows);
  const ids = (f: string) => viewItems("links", all, PARAMS({ tab: "links", filter: f, sort: "url" })).rows.map((r) => r.item.url.replace(/^https:\/\//, ""));
  assert.deepEqual(ids("internal"), ["example.com/empty", "example.com/err", "example.com/gone", "example.com/moved", "example.com/moved2", "example.com/ok"]);
  assert.deepEqual(ids("external"), ["other.test/dead", "other.test/skip"]);
  assert.deepEqual(ids("s2xx"), ["example.com/empty", "example.com/ok"]);
  assert.deepEqual(ids("s3xx"), ["example.com/moved", "example.com/moved2"]);
  assert.deepEqual(ids("s4xx"), ["example.com/gone"]);
  assert.deepEqual(ids("s5xx"), ["example.com/err"]);
  assert.deepEqual(ids("broken"), ["example.com/err", "example.com/gone", "other.test/dead"]);
  assert.deepEqual(ids("unchecked"), ["other.test/skip"]);
  assert.deepEqual(ids("anchor_empty"), ["example.com/empty"]);
  assert.deepEqual(ids("issues"), ["example.com/empty", "example.com/err", "example.com/gone", "other.test/dead"]);
  const gone = all.find((a) => a.item.httpStatus === 404)!;
  assert.deepEqual(gone.issues, ["s4xx", "broken"]);
  assert.equal(viewItems("links", all, PARAMS({ tab: "links" })).counts.all, 8);
});

test("image filters", () => {
  const rows = [
    item({ url: "https://example.com/a.png", flagged: 2, noAlt: 1, noDimensions: 0, noSrcset: 2 }),
    item({ url: "https://example.com/b.jpg", flagged: 1, noAlt: 0, noDimensions: 1, noSrcset: 0 }),
    item({ url: "https://cdn.test/c.SVG?v=1", internal: false, flagged: 0 }),
    item({ url: "https://example.com/d.png", httpStatus: 404, flagged: 1 }),
  ];
  const all = analyzeItems("images", rows);
  const urls = (f: string) => viewItems("images", all, PARAMS({ tab: "images", filter: f, sort: "url" })).rows.map((r) => r.item.url.split("/").pop());
  assert.deepEqual(urls("alt_missing"), ["a.png"]);
  assert.deepEqual(urls("alt_has"), ["b.jpg", "d.png"]);
  assert.deepEqual(urls("dim_missing"), ["b.jpg"]);
  assert.deepEqual(urls("dim_has"), ["a.png", "d.png"]);
  assert.deepEqual(urls("srcset_missing"), ["a.png"]);
  assert.deepEqual(urls("srcset_has"), ["b.jpg", "d.png"]);
  assert.deepEqual(urls("external"), ["c.SVG?v=1"]);
  assert.deepEqual(urls("svg"), ["c.SVG?v=1"]);
  assert.deepEqual(urls("s4xx"), ["d.png"]);
  assert.deepEqual(urls("broken"), ["d.png"]);
  assert.deepEqual(urls("issues"), ["a.png", "b.jpg", "d.png"]);
  const flagless = all.find((a) => a.item.url.includes("SVG"))!;
  assert.equal(itemRow(flagless, []).flagsKnown, false);
  assert.deepEqual(flagless.issues, []);
  const a = all[0];
  assert.deepEqual(a.issues, ["alt_missing"]);
  assert.equal(itemRow(a, []).flagsKnown, true);
});

test("item sort: sources desc by default, then url", () => {
  const all = analyzeItems("links", [item({ url: "https://example.com/b", sourcePages: 1 }), item({ url: "https://example.com/a", sourcePages: 1 }), item({ url: "https://example.com/c", sourcePages: 9 })]);
  assert.deepEqual(viewItems("links", all, PARAMS({ tab: "links" })).rows.map((r) => r.item.url.slice(-1)), ["c", "a", "b"]);
  assert.deepEqual(viewItems("links", all, PARAMS({ tab: "links", sort: "sources", dir: "asc" })).rows.map((r) => r.item.url.slice(-1)), ["a", "b", "c"]);
});

test("parseSources keeps well formed entries only, at most 20", () => {
  const many = Array.from({ length: 30 }, (_, i) => ({ url: `https://example.com/${i}`, anchor: i % 2 ? "text" : "", area: "content" }));
  const out = parseSources([...many, { nope: 1 }, null]);
  assert.equal(out.length, 20);
  assert.equal(out[0].anchor, null);
  assert.equal(out[1].anchor, "text");
  assert.deepEqual(parseSources("x"), []);
  assert.deepEqual(parseSources(null), []);
});

test("CSV rows: pages", () => {
  const a = analyzePages([uniq("=bad", { title: `=${LONG_TITLE}`, ttfbMs: 1500, noindex: true })])[0];
  const row = pageCsvRow(pageRow(a));
  assert.deepEqual(row, ["https://example.com/=bad", `=${LONG_TITLE}`, 200, 1500, 800, 1, 3, 5, 2, 4, 0, true, "หน้าช้า"]);
  const body = crawlerCsv("pages", [pageRow(a)]);
  assert.ok(body.startsWith("﻿URL,Title,Status,Response (ms),Words,Depth,Inlinks,Internal links,External links,Images,Images without alt,In sitemap,Issues\r\n"));
  assert.ok(body.includes(`'=${LONG_TITLE}`), "a formula title is quoted");
  // Unknown facts are an empty cell, an error replaces the status.
  const old = pageCsvRow(pageRow(analyzePages([oldPage({ httpStatus: null, error: "timeout", ttfbMs: null })])[0]));
  assert.equal(old[2], "timeout");
  assert.equal(old[3], null);
  assert.equal(old[4], null);
  assert.equal(old[7], null);
});

test("CSV rows: links and images", () => {
  const sources = Array.from({ length: 25 }, (_, i) => ({ url: `https://example.com/s${i}`, anchor: null, area: "content" }));
  const link = analyzeItems("links", [item({ url: "https://example.com/gone", httpStatus: 404, emptyAnchors: 1, sourcePages: 25 })])[0];
  const lr = itemRow(link, parseSources(sources));
  const lrow = itemCsvRow("links", lr);
  assert.deepEqual(lrow.slice(0, 7), ["https://example.com/gone", "internal", 404, null, 25, 1, "Client error (4xx) | ลิงก์เสีย | anchor ว่าง"]);
  assert.equal(String(lrow[7]).split(" | ").length, 20);
  const body = crawlerCsv("links", [lr]);
  assert.ok(body.startsWith("﻿URL,Scope,Status,Redirects to,Source pages,Empty anchors,Issues,Example source pages\r\n"));

  const img = analyzeItems("images", [item({ url: "https://cdn.test/a.png", internal: false, flagged: 1, noAlt: 1, noDimensions: 0, noSrcset: 1 })])[0];
  const irow = itemCsvRow("images", itemRow(img, []));
  assert.deepEqual(irow, ["https://cdn.test/a.png", "external", 200, 2, 1, 0, 1, "ไม่มี alt", ""]);
  const noFlags = analyzeItems("images", [item({ flagged: 0 })])[0];
  const nrow = itemCsvRow("images", itemRow(noFlags, []));
  assert.deepEqual(nrow.slice(4, 7), [null, null, null]);
  assert.ok(crawlerCsv("images", []).startsWith("﻿URL,Scope,Status,Source pages,Without alt,Without dimensions,Without srcset,Issues,Example source pages\r\n"));
});
