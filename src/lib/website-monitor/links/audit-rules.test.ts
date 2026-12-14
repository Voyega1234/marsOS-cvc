import test from "node:test";
import assert from "node:assert/strict";
import type { AuditPrevious, AuditRefInput, AuditUrlInput, EvaluateResult, PageFacts } from "./audit-model";
import { AUDIT_RULES, SLOW_PAGE_MS, TITLE_MAX_CHARS, DESCRIPTION_MAX_CHARS } from "./audit-types";
import { DESCRIPTION_MIN_CHARS, THIN_CONTENT_WORDS, TITLE_MIN_CHARS } from "./crawler-types";
import { computeDepths, computeInlinks, evaluateAudit, kindOf } from "./audit-rules";

const ORIGIN = "https://example.com";
const h = (path: string) => `h:${path}`;

function facts(path: string, o: Partial<PageFacts> = {}): PageFacts {
  return {
    title: `Title ${path}`,
    description: `Description ${path}`,
    h1: `Heading ${path}`,
    h1Count: 1,
    canonical: null,
    noindex: false,
    nofollow: false,
    ogUrl: null,
    hreflang: [],
    imagesNoAlt: [],
    imagesNoAltCount: 0,
    mixedContent: [],
    resources: [],
    ...o,
  };
}

function url(path: string, o: Partial<AuditUrlInput> = {}): AuditUrlInput {
  return {
    urlHash: h(path),
    url: `${ORIGIN}${path}`,
    internal: true,
    kind: "page",
    bodyRead: true,
    status: 200,
    error: null,
    redirectUrl: null,
    hops: 0,
    contentType: "text/html",
    ttfbMs: 100,
    inSitemap: false,
    facts: null,
    ...o,
  };
}

/** An internal HTML page. */
function page(path: string, f: Partial<PageFacts> = {}, o: Partial<AuditUrlInput> = {}): AuditUrlInput {
  return url(path, { facts: facts(path, f), ...o });
}

function ref(from: string, to: string, area = "content"): AuditRefInput {
  return { sourceHash: h(from), targetHash: h(to), area };
}

const NO_PREVIOUS: AuditPrevious = { hasPrevious: false, openIssues: [], crawledHashes: new Set() };

/** The rule ids produced by every run of this file. */
const producedRules = new Set<string>();

function run(urls: AuditUrlInput[], refs: AuditRefInput[] = [], previous: AuditPrevious = NO_PREVIOUS, truncated = false): EvaluateResult {
  const res = evaluateAudit({ homeHash: h("/"), urls, refs, truncated, previous });
  for (const i of res.issues) producedRules.add(i.rule);
  return res;
}

function ruleUrls(res: EvaluateResult, rule: string): string[] {
  return res.issues.filter((i) => i.rule === rule).map((i) => i.url.replace(ORIGIN, ""));
}

function detailOf(res: EvaluateResult, rule: string, path: string): string | null | undefined {
  return res.issues.find((i) => i.rule === rule && i.url === `${ORIGIN}${path}`)?.detail;
}

/** Home page that links to the given paths, so nothing is an orphan. */
function site(...others: AuditUrlInput[]): { urls: AuditUrlInput[]; refs: AuditRefInput[] } {
  const home = page("/");
  return { urls: [home, ...others], refs: others.map((o) => ref("/", o.url.replace(ORIGIN, ""))) };
}

// ---------- kindOf ----------

test("kindOf reads the content type first", () => {
  assert.equal(kindOf("text/html; charset=utf-8", `${ORIGIN}/x`), "page");
  assert.equal(kindOf("application/xhtml+xml", `${ORIGIN}/x`), "page");
  assert.equal(kindOf("image/png", `${ORIGIN}/x`), "image");
  assert.equal(kindOf("text/css", `${ORIGIN}/x`), "css");
  assert.equal(kindOf("application/javascript", `${ORIGIN}/x`), "js");
  assert.equal(kindOf("text/ecmascript", `${ORIGIN}/x`), "js");
  assert.equal(kindOf("application/pdf", `${ORIGIN}/x.js`), "other");
});

test("kindOf falls back to the path extension", () => {
  assert.equal(kindOf(null, `${ORIGIN}/a.PNG`), "image");
  for (const e of ["jpg", "jpeg", "gif", "webp", "svg", "avif", "ico"]) assert.equal(kindOf(null, `${ORIGIN}/a.${e}`), "image");
  assert.equal(kindOf(null, `${ORIGIN}/a.css`), "css");
  assert.equal(kindOf("", `${ORIGIN}/a.js`), "js");
  assert.equal(kindOf(null, `${ORIGIN}/a.mjs`), "js");
  assert.equal(kindOf(null, `${ORIGIN}/about`), "page");
  assert.equal(kindOf(null, `${ORIGIN}/`), "page");
  assert.equal(kindOf("application/octet-stream", `${ORIGIN}/a.html`), "page");
  assert.equal(kindOf(null, `${ORIGIN}/a.htm`), "page");
  assert.equal(kindOf(null, `${ORIGIN}/a.php`), "page");
  assert.equal(kindOf(null, `${ORIGIN}/a.zip`), "other");
  assert.equal(kindOf(null, "not a url"), "other");
});

// ---------- depth and inlinks ----------

test("depth is the number of clicks from home over clickable links; unreachable is absent", () => {
  const refs = [
    ref("/", "/a"),
    ref("/a", "/b", "menu"),
    ref("/b", "/c", "footer"),
    ref("/", "/img.png", "image"),
    ref("/c", "/d", "script"),
    ref("/", "/", "content"),
    ref("/a", "/b", "content"),
  ];
  const d = computeDepths(h("/"), refs);
  assert.equal(d.get(h("/")), 0);
  assert.equal(d.get(h("/a")), 1);
  assert.equal(d.get(h("/b")), 2);
  assert.equal(d.get(h("/c")), 3);
  assert.equal(d.has(h("/img.png")), false);
  assert.equal(d.has(h("/d")), false);
});

