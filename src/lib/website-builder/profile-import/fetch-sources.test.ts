/** Run: npx tsx --test src/lib/website-builder/profile-import/fetch-sources.test.ts (no real network: fetch is injected) */
import test from "node:test";
import assert from "node:assert/strict";
import { fetchLinkSources } from "./fetch-sources";
import { buildPptx } from "./test-zip";
import { WbError } from "../util";
import type { safeFetchDocument } from "@/lib/upload-article/safe-fetch";

const ID = "1AbCdEfGhIjKlMnOpQrStUvWxYz_0123456789";
const DOC = `https://docs.google.com/document/d/${ID}/edit`;
const SHEET = `https://docs.google.com/spreadsheets/d/${ID}/edit#gid=7`;
const SLIDES = `https://docs.google.com/presentation/d/${ID}/edit`;

type Handler = (url: string, init: RequestInit | undefined) => Response | Promise<Response>;

function fakeFetch(handler: Handler): { impl: typeof fetch; calls: { url: string; init: RequestInit | undefined }[] } {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const impl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    return handler(url, init);
  }) as typeof fetch;
  return { impl, calls };
}

const text = (body: string, type = "text/plain; charset=utf-8", status = 200) => new Response(body, { status, headers: { "content-type": type } });
const redirect = (to: string, status = 302) => new Response(null, { status, headers: { location: to } });

test("google doc: txt export, no credentials, manual redirects", async () => {
  const f = fakeFetch(() => text("﻿เกี่ยวกับเรา: ร้านกาแฟ\nบริการ\nคั่วกาแฟ"));
  const r = await fetchLinkSources([DOC], { fetchImpl: f.impl });
  assert.equal(r.failures.length, 0);
  const ex = r.extractions[0];
  assert.equal(ex.kind, "google_doc");
  assert.equal(ex.text, "เกี่ยวกับเรา: ร้านกาแฟ\nบริการ\nคั่วกาแฟ");
  assert.equal(ex.url, `https://docs.google.com/document/d/${ID}`);
  assert.equal(f.calls[0].url, `https://docs.google.com/document/d/${ID}/export?format=txt`);
  const init = f.calls[0].init as RequestInit;
  assert.equal(init.redirect, "manual");
  assert.equal(init.credentials, "omit");
  assert.equal(init.cache, "no-store");
  const headers = Object.keys(init.headers as Record<string, string>).map((h) => h.toLowerCase());
  assert.ok(!headers.includes("cookie") && !headers.includes("authorization"));
});

test("google: redirect to *.googleusercontent.com is followed", async () => {
  const f = fakeFetch((url) =>
    url.startsWith("https://docs.google.com/") ? redirect("https://doc-0c-4k-docs.googleusercontent.com/export/abc?x=1") : text("hello"),
  );
  const r = await fetchLinkSources([DOC], { fetchImpl: f.impl });
  assert.equal(r.extractions[0].text, "hello");
  assert.equal(f.calls.length, 2);
  assert.equal(new URL(f.calls[1].url).hostname, "doc-0c-4k-docs.googleusercontent.com");
});

test("google: redirect to accounts.google.com or evil.com is not_shared and never requested", async () => {
  for (const target of ["https://accounts.google.com/ServiceLogin?x=1", "https://evil.com/steal", "http://docs.google.com/x", "https://docs.google.com:8443/x", "https://user@docs.google.com/x", "https://googleusercontent.com.evil.com/x"]) {
    const f = fakeFetch((url) => (url.startsWith("https://docs.google.com/document") ? redirect(target) : text("PWNED")));
    const r = await fetchLinkSources([DOC], { fetchImpl: f.impl });
    assert.equal(r.extractions.length, 0, target);
    assert.equal(r.failures[0].code, "not_shared", target);
    assert.equal(f.calls.length, 1, `${target} must not be requested`);
  }
});

test("google: login HTML with 200, and 401/403/404, are not_shared", async () => {
  const html = fakeFetch(() => text("<html>Sign in</html>", "text/html; charset=utf-8"));
  assert.equal((await fetchLinkSources([DOC], { fetchImpl: html.impl })).failures[0].code, "not_shared");
  for (const status of [401, 403, 404]) {
    const f = fakeFetch(() => text("no", "text/plain", status));
    const r = await fetchLinkSources([DOC], { fetchImpl: f.impl });
    assert.equal(r.failures[0].code, "not_shared", String(status));
    assert.ok(r.failures[0].message.includes("ทุกคนที่มีลิงก์"));
  }
  const server = fakeFetch(() => text("boom", "text/plain", 500));
  assert.equal((await fetchLinkSources([DOC], { fetchImpl: server.impl })).failures[0].code, "failed");
});

