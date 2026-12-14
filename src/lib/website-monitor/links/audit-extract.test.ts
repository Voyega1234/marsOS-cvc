import test from "node:test";
import assert from "node:assert/strict";
import { MAX_FACT_TEXT, MAX_HREFLANG, MAX_IMAGES_NO_ALT_LISTED, MAX_MIXED_LISTED, MAX_RESOURCES_PER_PAGE } from "./audit-model";
import { countWords, extractPageFacts } from "./audit-extract";
import { IMG_HAS_ALT, IMG_HAS_DIMENSIONS, IMG_HAS_SRCSET, OG_ALL, OG_DESCRIPTION, OG_IMAGE, OG_TITLE, OG_URL, TW_ALL, TW_CARD, TW_DESCRIPTION, TW_IMAGE, TW_TITLE } from "./crawler-types";

const PAGE = "https://example.com/blog/post/";

test("title, description, h1 and counts are read with whitespace collapsed", () => {
  const f = extractPageFacts(
    `<head><title>  My \n  title </title><meta name="description" content=" A   short  text "></head>
     <body><h1> First  heading </h1><h1>Second</h1></body>`,
    PAGE,
    null,
  );
  assert.equal(f.title, "My title");
  assert.equal(f.description, "A short text");
  assert.equal(f.h1, "First heading");
  assert.equal(f.h1Count, 2);
});

test("missing or empty values give null and zero", () => {
  const f = extractPageFacts(`<head><title>   </title><meta name="description" content=""></head><body></body>`, PAGE, null);
  assert.equal(f.title, null);
  assert.equal(f.description, null);
  assert.equal(f.h1, null);
  assert.equal(f.h1Count, 0);
  assert.equal(f.canonical, null);
  assert.equal(f.ogUrl, null);
  assert.deepEqual(f.hreflang, []);
});

test("text is cut to MAX_FACT_TEXT", () => {
  const f = extractPageFacts(`<title>${"a".repeat(MAX_FACT_TEXT + 50)}</title>`, PAGE, null);
  assert.equal(f.title?.length, MAX_FACT_TEXT);
});

test("canonical and og:url are absolute and resolved against the page", () => {
  const f = extractPageFacts(
    `<head><link rel="canonical" href="/blog/post-c#x"><meta property="og:url" content="https://example.com/og/"></head>`,
    PAGE,
    null,
  );
  assert.equal(f.canonical, "https://example.com/blog/post-c");
  assert.equal(f.ogUrl, "https://example.com/og/");
  const g = extractPageFacts(`<link rel="canonical" href="mailto:a@example.com">`, PAGE, null);
  assert.equal(g.canonical, null);
});

test("<base href> is used to resolve URLs", () => {
  const f = extractPageFacts(
    `<head><base href="https://cdn.example.com/docs/"><link rel="canonical" href="main"></head><body><img src="a.png"></body>`,
    PAGE,
    null,
  );
  assert.equal(f.canonical, "https://cdn.example.com/docs/main");
  assert.deepEqual(f.resources.filter((r) => r.area === "image").map((r) => r.url), ["https://cdn.example.com/docs/a.png"]);
});

test("robots meta, googlebot meta and X-Robots-Tag set noindex / nofollow", () => {
  assert.deepEqual(
    [extractPageFacts(`<meta name="robots" content="noindex, follow">`, PAGE, null)].map((f) => [f.noindex, f.nofollow])[0],
    [true, false],
  );
  assert.deepEqual(
    [extractPageFacts(`<meta name="googlebot" content="NoFollow">`, PAGE, null)].map((f) => [f.noindex, f.nofollow])[0],
    [false, true],
  );
  assert.deepEqual(
    [extractPageFacts(`<meta name="robots" content="none">`, PAGE, null)].map((f) => [f.noindex, f.nofollow])[0],
    [true, true],
  );
  const h = extractPageFacts(`<body></body>`, PAGE, "noindex, nofollow");
  assert.equal(h.noindex, true);
  assert.equal(h.nofollow, true);
  const none = extractPageFacts(`<meta name="robots" content="index, follow">`, PAGE, "all");
  assert.equal(none.noindex, false);
  assert.equal(none.nofollow, false);
});