test("inlinks count distinct source pages, ignore self references and non-link areas", () => {
  const refs = [ref("/", "/a"), ref("/", "/a", "menu"), ref("/b", "/a", "footer"), ref("/a", "/a"), ref("/c", "/a", "image")];
  const inl = computeInlinks(refs);
  assert.equal(inl.get(h("/a")), 2);
  assert.equal(inl.get(h("/"))?? 0, 0);
});

test("pages carry depth and inlinks; unreachable pages have depth -1", () => {
  const s = site(page("/a"));
  const res = run([...s.urls, page("/lost", {}, { inSitemap: true })], [...s.refs, ref("/a", "/a")]);
  const byHash = new Map(res.pages.map((p) => [p.urlHash, p]));
  assert.equal(byHash.get(h("/"))?.depth, 0);
  assert.equal(byHash.get(h("/a"))?.depth, 1);
  assert.equal(byHash.get(h("/a"))?.inlinks, 1);
  assert.equal(byHash.get(h("/lost"))?.depth, -1);
  assert.equal(byHash.get(h("/lost"))?.inlinks, 0);
});

test("a file a page loads sits one step below the shallowest page that loads it", () => {
  const img = (path: string) => url(path, { kind: "image", bodyRead: false, contentType: "image/png" });
  const urls = [page("/"), page("/a"), page("/lost", {}, { inSitemap: true }), img("/deep.png"), img("/home.png"), img("/lost.png"), img("/linked.png")];
  const refs = [
    ref("/", "/a"),
    ref("/a", "/deep.png", "image"),
    ref("/", "/home.png", "image"),
    ref("/a", "/home.png", "image"),
    ref("/lost", "/lost.png", "image"),
    ref("/a", "/linked.png"),
    ref("/", "/linked.png", "image"),
  ];
  const res = run(urls, refs);
  const depthOf = (path: string) => res.pages.find((p) => p.urlHash === h(path))?.depth;
  assert.equal(depthOf("/deep.png"), 2);
  assert.equal(depthOf("/home.png"), 1);
  // Loaded only by a page nobody links to: still unreachable.
  assert.equal(depthOf("/lost.png"), -1);
  // A clickable link gives the click depth, the image reference does not shorten it.
  assert.equal(depthOf("/linked.png"), 2);
  assert.deepEqual(res.summary.depth.map((d) => d.depth), [-1, 0, 1, 2]);
});

// ---------- error rules ----------

test("page_404, page_4xx, page_5xx, page_timeout and their negatives", () => {
  const s = site(
    url("/gone", { status: 404 }),
    url("/gone410", { status: 410 }),
    url("/boom", { status: 500 }),
    url("/slow", { status: null, error: "timeout" }),
    url("/ok"),
    url("/forbidden", { status: 403 }),
    url("/ext404", { status: 404, internal: false }),
  );
  const res = run(s.urls, s.refs);
  assert.deepEqual(ruleUrls(res, "page_404"), ["/gone"]);
  assert.deepEqual(ruleUrls(res, "page_4xx"), ["/gone410"]);
  assert.deepEqual(ruleUrls(res, "page_5xx"), ["/boom"]);
  assert.deepEqual(ruleUrls(res, "page_timeout"), ["/slow"]);
  assert.equal(detailOf(res, "page_timeout", "/slow"), "หมดเวลา");
  assert.equal(res.issues.some((i) => i.url.endsWith("/forbidden") || i.url.endsWith("/ext404")), false);
});

test("a blocked URL (403, 429, challenge) never produces an issue", () => {
  const s = site(
    url("/b1", { status: 403, inSitemap: true }),
    url("/b2", { status: 429 }),
    url("/b3", { status: null, error: "challenge" }),
    page("/src"),
  );
  const res = run(s.urls, [...s.refs, ref("/src", "/b1"), ref("/src", "/b2"), ref("/src", "/b3"), ref("/src", "/b1", "image")]);
  assert.deepEqual(
    res.issues.filter((i) => ["/b1", "/b2", "/b3", "/src"].some((p) => i.url.endsWith(p)) && i.level === "error"),
    [],
  );
});

test("file_broken for images, css and js; a working file is fine", () => {
  const s = site(
    url("/a.png", { kind: "image", status: 404 }),
    url("/a.css", { kind: "css", status: 500 }),
    url("/a.js", { kind: "js", status: null, error: "dns" }),
    url("/b.png", { kind: "image" }),
  );
  const res = run(s.urls, s.refs);
  assert.deepEqual(ruleUrls(res, "file_broken").sort(), ["/a.css", "/a.js", "/a.png"]);
  assert.equal(detailOf(res, "file_broken", "/a.png"), "404");
});

test("redirect_broken replaces the page and file rules; a good redirect does not get it", () => {
  const s = site(
    url("/r1", { status: 404, redirectUrl: `${ORIGIN}/target`, hops: 1 }),
    url("/r2", { kind: "image", status: 404, redirectUrl: `${ORIGIN}/t.png`, hops: 1 }),
    url("/r3", { redirectUrl: `${ORIGIN}/fine`, hops: 1 }),
  );
  const res = run(s.urls, s.refs);
  assert.deepEqual(ruleUrls(res, "redirect_broken").sort(), ["/r1", "/r2"]);
  assert.equal(detailOf(res, "redirect_broken", "/r1"), `ไปที่ ${ORIGIN}/target (404)`);
  assert.deepEqual(ruleUrls(res, "page_404"), []);
  assert.deepEqual(ruleUrls(res, "file_broken"), []);
});

test("redirect_loop gets only itself", () => {
  const s = site(url("/loop", { status: null, error: "too_many_redirects", redirectUrl: `${ORIGIN}/loop`, hops: 6, inSitemap: true }));
  const res = run(s.urls, s.refs);
  assert.deepEqual(ruleUrls(res, "redirect_loop"), ["/loop"]);
  assert.deepEqual(res.issues.filter((i) => i.url.endsWith("/loop")).map((i) => i.rule), ["redirect_loop"]);
});