test("google: too many redirect hops fails", async () => {
  const f = fakeFetch(() => redirect(`https://docs.google.com/document/d/${ID}/export?format=txt&n=${Math.random()}`));
  const r = await fetchLinkSources([DOC], { fetchImpl: f.impl });
  assert.equal(r.failures[0].code, "failed");
  assert.equal(f.calls.length, 5); // first request + 4 hops
});

test("google: oversized body is too_large (declared and streamed)", async () => {
  const declared = fakeFetch(() => new Response("x", { headers: { "content-type": "text/plain", "content-length": "9000000" } }));
  assert.equal((await fetchLinkSources([DOC], { fetchImpl: declared.impl })).failures[0].code, "too_large");
  const big = new Uint8Array(4_100_000).fill(0x61);
  const streamed = fakeFetch(() => new Response(big, { headers: { "content-type": "text/plain" } }));
  assert.equal((await fetchLinkSources([DOC], { fetchImpl: streamed.impl })).failures[0].code, "too_large");
});

test("google sheet: csv export keeps the gid and becomes text", async () => {
  const f = fakeFetch(() => text("field,value\nบริการ,ทำเว็บ\n", "text/csv"));
  const r = await fetchLinkSources([SHEET], { fetchImpl: f.impl });
  assert.equal(f.calls[0].url, `https://docs.google.com/spreadsheets/d/${ID}/export?format=csv&gid=7`);
  assert.equal(r.extractions[0].kind, "google_sheet");
  assert.deepEqual(r.extractions[0].table, [
    ["field", "value"],
    ["บริการ", "ทำเว็บ"],
  ]);
});

test("google slides: txt when text/plain, pptx fallback otherwise", async () => {
  const plain = fakeFetch(() => text("Slide one\nSlide two"));
  const a = await fetchLinkSources([SLIDES], { fetchImpl: plain.impl });
  assert.equal(a.extractions[0].kind, "google_slides");
  assert.equal(a.extractions[0].text, "Slide one\nSlide two");
  assert.equal(plain.calls.length, 1);

  const pptx = buildPptx([["บริการ", "ทำเว็บ"], ["ทีมงาน", "สมชาย"]]);
  const f = fakeFetch((url) =>
    url.endsWith("/export/txt")
      ? text("<html/>", "application/octet-stream")
      : new Response(pptx as unknown as BodyInit, { headers: { "content-type": "application/vnd.openxmlformats-officedocument.presentationml.presentation" } }),
  );
  const b = await fetchLinkSources([SLIDES], { fetchImpl: f.impl });
  assert.equal(f.calls.length, 2);
  assert.ok(f.calls[1].url.endsWith("/export/pptx"));
  assert.equal(b.extractions[0].kind, "google_slides");
  assert.ok(b.extractions[0].text.includes("ทำเว็บ"));

  const html = fakeFetch(() => text("<html/>", "text/html"));
  assert.equal((await fetchLinkSources([SLIDES], { fetchImpl: html.impl })).failures[0].code, "not_shared");
});

test("input validation: more than 5 URLs, empty, invalid, duplicates", async () => {
  const f = fakeFetch(() => text("x"));
  const six = Array.from({ length: 6 }, (_, i) => `https://example.com/${i}`);
  await assert.rejects(fetchLinkSources(six, { fetchImpl: f.impl }), (e: unknown) => e instanceof WbError && e.status === 400);
  await assert.rejects(fetchLinkSources([], { fetchImpl: f.impl }), (e: unknown) => e instanceof WbError && e.status === 400);
  assert.equal(f.calls.length, 0);

  const doc = (async () => ({ ok: false, status: 0, bytes: new Uint8Array(0), contentType: "", finalUrl: "", blocked: false, error: "x" })) as unknown as typeof safeFetchDocument;
  const r = await fetchLinkSources(["ftp://example.com/a", "javascript:alert(1)", "https://user:pw@example.com/", "not a url", `https://example.com/${"a".repeat(2100)}`], {
    fetchImpl: f.impl,
    fetchDocument: doc,
  });
  assert.equal(r.failures.length, 5);
  assert.ok(r.failures.every((x) => x.code === "invalid" && x.url.length <= 300));
  assert.equal(f.calls.length, 0);

  const g = fakeFetch(() => text("hello"));
  const dup = await fetchLinkSources([DOC, DOC, ` ${DOC} `], { fetchImpl: g.impl });
  assert.equal(dup.extractions.length, 1);
  assert.equal(g.calls.length, 1);
});