test("hreflang entries are read, lower cased and limited", () => {
  const f = extractPageFacts(
    `<link rel="alternate" hreflang="TH-th" href="/th/"><link rel="alternate" hreflang="x-default" href="https://example.com/">
     <link rel="alternate" href="/feed"><link rel="alternate" hreflang="en">`,
    PAGE,
    null,
  );
  assert.deepEqual(f.hreflang, [
    { lang: "th-th", url: "https://example.com/th/" },
    { lang: "x-default", url: "https://example.com/" },
  ]);
  const many = Array.from({ length: MAX_HREFLANG + 10 }, (_, i) => `<link rel="alternate" hreflang="l${i}" href="/l${i}">`).join("");
  assert.equal(extractPageFacts(many, PAGE, null).hreflang.length, MAX_HREFLANG);
});

test("images without alt are listed; decorative ones, data URIs and images with alt are left out", () => {
  const html = `<body>
    <img src="/a.png"><img src="/b.png" alt="  "><img src="/c.png" alt="Fine">
    <img src="/d.png" role="presentation"><img src="/e.png" role="none"><img src="/f.png" aria-hidden="true">
    <img src="/g.png" width="1"><img src="/h.png" height="1">
    <img src="data:image/gif;base64,AAAA"><img alt="no src"><img src="/a.png">
  </body>`;
  const f = extractPageFacts(html, PAGE, null);
  assert.deepEqual(f.imagesNoAlt, ["https://example.com/a.png", "https://example.com/b.png"]);
  assert.equal(f.imagesNoAltCount, 2);
});

test("a lazy image uses the first URL of data-src when src is missing or a data URI", () => {
  const f = extractPageFacts(
    `<img data-src="/lazy1.jpg 1x, /lazy2.jpg 2x"><img src="data:image/gif;base64,AAAA" data-src="/lazy3.jpg">`,
    PAGE,
    null,
  );
  assert.deepEqual(f.imagesNoAlt, ["https://example.com/lazy1.jpg", "https://example.com/lazy3.jpg"]);
  assert.deepEqual(f.resources.map((r) => r.url), ["https://example.com/lazy1.jpg", "https://example.com/lazy3.jpg"]);
});

test("the no-alt list is limited but the count is not", () => {
  const html = Array.from({ length: MAX_IMAGES_NO_ALT_LISTED + 5 }, (_, i) => `<img src="/i${i}.png">`).join("");
  const f = extractPageFacts(html, PAGE, null);
  assert.equal(f.imagesNoAlt.length, MAX_IMAGES_NO_ALT_LISTED);
  assert.equal(f.imagesNoAltCount, MAX_IMAGES_NO_ALT_LISTED + 5);
});

test("resources carry their area once per url and area", () => {
  const html = `<head>
    <link rel="stylesheet" href="/s.css"><link rel="preload stylesheet" href="/s2.css"><link rel="stylesheet" href="/s.css">
    <script src="/app.js"></script><script src="/app.js"></script><script>inline()</script>
    <link rel="canonical" href="https://example.com/canon/">
    <link rel="alternate" hreflang="th" href="/th/"><link rel="alternate" hreflang="en" href="${PAGE}">
  </head><body><img src="/x.png"><img src="/x.png" alt="x"><img src="data:image/png;base64,AA"></body>`;
  const f = extractPageFacts(html, PAGE, null);
  const pairs = f.resources.map((r) => `${r.area} ${r.url}`);
  assert.deepEqual(pairs.sort(), [
    "canonical https://example.com/canon/",
    "hreflang https://example.com/th/",
    "image https://example.com/x.png",
    "script https://example.com/app.js",
    "style https://example.com/s.css",
    "style https://example.com/s2.css",
  ]);
});

test("the canonical equal to the page is not a resource", () => {
  const f = extractPageFacts(`<link rel="canonical" href="${PAGE}">`, PAGE, null);
  assert.equal(f.canonical, PAGE);
  assert.deepEqual(f.resources, []);
});

test("resources are limited", () => {
  const html = Array.from({ length: MAX_RESOURCES_PER_PAGE + 20 }, (_, i) => `<script src="/s${i}.js"></script>`).join("");
  assert.equal(extractPageFacts(html, PAGE, null).resources.length, MAX_RESOURCES_PER_PAGE);
});

test("mixed content is listed on https pages only", () => {
  const html = `<img src="http://example.com/a.png"><script src="http://example.com/a.js"></script>
    <link rel="stylesheet" href="http://example.com/a.css"><img src="https://example.com/ok.png"><a href="http://example.com/link">l</a>`;
  const https = extractPageFacts(html, "https://example.com/", null);
  assert.deepEqual(https.mixedContent, ["http://example.com/a.png", "http://example.com/a.js", "http://example.com/a.css"]);
  const http = extractPageFacts(html, "http://example.com/", null);
  assert.deepEqual(http.mixedContent, []);
});