test("links_to_broken names up to 3 targets (internal and external) and counts the rest", () => {
  const src = page("/src");
  const targets = [
    url("/b1", { status: 404 }),
    url("/b2", { status: 500 }),
    url("/b3", { status: null, error: "timeout" }),
    url("/b4", { status: 404 }),
    url("/okpage"),
    url("/x", { status: 404, internal: false, url: "https://other.example.org/x", urlHash: "ext-x" }),
  ];
  const s = site(src);
  const refs = [...s.refs, ref("/src", "/b1"), ref("/src", "/b2"), ref("/src", "/b3"), ref("/src", "/b4"), ref("/src", "/okpage")];
  const res = run([...s.urls, ...targets], refs);
  assert.deepEqual(ruleUrls(res, "links_to_broken"), ["/src"]);
  assert.equal(
    detailOf(res, "links_to_broken", "/src"),
    `${ORIGIN}/b1 (404), ${ORIGIN}/b2 (500), ${ORIGIN}/b3 (หมดเวลา) และอีก 1 ลิงก์`,
  );
  const ext = run([...s.urls, targets[5]], [...s.refs, { sourceHash: h("/src"), targetHash: "ext-x", area: "content" }]);
  assert.equal(detailOf(ext, "links_to_broken", "/src"), "https://other.example.org/x (404)");
  const none = run([...s.urls, targets[4]], [...s.refs, ref("/src", "/okpage")]);
  assert.deepEqual(ruleUrls(none, "links_to_broken"), []);
});

test("broken_image and broken_css_js come from image / script / style references, not from links", () => {
  const s = site(page("/src"), url("/i.png", { kind: "image", status: 404 }), url("/a.js", { kind: "js", status: 404 }), url("/a.css", { kind: "css", status: 404 }));
  const refs = [...s.refs, ref("/src", "/i.png", "image"), ref("/src", "/a.js", "script"), ref("/src", "/a.css", "style")];
  const res = run(s.urls, refs);
  assert.deepEqual(ruleUrls(res, "broken_image"), ["/src"]);
  assert.deepEqual(ruleUrls(res, "broken_css_js"), ["/src"]);
  assert.match(detailOf(res, "broken_css_js", "/src") ?? "", /a\.js \(404\), .*a\.css \(404\)/);
  assert.equal(ruleUrls(res, "links_to_broken").includes("/src"), false);
  const ok = run([...s.urls.filter((u) => !u.url.endsWith("i.png")), url("/i.png", { kind: "image" })], refs);
  assert.deepEqual(ruleUrls(ok, "broken_image"), []);
});

test("title_missing applies to indexable pages only", () => {
  const s = site(page("/no-title", { title: null }), page("/noindex-no-title", { title: null, noindex: true }));
  const res = run(s.urls, s.refs);
  assert.deepEqual(ruleUrls(res, "title_missing"), ["/no-title"]);
});

test("noindex_in_sitemap", () => {
  const s = site(page("/n", { noindex: true }, { inSitemap: true }), page("/n2", { noindex: true }), page("/i", {}, { inSitemap: true }));
  const res = run(s.urls, s.refs);
  assert.deepEqual(ruleUrls(res, "noindex_in_sitemap"), ["/n"]);
});

test("sitemap_3xx and sitemap_broken", () => {
  const s = site(
    url("/old", { redirectUrl: `${ORIGIN}/new`, hops: 1, inSitemap: true }),
    url("/old2", { redirectUrl: `${ORIGIN}/new`, hops: 1 }),
    url("/dead", { status: 404, inSitemap: true }),
    url("/dead2", { status: 404 }),
    url("/blocked", { status: 403, inSitemap: true }),
  );
  const res = run(s.urls, s.refs);
  assert.deepEqual(ruleUrls(res, "sitemap_3xx"), ["/old"]);
  assert.equal(detailOf(res, "sitemap_3xx", "/old"), `ไปที่ ${ORIGIN}/new`);
  assert.deepEqual(ruleUrls(res, "sitemap_broken"), ["/dead"]);
});

test("canonical_broken and canonical_redirect", () => {
  const s = site(
    page("/a", { canonical: `${ORIGIN}/dead` }),
    page("/b", { canonical: `${ORIGIN}/moved` }),
    page("/c", { canonical: `${ORIGIN}/good` }),
    page("/d", { canonical: `${ORIGIN}/d/` }),
    url("/dead", { status: 404 }),
    url("/moved", { redirectUrl: `${ORIGIN}/new`, hops: 1 }),
    page("/good"),
  );
  const res = run(s.urls, s.refs);
  assert.deepEqual(ruleUrls(res, "canonical_broken"), ["/a"]);
  assert.equal(detailOf(res, "canonical_broken", "/a"), `${ORIGIN}/dead (404)`);
  assert.deepEqual(ruleUrls(res, "canonical_redirect"), ["/b"]);
  assert.equal(detailOf(res, "canonical_redirect", "/b"), `${ORIGIN}/moved ไปที่ ${ORIGIN}/new`);
});

test("hreflang_no_return when the other page does not point back", () => {
  const s = site(
    page("/en/", { hreflang: [{ lang: "en", url: `${ORIGIN}/en/` }, { lang: "th", url: `${ORIGIN}/th/` }, { lang: "fr", url: `${ORIGIN}/fr/` }] }),
    page("/th/", { hreflang: [{ lang: "th", url: `${ORIGIN}/th/` }] }),
    page("/fr/", { hreflang: [{ lang: "fr", url: `${ORIGIN}/fr/` }, { lang: "en", url: `${ORIGIN}/en` }] }),
  );
  const res = run(s.urls, s.refs);
  assert.deepEqual(ruleUrls(res, "hreflang_no_return"), ["/en/"]);
  assert.equal(detailOf(res, "hreflang_no_return", "/en/"), `${ORIGIN}/th/`);
  const ok = run(
    site(
      page("/en/", { hreflang: [{ lang: "en", url: `${ORIGIN}/en/` }, { lang: "th", url: `${ORIGIN}/th/` }] }),
      page("/th/", { hreflang: [{ lang: "th", url: `${ORIGIN}/th/` }, { lang: "en", url: `${ORIGIN}/en/` }] }),
    ).urls,
  );
  assert.deepEqual(ruleUrls(ok, "hreflang_no_return"), []);
});

// ---------- warnings ----------