// ---------- web pages ----------

interface Page {
  html: string;
  type?: string;
  finalUrl?: string;
  error?: string;
  blocked?: boolean;
}

function fakeDocs(pages: Record<string, Page>): { impl: typeof safeFetchDocument; calls: string[] } {
  const calls: string[] = [];
  const impl = (async (url: string) => {
    calls.push(url);
    const p = pages[url];
    if (!p) return { ok: false, status: 404, bytes: new Uint8Array(0), contentType: "", finalUrl: url, blocked: false, error: "HTTP 404" };
    if (p.error) return { ok: false, status: 0, bytes: new Uint8Array(0), contentType: "", finalUrl: url, blocked: p.blocked === true, error: p.error };
    return { ok: true, status: 200, bytes: new TextEncoder().encode(p.html), contentType: p.type ?? "text/html; charset=utf-8", finalUrl: p.finalUrl ?? url, blocked: false, error: null };
  }) as unknown as typeof safeFetchDocument;
  return { impl, calls };
}

const HOME = `<html><head><title>ร้านกาแฟ &amp; ชา</title><meta name="description" content="คั่วสดทุกวัน"><style>.x{color:red}</style><script>var secret=1</script></head>
<body><nav><a href="/about-us">About us</a><a href="/services">Services</a><a href="https://evil.com/about">Evil about</a></nav>
<h1>ยินดีต้อนรับ</h1><p>เราคั่วกาแฟ   เอง</p><div hidden>HIDDEN-TEXT</div><div aria-hidden="true">ARIA-HIDDEN</div>
<noscript>NOSCRIPT-TEXT</noscript><svg><text>SVG-TEXT</text></svg><form><input value="FORM-TEXT"></form><p>บรรทัดสอง</p>
<a href="/contact?x=1">ติดต่อเรา</a><a href="/about-us/">About again</a><a href="/products#top">Products</a><a href="/privacy">Privacy</a>
<a href="/about-company">Company</a><a href="//evil.com/contact">Evil contact</a><a href="javascript:alert(1)">about</a>
<footer>FOOTER-TEXT</footer></body></html>`;

test("web page: script/style/nav/footer/hidden removed, title and description kept", async () => {
  const d = fakeDocs({ "https://shop.example/": { html: HOME } });
  const r = await fetchLinkSources(["https://shop.example/"], { fetchDocument: d.impl, fetchImpl: fakeFetch(() => text("")).impl });
  assert.equal(r.failures.length, 0);
  const ex = r.extractions[0];
  assert.equal(ex.kind, "web_page");
  assert.equal(ex.label, "shop.example/");
  assert.ok(ex.text.startsWith("ร้านกาแฟ & ชา\nคั่วสดทุกวัน\n"));
  assert.ok(ex.text.includes("เราคั่วกาแฟ เอง"));
  for (const bad of ["secret", "color:red", "HIDDEN-TEXT", "ARIA-HIDDEN", "NOSCRIPT-TEXT", "SVG-TEXT", "FORM-TEXT", "FOOTER-TEXT", "About us"]) {
    assert.ok(!ex.text.includes(bad), `${bad} must be removed`);
  }
  assert.deepEqual(ex.headings, ["ยินดีต้อนรับ"]);
  assert.deepEqual(d.calls, ["https://shop.example/"]); // includeSitePages defaults to false
});

test("web page: failures map to codes", async () => {
  const cases: [Page, string][] = [
    [{ html: "", error: "too large" }, "too_large"],
    [{ html: "", error: "timeout" }, "timeout"],
    [{ html: "", error: "blocked: private address", blocked: true }, "blocked"],
    [{ html: "", error: "HTTP 500" }, "failed"],
    [{ html: "%PDF", type: "application/pdf" }, "unsupported"],
    [{ html: "{}", type: "application/json" }, "unsupported"],
    [{ html: "x", type: "" }, "unsupported"],
  ];
  for (const [page, code] of cases) {
    const d = fakeDocs({ "https://a.example/": page });
    const r = await fetchLinkSources(["https://a.example/"], { fetchDocument: d.impl, fetchImpl: fakeFetch(() => text("")).impl });
    assert.equal(r.failures[0].code, code, JSON.stringify(page));
  }
  const x = fakeDocs({ "https://a.example/": { html: "<p>ok</p>", type: "application/xhtml+xml" } });
  assert.equal((await fetchLinkSources(["https://a.example/"], { fetchDocument: x.impl })).extractions.length, 1);
});