test("mixed content is limited", () => {
  const html = Array.from({ length: MAX_MIXED_LISTED + 5 }, (_, i) => `<img src="http://example.com/${i}.png">`).join("");
  assert.equal(extractPageFacts(html, "https://example.com/", null).mixedContent.length, MAX_MIXED_LISTED);
});

test("never throws and gives empty facts for broken input", () => {
  for (const html of ["", "<<<>>>", "<html><title>", "\u0000\u0000"]) {
    const f = extractPageFacts(html, PAGE, null);
    assert.equal(f.h1Count, 0);
    assert.deepEqual(f.resources, []);
  }
  assert.doesNotThrow(() => extractPageFacts("<img src='x'>", "not a url", null));
});

// ---------------------------------------------------------------------------
// Crawler facts
// ---------------------------------------------------------------------------

test("words: English is counted exactly and script, style and noscript text is left out", () => {
  const f = extractPageFacts(
    `<html><head><title>Ignored title</title><style>.a{color:red}</style></head>
     <body><script>var x = "one two three";</script><noscript>no script text</noscript><svg><text>svg words</text></svg>
     <p>One two three</p><div>four &amp; five</div></body></html>`,
    PAGE,
    null,
  );
  // "four & five": the entity is decoded, the "&" alone is not a word.
  assert.equal(f.crawl?.words, 5);
});

test("words: a Thai paragraph is segmented, not counted by spaces and not by characters", () => {
  const text = "ฉันกินข้าวที่บ้านกับเพื่อนทุกวันเพราะอาหารอร่อยมากและราคาไม่แพงเลยสักนิด";
  const f = extractPageFacts(`<body><p>${text}</p></body>`, PAGE, null);
  const words = f.crawl?.words ?? 0;
  assert.ok(words > 5, `expected several words, got ${words}`);
  assert.ok(words < text.length / 2, `expected far fewer words than characters, got ${words}`);
});

test("countWords: empty text is zero and mixed text counts both scripts", () => {
  assert.equal(countWords(""), 0);
  assert.ok(countWords("hello world ทดสอบการนับคำ") >= 4);
});

test("textRatio is visible text over HTML size, 3 decimals, never above 1", () => {
  const html = `<body><script>${"x".repeat(900)}</script><p>${"a".repeat(100)}</p></body>`;
  const f = extractPageFacts(html, PAGE, null);
  const expected = Math.round((100 / html.length) * 1000) / 1000;
  assert.equal(f.crawl?.textRatio, expected);
  assert.ok((f.crawl?.textRatio ?? 2) <= 1);
  assert.equal(extractPageFacts("", PAGE, null).crawl?.textRatio, 0);
  assert.equal(extractPageFacts("a", PAGE, null).crawl?.textRatio, 1);
});

test("headings: h2 count, empty headings and level jumps", () => {
  const f = extractPageFacts(
    `<body><h1>Title</h1><h2>A</h2><h4>Skips one</h4><h2></h2><h3> </h3>
     <h2><img src="/a.png" alt="Logo"></h2><h2><img src="/b.png" alt=""></h2><h6>Deep</h6></body>`,
    PAGE,
    null,
  );
  assert.equal(f.crawl?.h2Count, 4);
  // Empty: the second h2, the blank h3 and the h2 with an image without alt text.
  assert.equal(f.crawl?.emptyHeadings, 3);
  // h2 -> h4 and h2 -> h6 (after the h2 with the empty-alt image); h4 -> h2 and the rest go up or stay within one level.
  assert.equal(f.crawl?.headingJumps, 2);
  const none = extractPageFacts(`<body><h2>First heading may be any level</h2><h3>x</h3></body>`, PAGE, null);
  assert.equal(none.crawl?.headingJumps, 0);
});

test("schemaTypes: JSON-LD with @graph, a broken JSON fallback, and microdata", () => {
  const f = extractPageFacts(
    `<head>
       <script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"WebSite"},{"@type":["Article","BlogPosting"]},{"@type":"Person"}]}</script>
       <script type="application/ld+json">{"@type":"Organization",}</script>
       <script type="text/javascript">{"@type":"NotSchema"}</script>
     </head>
     <body><div itemscope itemtype="https://schema.org/Product"></div><div itemtype="http://schema.org/Thing/Offer"></div></body>`,
    PAGE,
    null,
  );
  const types = f.crawl?.schemaTypes ?? [];
  for (const t of ["WebSite", "Article", "BlogPosting", "Person", "Organization", "Product", "Offer"]) assert.ok(types.includes(t), `missing ${t}`);
  assert.ok(!types.includes("NotSchema"));
  assert.equal(new Set(types).size, types.length);
});