test("links_to_redirect only for internal redirects that end well", () => {
  const s = site(page("/src"), url("/old", { redirectUrl: `${ORIGIN}/new`, hops: 1 }), url("/oldx", { redirectUrl: `${ORIGIN}/x`, hops: 1, status: 404 }));
  const res = run(s.urls, [...s.refs, ref("/src", "/old")]);
  assert.ok(ruleUrls(res, "links_to_redirect").includes("/src"));
  assert.equal(detailOf(res, "links_to_redirect", "/src"), `${ORIGIN}/old ไปที่ ${ORIGIN}/new`);
  const no = run(s.urls, [ref("/", "/src"), ref("/src", "/oldx")]);
  assert.equal(ruleUrls(no, "links_to_redirect").includes("/src"), false);
});

test("orphan_page: indexable, not home, no inlink", () => {
  const s = site(page("/linked"));
  const res = run([...s.urls, page("/orphan"), page("/orphan-noindex", { noindex: true })], s.refs);
  assert.deepEqual(ruleUrls(res, "orphan_page"), ["/orphan"]);
  assert.deepEqual(ruleUrls(run([page("/")]), "orphan_page"), []);
  const self = run([...s.urls, page("/self")], [...s.refs, ref("/self", "/self")]);
  assert.deepEqual(ruleUrls(self, "orphan_page"), ["/self"]);
});

test("orphan_page: a page reached through a link to a redirecting URL is not an orphan", () => {
  const s = site(page("/src"));
  const old = url("/old", { status: 200, redirectUrl: `${ORIGIN}/new`, hops: 1 });
  const viaRedirect = run([...s.urls, old, page("/new")], [...s.refs, ref("/src", "/old")]);
  assert.deepEqual(ruleUrls(viaRedirect, "orphan_page"), []);
  assert.ok(ruleUrls(viaRedirect, "links_to_redirect").includes("/src"));
  // The redirect lands on the same page with a trailing slash.
  const slash = url("/old", { status: 200, redirectUrl: `${ORIGIN}/new/`, hops: 1 });
  assert.deepEqual(ruleUrls(run([...s.urls, slash, page("/new")], [...s.refs, ref("/src", "/old")]), "orphan_page"), []);
  // Nothing links to the redirecting URL: still an orphan.
  assert.deepEqual(ruleUrls(run([...s.urls, old, page("/new")], s.refs), "orphan_page"), ["/new"]);
  // Only the page itself links to the URL that redirects back to it: still an orphan.
  assert.deepEqual(ruleUrls(run([...s.urls, old, page("/new")], [...s.refs, ref("/new", "/old")]), "orphan_page"), ["/new"]);
  // The redirecting URL is broken at its end: still an orphan.
  const dead = url("/old", { status: 404, redirectUrl: `${ORIGIN}/new`, hops: 1 });
  assert.deepEqual(ruleUrls(run([...s.urls, dead, page("/new")], [...s.refs, ref("/src", "/old")]), "orphan_page"), ["/new"]);
});

test("description_missing, h1_missing, h1_multiple", () => {
  const s = site(page("/a", { description: null }), page("/b", { h1: null, h1Count: 0 }), page("/c", { h1Count: 3 }), page("/d", { description: null, h1: null, noindex: true }));
  const res = run(s.urls, s.refs);
  assert.deepEqual(ruleUrls(res, "description_missing"), ["/a"]);
  assert.deepEqual(ruleUrls(res, "h1_missing"), ["/b"]);
  assert.deepEqual(ruleUrls(res, "h1_multiple"), ["/c"]);
  assert.equal(detailOf(res, "h1_multiple", "/c"), "3 อัน");
});

test("title_too_long and description_too_long", () => {
  const s = site(
    page("/long", { title: "t".repeat(TITLE_MAX_CHARS + 1), description: "d".repeat(DESCRIPTION_MAX_CHARS + 1) }),
    page("/edge", { title: "t".repeat(TITLE_MAX_CHARS), description: "d".repeat(DESCRIPTION_MAX_CHARS) }),
  );
  const res = run(s.urls, s.refs);
  assert.deepEqual(ruleUrls(res, "title_too_long"), ["/long"]);
  assert.deepEqual(ruleUrls(res, "description_too_long"), ["/long"]);
  assert.equal(detailOf(res, "title_too_long", "/long"), `${TITLE_MAX_CHARS + 1} ตัวอักษร`);
});

test("title_duplicate and description_duplicate among indexable pages", () => {
  const s = site(
    page("/a", { title: "Same  Title", description: "Same description" }),
    page("/b", { title: "same title ", description: "SAME description" }),
    page("/c", { title: "Same title", description: "Other" }),
    page("/d", { title: "Same title", noindex: true }),
    page("/e", { title: "Unique", description: "Unique" }),
  );
  const res = run(s.urls, s.refs);
  assert.deepEqual(ruleUrls(res, "title_duplicate").sort(), ["/a", "/b", "/c"]);
  assert.deepEqual(ruleUrls(res, "description_duplicate").sort(), ["/a", "/b"]);
  assert.equal(detailOf(res, "title_duplicate", "/a"), `ซ้ำกับอีก 2 หน้า เช่น ${ORIGIN}/b`);
  assert.equal(detailOf(res, "description_duplicate", "/b"), `ซ้ำกับอีก 1 หน้า เช่น ${ORIGIN}/a`);
});

test("image_no_alt", () => {
  const s = site(page("/a", { imagesNoAlt: [`${ORIGIN}/x.png`, `${ORIGIN}/y.png`], imagesNoAltCount: 5 }), page("/b"));
  const res = run(s.urls, s.refs);
  assert.deepEqual(ruleUrls(res, "image_no_alt"), ["/a"]);
  assert.equal(detailOf(res, "image_no_alt", "/a"), `5 รูป เช่น ${ORIGIN}/x.png`);
});

test("mixed_content", () => {
  const list = ["a", "b", "c", "d"].map((x) => `http://example.com/${x}.png`);
  const s = site(page("/a", { mixedContent: list }), page("/b"));
  const res = run(s.urls, s.refs);
  assert.deepEqual(ruleUrls(res, "mixed_content"), ["/a"]);
  assert.equal(detailOf(res, "mixed_content", "/a"), list.slice(0, 3).join(", "));
});