test("site pages: same-origin only, deterministic, at most 3, cross-origin never fetched", async () => {
  const sub = (name: string) => ({ html: `<html><body><h2>${name}</h2><p>${name} body</p></body></html>` });
  const pages: Record<string, Page> = {
    "https://shop.example/": { html: HOME },
    "https://shop.example/about-us": sub("AboutUs"),
    "https://shop.example/services": sub("Services"),
    "https://shop.example/contact": sub("Contact"),
    "https://shop.example/products": sub("Products"),
    "https://shop.example/about-company": sub("CompanyPage"),
    "https://evil.com/about": sub("EVIL"),
    "https://evil.com/contact": sub("EVIL"),
  };
  const run = async () => {
    const d = fakeDocs(pages);
    const r = await fetchLinkSources(["https://shop.example/"], { fetchDocument: d.impl, includeSitePages: true });
    return { d, r };
  };
  const a = await run();
  const b = await run();
  assert.deepEqual(a.d.calls.slice(1).sort(), ["https://shop.example/about-us", "https://shop.example/contact", "https://shop.example/services"].sort());
  assert.deepEqual(a.d.calls, b.d.calls.slice(0, 1).concat(a.d.calls.slice(1)));
  assert.ok(a.d.calls.length === 4);
  assert.ok(!a.d.calls.some((u) => u.includes("evil.com")));
  const text1 = a.r.extractions[0].text;
  assert.ok(text1.includes("--- /about-us ---") && text1.includes("AboutUs body"));
  assert.ok(text1.includes("--- /services ---") && text1.includes("--- /contact ---"));
  assert.ok(!text1.includes("EVIL") && !text1.includes("Products body"));
});

test("site pages: a failing extra page is skipped and the total stays within 8 fetches", async () => {
  const links = Array.from({ length: 5 }, (_, i) => `<a href="/service-${i}">s</a>`).join("");
  const home = (n: string) => ({ html: `<html><body><p>home ${n}</p>${links}</body></html>` });
  const pages: Record<string, Page> = {};
  for (const h of ["a", "b", "c"]) {
    pages[`https://${h}.example/`] = home(h);
    for (let i = 0; i < 5; i++) pages[`https://${h}.example/service-${i}`] = i === 0 ? { html: "", error: "HTTP 500" } : { html: `<p>page ${i}</p>` };
  }
  const d = fakeDocs(pages);
  const r = await fetchLinkSources(["https://a.example/", "https://b.example/", "https://c.example/"], { fetchDocument: d.impl, includeSitePages: true });
  assert.equal(r.extractions.length, 3);
  assert.ok(d.calls.length <= 8, String(d.calls.length));
  assert.equal(d.calls.length, 8);
});

test("deadline: a hung fetch times out", async () => {
  const hang = (() => new Promise(() => undefined)) as unknown as typeof safeFetchDocument;
  const t0 = Date.now();
  const keepAlive = setTimeout(() => undefined, 5000); // AbortSignal.timeout timers are unref'd; a server keeps the loop alive anyway
  const r = await fetchLinkSources(["https://slow.example/"], { fetchDocument: hang, deadlineMs: 150 });
  clearTimeout(keepAlive);
  assert.equal(r.failures[0].code, "timeout");
  assert.ok(Date.now() - t0 < 2000);
});

test("inputUrl: the link as typed is kept on web pages (with site pages) and Google links", async () => {
  const sub = (name: string) => ({ html: `<html><body><p>${name} body</p></body></html>` });
  const d = fakeDocs({
    "https://shop.example/": { html: HOME, finalUrl: "https://shop.example/final" },
    "https://shop.example/about-us": sub("AboutUs"),
    "https://shop.example/services": sub("Services"),
    "https://shop.example/contact": sub("Contact"),
  });
  const f = fakeFetch(() => text("hello"));
  const r = await fetchLinkSources(["https://shop.example/", DOC], { fetchDocument: d.impl, fetchImpl: f.impl, includeSitePages: true });
  assert.equal(r.extractions.length, 2);
  assert.equal(r.extractions[0].inputUrl, "https://shop.example/");
  assert.ok(r.extractions[0].text.includes("--- /about-us ---"));
  assert.equal(r.extractions[1].inputUrl, DOC);
  const long = `https://shop.example/${"a".repeat(400)}`;
  const d2 = fakeDocs({ [long]: { html: "<p>x</p>" } });
  const r2 = await fetchLinkSources([long], { fetchDocument: d2.impl });
  assert.equal(r2.extractions[0].inputUrl?.length, 300);
});