test("schemaTypes is capped at 10 types of 60 characters", () => {
  const graph = Array.from({ length: 15 }, (_, i) => `{"@type":"T${i}"}`).join(",");
  const f = extractPageFacts(`<script type="application/ld+json">{"@graph":[${graph}]}</script>`, PAGE, null);
  assert.equal(f.crawl?.schemaTypes.length, 10);
  const long = extractPageFacts(`<script type="application/ld+json">{"@type":"${"x".repeat(100)}"}</script>`, PAGE, null);
  assert.equal(long.crawl?.schemaTypes[0].length, 60);
  assert.deepEqual(extractPageFacts(`<body></body>`, PAGE, null).crawl?.schemaTypes, []);
});

test("og and tw bits come from metas with a non-empty content", () => {
  const f = extractPageFacts(
    `<head><meta property="og:title" content="T"><meta property="og:description" content="  ">
       <meta property="og:image" content="https://example.com/i.png"><meta name="og:url" content="https://example.com/">
       <meta name="twitter:card" content="summary"><meta property="twitter:image" content="https://example.com/i.png"><meta name="twitter:title" content=""></head>`,
    PAGE,
    null,
  );
  assert.equal(f.crawl?.og, OG_TITLE | OG_IMAGE | OG_URL);
  assert.equal(f.crawl?.tw, TW_CARD | TW_IMAGE);
  const none = extractPageFacts(`<head></head>`, PAGE, null);
  assert.equal(none.crawl?.og, 0);
  assert.equal(none.crawl?.tw, 0);
  assert.ok(OG_ALL > 0 && TW_ALL > 0 && OG_DESCRIPTION > 0 && TW_TITLE > 0 && TW_DESCRIPTION > 0);
});

test("image flags: alt, dimensions and srcset, and the same URL is ANDed", () => {
  const f = extractPageFacts(
    `<body>
       <img src="/full.png" alt="x" width="10" height="10" srcset="/full-2x.png 2x">
       <img src="/bare.png">
       <img src="/deco.png" role="presentation">
       <img src="/one.png" width="1" height="20" alt="">
       <picture><source srcset="/p.webp"><img src="/pic.png" alt="p"></picture>
       <img src="/twice.png" alt="x" width="5" height="5" srcset="/t.png 2x"><img src="/twice.png" width="5">
       <img src="data:image/gif;base64,AAAA"><img src="">
     </body>`,
    PAGE,
    null,
  );
  const flags = new Map(f.resources.filter((r) => r.area === "image").map((r) => [r.url, r.flags]));
  assert.equal(flags.get("https://example.com/full.png"), IMG_HAS_ALT | IMG_HAS_DIMENSIONS | IMG_HAS_SRCSET);
  assert.equal(flags.get("https://example.com/bare.png"), 0);
  // Decorative: counted as having alt, exactly like the no-alt count.
  assert.equal(flags.get("https://example.com/deco.png"), IMG_HAS_ALT);
  // A one pixel wide image is decorative too, so it counts as having alt.
  assert.equal(flags.get("https://example.com/one.png"), IMG_HAS_ALT | IMG_HAS_DIMENSIONS);
  assert.equal(flags.get("https://example.com/pic.png"), IMG_HAS_ALT | IMG_HAS_SRCSET);
  assert.equal(flags.get("https://example.com/twice.png"), 0);
  assert.equal(f.crawl?.images, 6);
  // The no-alt list is unchanged by the flags: the same images are in it.
  assert.deepEqual(f.imagesNoAlt.slice().sort(), ["https://example.com/bare.png", "https://example.com/twice.png"]);
  // Other resources carry no flags.
  assert.ok(f.resources.filter((r) => r.area !== "image").every((r) => r.flags === undefined));
});

test("the same image with and without alt is missing its alt flag when any occurrence lacks it", () => {
  const f = extractPageFacts(`<img src="/a.png" alt="ok"><img src="/a.png" alt="">`, PAGE, null);
  assert.equal(f.imagesNoAltCount, 1);
  assert.equal((f.resources[0].flags ?? 0) & IMG_HAS_ALT, 0);
});

test("garbage input never throws and still gives crawl facts or empty facts", () => {
  for (const html of ["", "<<<>>>", "<div", "\u0000\u0000", "<h1><h2><img <script>", "<script type=application/ld+json>{{{</script>", "x".repeat(100_000)]) {
    const f = extractPageFacts(html, PAGE, null);
    assert.equal(typeof f.h1Count, "number");
  }
});