test("og_url_mismatch compares without the trailing slash", () => {
  const s = site(
    page("/a", { canonical: `${ORIGIN}/a`, ogUrl: `${ORIGIN}/other` }),
    page("/b", { canonical: `${ORIGIN}/b/`, ogUrl: `${ORIGIN}/b` }),
    page("/c", { ogUrl: `${ORIGIN}/zzz` }),
  );
  const res = run(s.urls, s.refs);
  assert.deepEqual(ruleUrls(res, "og_url_mismatch"), ["/a"]);
  assert.equal(detailOf(res, "og_url_mismatch", "/a"), `og:url ${ORIGIN}/other`);
});

test("hreflang_self_missing", () => {
  const s = site(
    page("/a/", { hreflang: [{ lang: "th", url: `${ORIGIN}/th/` }] }),
    page("/b/", { hreflang: [{ lang: "en", url: `${ORIGIN}/b` }] }),
    page("/c/"),
  );
  const res = run(s.urls, s.refs);
  assert.deepEqual(ruleUrls(res, "hreflang_self_missing"), ["/a/"]);
});

test("noindex_page, nofollow_page, noindex_follow, noindex_nofollow", () => {
  const s = site(page("/ni", { noindex: true }), page("/nf", { nofollow: true }), page("/both", { noindex: true, nofollow: true }));
  const res = run(s.urls, s.refs);
  assert.deepEqual(ruleUrls(res, "noindex_page").sort(), ["/both", "/ni"]);
  assert.deepEqual(ruleUrls(res, "nofollow_page").sort(), ["/both", "/nf"]);
  assert.deepEqual(ruleUrls(res, "noindex_follow"), ["/ni"]);
  assert.deepEqual(ruleUrls(res, "noindex_nofollow"), ["/both"]);
});

test("slow_page", () => {
  const s = site(page("/slow", {}, { ttfbMs: SLOW_PAGE_MS + 1 }), page("/edge", {}, { ttfbMs: SLOW_PAGE_MS }));
  const res = run(s.urls, s.refs);
  assert.deepEqual(ruleUrls(res, "slow_page"), ["/slow"]);
  assert.equal(detailOf(res, "slow_page", "/slow"), `${SLOW_PAGE_MS + 1} ms`);
});

// ---------- notices ----------

test("redirect_3xx and redirect_chain", () => {
  const s = site(
    url("/one", { redirectUrl: `${ORIGIN}/t`, hops: 1 }),
    url("/two", { redirectUrl: `${ORIGIN}/t`, hops: 3 }),
    url("/ext", { redirectUrl: "https://other.example.org/", hops: 2, internal: false }),
    url("/bad", { redirectUrl: `${ORIGIN}/t`, hops: 2, status: 404 }),
  );
  const res = run(s.urls, s.refs);
  assert.deepEqual(ruleUrls(res, "redirect_3xx").sort(), ["/one", "/two"]);
  assert.deepEqual(ruleUrls(res, "redirect_chain"), ["/two"]);
  assert.equal(detailOf(res, "redirect_chain", "/two"), "3 ทอด");
});

// ---------- indexability / external ----------

test("an indexable page needs a canonical that is empty or itself", () => {
  const s = site(page("/a", { canonical: `${ORIGIN}/elsewhere`, title: null }), page("/b", { canonical: `${ORIGIN}/b/`, title: null }));
  const res = run(s.urls, s.refs);
  assert.deepEqual(ruleUrls(res, "title_missing"), ["/b"]);
  assert.equal(res.summary.indexable.indexable, 2);
  assert.equal(res.summary.indexable.notIndexable, 1);
});

test("external URLs are only link targets: no issues, not counted", () => {
  const s = site(page("/src"));
  const ext = url("/gone", { status: 404, internal: false, url: "https://other.example.org/gone", urlHash: "ext-gone", inSitemap: true });
  const res = run([...s.urls, ext], s.refs);
  assert.equal(res.internalUrls, 3 - 1);
  assert.equal(res.issues.some((i) => i.urlHash === "ext-gone"), false);
  assert.equal(res.pages.some((p) => p.urlHash === "ext-gone"), false);
});

// ---------- previous audit ----------

test("with no previous audit every issue is new and fresh", () => {
  const s = site(page("/a", { title: null }));
  const res = run(s.urls, s.refs);
  assert.ok(res.issues.length > 0);
  assert.ok(res.issues.every((i) => i.isNew && i.newUrl));
  const row = res.summary.rules.find((r) => r.rule === "title_missing");
  assert.deepEqual(row, { rule: "title_missing", level: "error", crawled: 1, change: 1, added: 0, fresh: 1, removed: 0, missing: 0 });
  assert.equal(res.fixedIssues, 0);
  assert.equal(res.newIssues, res.issues.length);
});

test("previous audit: isNew, newUrl, added vs fresh, removed vs missing, change", () => {
  const s = site(
    page("/old-bad", { title: null }), // had title_missing before: still open
    page("/old-new-issue", { title: null }), // crawled before, no issue then: added
    page("/brand-new", { title: null }), // not crawled before: fresh
    page("/fixed"), // had title_missing, fixed: removed
  );
  const previous: AuditPrevious = {
    hasPrevious: true,
    openIssues: [
      { rule: "title_missing", urlHash: h("/old-bad") },
      { rule: "title_missing", urlHash: h("/fixed") },
      { rule: "title_missing", urlHash: h("/vanished") },
      { rule: "page_404", urlHash: h("/vanished") },
    ],
    crawledHashes: new Set([h("/"), h("/old-bad"), h("/old-new-issue"), h("/fixed"), h("/vanished")]),
  };
  const res = run(s.urls, s.refs, previous);
  const byUrl = (rule: string, p: string) => res.issues.find((i) => i.rule === rule && i.url === `${ORIGIN}${p}`);
  assert.equal(byUrl("title_missing", "/old-bad")?.isNew, false);
  assert.equal(byUrl("title_missing", "/old-new-issue")?.isNew, true);
  assert.equal(byUrl("title_missing", "/old-new-issue")?.newUrl, false);
  assert.equal(byUrl("title_missing", "/brand-new")?.isNew, true);
  assert.equal(byUrl("title_missing", "/brand-new")?.newUrl, true);
  const row = res.summary.rules.find((r) => r.rule === "title_missing");
  assert.deepEqual(row, { rule: "title_missing", level: "error", crawled: 3, change: 0, added: 1, fresh: 1, removed: 1, missing: 1 });
  const rowMissing = res.summary.rules.find((r) => r.rule === "page_404");
  assert.deepEqual(rowMissing, { rule: "page_404", level: "error", crawled: 0, change: -1, added: 0, fresh: 0, removed: 0, missing: 1 });
  assert.equal(res.fixedIssues, 1);
  assert.equal(res.newIssues, res.issues.filter((i) => i.isNew).length);
});

// ---------- totals and distributions ----------

test("health score and counters", () => {
  const s = site(
    url("/gone", { status: 404 }),
    page("/a", { title: null }),
    page("/b", { description: null }),
    page("/c", {}, { ttfbMs: 2000 }),
  );
  const res = run(s.urls, s.refs);
  assert.equal(res.internalUrls, 5);
  assert.equal(res.urlsWithErrors, 3); // /gone, /a and the home page that links to /gone
  assert.equal(res.healthScore, 40);
  assert.equal(res.errors, res.issues.filter((i) => i.level === "error").length);
  assert.equal(res.warnings, res.issues.filter((i) => i.level === "warning").length);
  assert.equal(res.notices, res.issues.filter((i) => i.level === "notice").length);
  assert.equal(res.errors + res.warnings + res.notices, res.issues.length);
  const a = res.pages.find((p) => p.urlHash === h("/a"));
  assert.equal(a?.errorCount, 1);
  assert.equal(run([]).healthScore, 0);
});

test("one issue per rule and URL; detail is at most 500 characters", () => {
  const s = site(page("/a", { title: "x".repeat(70), mixedContent: ["http://example.com/" + "z".repeat(900)] }));
  const res = run(s.urls, s.refs);
  const keys = res.issues.map((i) => `${i.rule}|${i.urlHash}`);
  assert.equal(new Set(keys).size, keys.length);
  assert.ok(res.issues.every((i) => (i.detail?.length ?? 0) <= 500));
});

test("distributions: ttfb, kinds, status, depth, links, indexable, truncated", () => {
  const s = [
    page("/", {}, { ttfbMs: 100 }), // fast, depth 0
    page("/a", {}, { ttfbMs: 200 }), // medium, depth 1
    page("/b", {}, { ttfbMs: 299 }), // medium
    page("/c", {}, { ttfbMs: 300 }), // slow
    page("/d", {}, { ttfbMs: 500 }), // slow
    page("/e", {}, { ttfbMs: 501 }), // tooSlow
    url("/img.png", { kind: "image", contentType: "image/png" }),
    url("/r", { redirectUrl: `${ORIGIN}/a`, hops: 1 }),
    url("/dead", { status: 404 }),
    url("/boom", { status: 502 }),
    url("/none", { status: null, error: "timeout" }),
    url("/unread", { bodyRead: false }),
    url("/rb", { status: 404, redirectUrl: `${ORIGIN}/x`, hops: 1 }),
    page("/noidx", { noindex: true }),
  ];
  const refs = [
    ref("/", "/a"), ref("/", "/b"), ref("/", "/c"), ref("/", "/d"), ref("/", "/e"), ref("/", "/r"),
    ref("/", "/dead"), ref("/", "/boom"), ref("/", "/none"), ref("/", "/unread"), ref("/", "/noidx"), ref("/", "/rb"),
  ];
  const res = run(s, refs, NO_PREVIOUS, true);
  assert.deepEqual(res.summary.ttfb, { fast: 2, medium: 2, slow: 2, tooSlow: 1 });
  assert.deepEqual(res.summary.urlKinds, { page: 13, image: 1, css: 0, js: 0, other: 0 });
  assert.deepEqual(res.summary.status, { ok: 9, redirect: 1, clientError: 2, serverError: 1, noResponse: 1 });
  assert.deepEqual(res.summary.links, { found: 14, crawled: 13, uncrawled: 1 });
  assert.deepEqual(res.summary.indexable, { indexable: 6, notIndexable: 1 });
  assert.equal(res.summary.truncated, true);
  assert.equal(run(s, refs).summary.truncated, false);
  const depths = res.summary.depth;
  assert.deepEqual(depths.map((d) => d.depth), [-1, 0, 1]);
  assert.equal(depths[1].ok, 1);
  assert.equal(depths[2].redirect, 1);
  assert.equal(depths[2].clientError, 2);
});

test("depths of 9 and deeper are folded into 9", () => {
  const paths = Array.from({ length: 12 }, (_, i) => (i === 0 ? "/" : `/p${i}`));
  const urls = paths.map((p) => page(p));
  const refs = paths.slice(1).map((p, i) => ref(paths[i], p));
  const res = run(urls, refs);
  assert.deepEqual(res.summary.depth.map((d) => d.depth), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.equal(res.summary.depth[9].ok, 3);
});

test("summary.rules is in rule-list order and leaves out rules without a row", () => {
  const s = site(url("/gone", { status: 404 }), page("/a", { title: null, h1: null, h1Count: 0 }));
  const res = run(s.urls, s.refs);
  const ids = res.summary.rules.map((r) => r.rule);
  const order = AUDIT_RULES.map((r) => r.id);
  assert.deepEqual(ids, [...ids].sort((a, b) => order.indexOf(a) - order.indexOf(b)));
  assert.ok(ids.includes("page_404") && ids.includes("title_missing") && ids.includes("h1_missing"));
  assert.ok(!ids.includes("page_5xx"));
});

// ---------- rules added for the SEO Health block ----------

/** The Crawler facts of a page that was scanned by the current crawler. */
function crawlFacts(o: Partial<NonNullable<PageFacts["crawl"]>> = {}): NonNullable<PageFacts["crawl"]> {
  return { words: 500, textRatio: 0.3, h2Count: 2, emptyHeadings: 0, headingJumps: 0, schemaTypes: [], og: 7, tw: 0, images: 0, ...o };
}

const NEW_RULES = ["h1_duplicate", "thin_content", "title_too_short", "description_too_short", "canonical_missing", "og_tags_missing"];

test("new rules have the expected level and none is an error", () => {
  const levels = Object.fromEntries(AUDIT_RULES.filter((r) => NEW_RULES.includes(r.id)).map((r) => [r.id, r.level]));
  assert.deepEqual(levels, {
    h1_duplicate: "warning",
    thin_content: "warning",
    title_too_short: "notice",
    description_too_short: "notice",
    canonical_missing: "notice",
    og_tags_missing: "notice",
  });
});

test("h1_duplicate among indexable pages, same grouping and detail as title_duplicate", () => {
  const s = site(
    page("/a", { h1: "Same  Heading" }),
    page("/b", { h1: "same heading " }),
    page("/c", { h1: "Same heading" }),
    page("/d", { h1: "Same heading", noindex: true }),
    page("/e", { h1: "Unique heading" }),
    page("/f", { h1: null, h1Count: 0 }),
  );
  const res = run(s.urls, s.refs);
  assert.deepEqual(ruleUrls(res, "h1_duplicate").sort(), ["/a", "/b", "/c"]);
  assert.equal(detailOf(res, "h1_duplicate", "/a"), `ซ้ำกับอีก 2 หน้า เช่น ${ORIGIN}/b`);
  assert.equal(res.issues.find((i) => i.rule === "h1_duplicate")?.level, "warning");
});

test("thin_content fires below THIN_CONTENT_WORDS and not at it", () => {
  const s = site(
    page("/thin", { crawl: crawlFacts({ words: THIN_CONTENT_WORDS - 1 }) }),
    page("/edge", { crawl: crawlFacts({ words: THIN_CONTENT_WORDS }) }),
    page("/empty", { crawl: crawlFacts({ words: 0 }) }),
    page("/noidx", { noindex: true, crawl: crawlFacts({ words: 5 }) }),
  );
  const res = run(s.urls, s.refs);
  assert.deepEqual(ruleUrls(res, "thin_content").sort(), ["/empty", "/thin"]);
  assert.equal(detailOf(res, "thin_content", "/thin"), `มี ${THIN_CONTENT_WORDS - 1} คำ`);
  assert.equal(res.issues.find((i) => i.rule === "thin_content")?.level, "warning");
});

test("title_too_short and description_too_short fire below the minimum and not at it", () => {
  const s = site(
    page("/short", { title: "t".repeat(TITLE_MIN_CHARS - 1), description: "d".repeat(DESCRIPTION_MIN_CHARS - 1) }),
    page("/edge", { title: "t".repeat(TITLE_MIN_CHARS), description: "d".repeat(DESCRIPTION_MIN_CHARS) }),
    page("/none", { title: null, description: null }),
    page("/noidx", { title: "t", description: "d", noindex: true }),
  );
  const res = run(s.urls, s.refs);
  // The home page of the fixture has a short title and description of its own.
  assert.deepEqual(ruleUrls(res, "title_too_short").sort(), ["/", "/short"]);
  assert.deepEqual(ruleUrls(res, "description_too_short").sort(), ["/", "/short"]);
  assert.equal(detailOf(res, "title_too_short", "/short"), `${TITLE_MIN_CHARS - 1} ตัวอักษร`);
  assert.equal(detailOf(res, "description_too_short", "/short"), `${DESCRIPTION_MIN_CHARS - 1} ตัวอักษร`);
  assert.equal(res.issues.find((i) => i.rule === "title_too_short")?.level, "notice");
});

test("canonical_missing: an indexable page without a canonical; a self canonical or noindex is fine", () => {
  const s = site(
    page("/none", { canonical: null }),
    page("/self", { canonical: `${ORIGIN}/self` }),
    page("/noidx", { canonical: null, noindex: true }),
    page("/elsewhere", { canonical: `${ORIGIN}/other` }),
  );
  const res = run(s.urls, s.refs);
  assert.ok(ruleUrls(res, "canonical_missing").includes("/none"));
  assert.ok(!ruleUrls(res, "canonical_missing").includes("/self"));
  assert.ok(!ruleUrls(res, "canonical_missing").includes("/noidx"));
  assert.ok(!ruleUrls(res, "canonical_missing").includes("/elsewhere"));
  assert.equal(res.issues.find((i) => i.rule === "canonical_missing")?.level, "notice");
});

test("og_tags_missing fires only when the crawl facts say there is no Open Graph tag", () => {
  const s = site(
    page("/none", { crawl: crawlFacts({ og: 0 }) }),
    page("/some", { crawl: crawlFacts({ og: 1 }) }),
    page("/noidx", { noindex: true, crawl: crawlFacts({ og: 0 }) }),
  );
  const res = run(s.urls, s.refs);
  assert.deepEqual(ruleUrls(res, "og_tags_missing"), ["/none"]);
  assert.equal(res.issues.find((i) => i.rule === "og_tags_missing")?.level, "notice");
});

test("a page without facts.crawl raises neither thin_content nor og_tags_missing", () => {
  const s = site(page("/old"), page("/older", { title: null }));
  assert.equal(s.urls.every((u) => u.facts?.crawl === undefined), true);
  const res = run(s.urls, s.refs);
  assert.deepEqual(ruleUrls(res, "thin_content"), []);
  assert.deepEqual(ruleUrls(res, "og_tags_missing"), []);
});

test("the new rules never change the health score or the error count", () => {
  const build = (crawl: PageFacts["crawl"]) =>
    site(url("/gone", { status: 404 }), page("/a", { title: null, crawl }), page("/b", { description: null, crawl }), page("/c", { crawl }, { ttfbMs: 2000 }));
  const withCrawl = run(build(crawlFacts({ words: 3, og: 0 })).urls, build(undefined).refs);
  const without = run(build(undefined).urls, build(undefined).refs);
  for (const res of [withCrawl, without]) {
    assert.equal(res.healthScore, 40);
    assert.equal(res.urlsWithErrors, 3);
    assert.equal(res.errors, res.issues.filter((i) => i.level === "error").length);
    assert.equal(res.issues.some((i) => NEW_RULES.includes(i.rule) && i.level === "error"), false);
  }
  assert.equal(withCrawl.errors, without.errors);
  assert.ok(withCrawl.issues.some((i) => i.rule === "thin_content"));
});

test("summary.seo: pages, depth, average ttfb and no change figures on the first crawl", () => {
  const s = [
    page("/", {}, { ttfbMs: 100 }),
    page("/a", {}, { ttfbMs: 201 }),
    page("/b", {}, { ttfbMs: 300 }),
    page("/lost", {}, { ttfbMs: 1000 }), // not reached by links: depth -1
    url("/img.png", { kind: "image", contentType: "image/png" }),
    url("/dead", { status: 404, ttfbMs: 5000 }), // a page without a 200 answer is counted but not averaged
    url("/none", { status: null, error: "timeout", ttfbMs: null }), // no answer: not a page of the crawl
    url("/x", { redirectUrl: `${ORIGIN}/a`, hops: 1, ttfbMs: null }),
    { ...page("/ext"), internal: false },
  ];
  const refs = [ref("/", "/a"), ref("/a", "/b"), ref("/", "/dead"), ref("/", "/none")];
  const res = run(s, refs);
  const seo = res.summary.seo;
  assert.ok(seo);
  assert.equal(seo.pages, 6); // /, /a, /b, /lost, /dead, /x
  assert.equal(seo.pagesAdded, null);
  assert.equal(seo.pagesRemoved, null);
  assert.equal(seo.maxDepth, 2);
  assert.equal(seo.avgTtfbMs, Math.round((100 + 201 + 300 + 1000) / 4));
});

test("summary.seo: nothing reached by links and no ttfb gives null", () => {
  const res = run([url("/x", { status: 404, ttfbMs: null })]);
  assert.deepEqual(res.summary.seo, { pages: 1, pagesAdded: null, pagesRemoved: null, maxDepth: null, avgTtfbMs: null });
  assert.equal(run([]).summary.seo?.pages, 0);
});

test("summary.seo: pagesAdded and pagesRemoved against the pages of the previous crawl", () => {
  const s = site(page("/a"), page("/new"), url("/img.png", { kind: "image", contentType: "image/png" }));
  const previous: AuditPrevious = {
    hasPrevious: true,
    openIssues: [],
    crawledHashes: new Set([h("/"), h("/a"), h("/gone1"), h("/gone2"), h("/img.png")]),
    crawledPageHashes: new Set([h("/"), h("/a"), h("/gone1"), h("/gone2")]),
  };
  const seo = run(s.urls, s.refs, previous).summary.seo;
  assert.equal(seo?.pages, 3);
  assert.equal(seo?.pagesAdded, 1); // /new
  assert.equal(seo?.pagesRemoved, 2); // /gone1, /gone2
  // The image of the previous crawl is not a page, and a page that turned into an image is removed.
  const turned = run(s.urls, s.refs, { ...previous, crawledPageHashes: new Set([h("/img.png")]) }).summary.seo;
  assert.equal(turned?.pagesAdded, 3);
  assert.equal(turned?.pagesRemoved, 1);
});

test("summary.seo: a page that now answers 404 or redirects counts as removed, not as a page that is still there", () => {
  const s = site(
    page("/a"),
    url("/deleted", { status: 404 }),
    url("/moved", { redirectUrl: `${ORIGIN}/a`, hops: 1 }),
  );
  const previous: AuditPrevious = {
    hasPrevious: true,
    openIssues: [],
    crawledHashes: new Set([h("/"), h("/a"), h("/deleted"), h("/moved")]),
    crawledPageHashes: new Set([h("/"), h("/a"), h("/deleted"), h("/moved")]),
  };
  const seo = run(s.urls, s.refs, previous).summary.seo;
  assert.equal(seo?.pages, 4); // every page that answered is still counted as crawled
  assert.equal(seo?.pagesAdded, 0);
  assert.equal(seo?.pagesRemoved, 2); // /deleted, /moved
  // The crawl after that: the previous live set no longer holds them, so nothing is removed twice or added back.
  const next = run(s.urls, s.refs, { ...previous, crawledPageHashes: new Set([h("/"), h("/a")]) }).summary.seo;
  assert.equal(next?.pagesAdded, 0);
  assert.equal(next?.pagesRemoved, 0);
});

test("summary.seo: the change figures stay null without a previous crawl or without its page set", () => {
  const s = site(page("/a"));
  const noPages: AuditPrevious = { hasPrevious: true, openIssues: [], crawledHashes: new Set([h("/")]) };
  const nullPages: AuditPrevious = { ...noPages, crawledPageHashes: null };
  const firstCrawl: AuditPrevious = { hasPrevious: false, openIssues: [], crawledHashes: new Set(), crawledPageHashes: new Set([h("/")]) };
  for (const prev of [noPages, nullPages, firstCrawl]) {
    const seo = run(s.urls, s.refs, prev).summary.seo;
    assert.equal(seo?.pagesAdded, null);
    assert.equal(seo?.pagesRemoved, null);
  }
});

test("20000 URLs and 300000 references finish quickly", () => {
  const urls: AuditUrlInput[] = [page("/")];
  for (let i = 1; i < 20000; i++) urls.push(i % 2 === 0 ? page(`/p${i}`) : url(`/f${i}.png`, { kind: "image", status: i % 7 === 1 ? 404 : 200 }));
  const refs: AuditRefInput[] = [];
  for (let i = 0; i < 300000; i++) {
    const to = urls[(i * 7 + 1) % urls.length];
    const from = urls[(i * 13) % urls.length];
    refs.push({ sourceHash: from.urlHash, targetHash: to.urlHash, area: i % 3 === 0 ? "image" : i % 3 === 1 ? "content" : "menu" });
  }
  const t0 = Date.now();
  const res = run(urls, refs);
  assert.equal(res.internalUrls, 20000);
  assert.ok(Date.now() - t0 < 10000, `took ${Date.now() - t0} ms`);
});

// Keep this test last: it checks the ids produced by all the cases above.
test("every rule id of AUDIT_RULES was produced by at least one case", () => {
  const missing = AUDIT_RULES.map((r) => r.id).filter((id) => !producedRules.has(id));
  assert.deepEqual(missing, []);
});
