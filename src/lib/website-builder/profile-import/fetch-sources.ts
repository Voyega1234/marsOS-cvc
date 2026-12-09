/**
 * Fetches pasted links (Google Docs/Sheets/Slides exports and ordinary web pages) and turns them into plain text.
 * Every URL is hostile. Google links use their own redirect loop pinned to Google hosts; web pages go through
 * safeFetchDocument, which runs the SSRF guard on every hop. Response bodies are never echoed in errors.
 */
import { parse } from "node-html-parser";
import { safeFetchDocument, readCapped } from "@/lib/upload-article/safe-fetch";
import { WbError } from "../util";
import { parseGoogleLink, type GoogleLink } from "./google-links";
import { capText, cleanText, decodeEntities, extractCsvText, extractFile } from "./ooxml-text";
import { IMPORT_LIMITS as L, type Extraction, type LinkFailure, type LinkFailureCode } from "./types";

export interface FetchSourcesOptions {
  deadlineMs?: number;
  fetchImpl?: typeof fetch;
  fetchDocument?: typeof safeFetchDocument;
  includeSitePages?: boolean;
}

export interface FetchSourcesResult {
  extractions: Extraction[];
  failures: LinkFailure[];
}

const MESSAGES: Record<LinkFailureCode, string> = {
  invalid: "ลิงก์ไม่ถูกต้อง",
  not_shared: 'เปิดไฟล์ไม่ได้ ต้องตั้งค่าแชร์เป็น "ทุกคนที่มีลิงก์" (ผู้มีสิทธิ์อ่าน)',
  blocked: "ระบบไม่อนุญาตให้ดึงจากที่อยู่นี้",
  too_large: "ไฟล์ใหญ่เกินกำหนด",
  timeout: "ปลายทางตอบช้าเกินไป",
  unsupported: "ลิงก์นี้ไม่ใช่หน้าเว็บหรือไฟล์ Google ที่รองรับ",
  failed: "ดึงข้อมูลจากลิงก์ไม่สำเร็จ",
};

class LinkError extends Error {
  code: LinkFailureCode;
  constructor(code: LinkFailureCode) {
    super(code);
    this.code = code;
  }
}

function classify(e: unknown): LinkFailureCode {
  if (e instanceof LinkError) return e.code;
  if (e instanceof WbError) return e.status === 413 ? "too_large" : "unsupported";
  const name = (e as { name?: unknown } | null)?.name;
  if (name === "AbortError" || name === "TimeoutError") return "timeout";
  return "failed";
}

/** Rejects with a timeout LinkError as soon as the overall signal fires. */
function raceAbort<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal.aborted) {
      p.catch(() => undefined);
      return reject(new LinkError("timeout"));
    }
    const onAbort = () => reject(new LinkError("timeout"));
    signal.addEventListener("abort", onAbort, { once: true });
    p.then(
      (v) => {
        signal.removeEventListener("abort", onAbort);
        resolve(v);
      },
      (e) => {
        signal.removeEventListener("abort", onAbort);
        reject(e);
      },
    );
  });
}

// ---------- Google exports ----------

function isGoogleHost(u: URL): boolean {
  if (u.protocol !== "https:" || u.port !== "" || u.username !== "" || u.password !== "") return false;
  return u.hostname === "docs.google.com" || /^[a-z0-9-]+\.googleusercontent\.com$/.test(u.hostname);
}

interface GoogleResponse {
  contentType: string;
  bytes: Uint8Array;
}

/** Own redirect loop: no cookies, no credentials, at most 4 hops, every hop (the first included) must be a Google host. */
async function googleGet(startUrl: string, fetchImpl: typeof fetch, overall: AbortSignal): Promise<GoogleResponse> {
  let current = startUrl;
  for (let hop = 0; hop <= L.maxGoogleHops; hop++) {
    let u: URL;
    try {
      u = new URL(current);
    } catch {
      throw new LinkError("failed");
    }
    if (!isGoogleHost(u)) throw new LinkError("not_shared");
    const signal = AbortSignal.any([AbortSignal.timeout(L.fetchTimeoutMs), overall]);
    const res = await fetchImpl(u.toString(), {
      method: "GET",
      redirect: "manual",
      cache: "no-store",
      credentials: "omit",
      headers: { Accept: "text/plain, text/csv, application/vnd.openxmlformats-officedocument.presentationml.presentation;q=0.9" },
      signal,
    });
    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel().catch(() => undefined);
      const loc = res.headers.get("location");
      if (!loc) throw new LinkError("failed");
      try {
        current = new URL(loc, u).toString();
      } catch {
        throw new LinkError("failed");
      }
      continue;
    }
    if (res.status === 401 || res.status === 403 || res.status === 404) {
      await res.body?.cancel().catch(() => undefined);
      throw new LinkError("not_shared");
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new LinkError("failed");
    }
    const declared = Number(res.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > L.maxDownloadBytes) {
      await res.body?.cancel().catch(() => undefined);
      throw new LinkError("too_large");
    }
    const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
    const bytes = await readCapped(res, L.maxDownloadBytes + 1);
    if (bytes.byteLength > L.maxDownloadBytes) throw new LinkError("too_large");
    return { contentType, bytes };
  }
  throw new LinkError("failed");
}

const isHtmlType = (ct: string) => ct.includes("text/html") || ct.includes("application/xhtml");

function decodeText(bytes: Uint8Array): string {
  return new TextDecoder("utf-8", { fatal: false }).decode(bytes).replace(/^﻿/, "");
}

function googleLabel(g: GoogleLink): { label: string; url: string } {
  const product = g.kind === "google_doc" ? "document" : g.kind === "google_sheet" ? "spreadsheets" : "presentation";
  const path = `/${product}/d/${g.id}`;
  return { label: `docs.google.com${path}`.slice(0, L.maxLabelChars), url: `https://docs.google.com${path}` };
}

async function fetchGoogle(g: GoogleLink, fetchImpl: typeof fetch, overall: AbortSignal, takeExtra: () => boolean): Promise<Extraction> {
  const { label, url } = googleLabel(g);
  const withSource = (ex: Extraction): Extraction => ({ ...ex, kind: g.kind, label, url });

  if (g.kind === "google_slides") {
    const txt = await googleGet(g.exportUrl, fetchImpl, overall);
    if (txt.contentType.includes("text/plain")) {
      const text = cleanText(decodeText(txt.bytes)).trim();
      const capped = capText(text);
      const lines = capped.text.split("\n").filter((l) => l.trim()).length;
      return { kind: g.kind, label, url, text: capped.text, truncated: capped.truncated, units: lines, table: null, headings: [] };
    }
    // The txt export did not give plain text: try the pptx export once.
    if (!g.fallbackExportUrl || !takeExtra()) throw new LinkError("not_shared");
    const pptx = await googleGet(g.fallbackExportUrl, fetchImpl, overall);
    if (isHtmlType(pptx.contentType)) throw new LinkError("not_shared");
    const ex = await extractFile(pptx.bytes, "slides.pptx");
    if (ex.kind !== "pptx") throw new LinkError("unsupported");
    return withSource(ex);
  }

  const res = await googleGet(g.exportUrl, fetchImpl, overall);
  if (isHtmlType(res.contentType)) throw new LinkError("not_shared");
  if (g.kind === "google_sheet") {
    const tooBig = res.bytes.length > L.maxCsvBytes;
    const text = decodeText(tooBig ? res.bytes.subarray(0, L.maxCsvBytes) : res.bytes);
    return withSource(extractCsvText(text, "google_sheet", label, tooBig));
  }
  const text = cleanText(decodeText(res.bytes)).trim();
  const capped = capText(text);
  const lines = capped.text.split("\n").filter((l) => l.trim()).length;
  return { kind: "google_doc", label, url, text: capped.text, truncated: capped.truncated, units: lines, table: null, headings: [] };
}

// ---------- web pages ----------

const REMOVE_SELECTOR = "script, style, noscript, template, svg, iframe, nav, footer, form, [hidden], [aria-hidden='true']";
const SITE_PAGE_RE = /about|company|service|product|contact|เกี่ยวกับ|บริการ|สินค้า|ติดต่อ/i;

interface PageText {
  text: string;
  headings: string[];
  links: { href: string; text: string }[];
  finalUrl: URL;
}

async function fetchPage(url: string, doc: typeof safeFetchDocument, overall: AbortSignal, remainingMs: number): Promise<{ html: string; finalUrl: string }> {
  if (remainingMs <= 0) throw new LinkError("timeout");
  const r = await raceAbort(doc(url, L.maxPageBytes, Math.min(L.fetchTimeoutMs, remainingMs)), overall);
  if (!r.ok) {
    if (r.error === "too large") throw new LinkError("too_large");
    if (r.error === "timeout") throw new LinkError("timeout");
    if (r.blocked) throw new LinkError("blocked");
    throw new LinkError("failed");
  }
  const ct = r.contentType.toLowerCase();
  if (!ct.includes("text/html") && !ct.includes("application/xhtml+xml")) throw new LinkError("unsupported");
  return { html: new TextDecoder("utf-8", { fatal: false }).decode(r.bytes), finalUrl: r.finalUrl || url };
}

function squash(s: string): string {
  return s.replace(/[ \t\f\v ]+/g, " ").trim();
}

function readPage(html: string, finalUrl: string): PageText {
  const root = parse(html);
  // Links come from the page as fetched, before nav/footer are removed from the text.
  const links = root.querySelectorAll("a[href]").slice(0, 2000).map((a) => ({ href: (a.getAttribute("href") ?? "").slice(0, 2000), text: squash(a.text).slice(0, 200) }));
  root.querySelectorAll(REMOVE_SELECTOR).forEach((el) => el.remove());
  const title = squash(root.querySelector("title")?.text ?? "");
  const desc = squash(root.querySelector("meta[name='description']")?.getAttribute("content") ?? "");
  const headings = root
    .querySelectorAll("h1, h2, h3")
    .slice(0, 200)
    .map((h) => squash(h.text))
    .filter(Boolean);
  const body = (root.querySelector("body") ?? root).structuredText;
  const lines = [title, desc, ...body.split("\n").map(squash)].map((l) => cleanText(decodeEntities(l)).trim()).filter(Boolean);
  return { text: lines.join("\n"), headings, links, finalUrl: new URL(finalUrl) };
}

const pathKey = (p: string) => (p.length > 1 ? p.replace(/\/+$/, "") : p) || "/";

/** Up to `max` same-origin links, in document order, unique by path, matching the keyword list. */
function pickSiteLinks(page: PageText, max: number): string[] {
  const base = page.finalUrl;
  const seen = new Set<string>([pathKey(base.pathname)]);
  const out: string[] = [];
  for (const l of page.links) {
    if (out.length >= max) break;
    let u: URL;
    try {
      u = new URL(l.href, base);
    } catch {
      continue;
    }
    if ((u.protocol !== "http:" && u.protocol !== "https:") || u.username !== "" || u.password !== "") continue;
    if (u.origin !== base.origin) continue;
    let decoded = u.pathname;
    try {
      decoded = decodeURIComponent(u.pathname);
    } catch {
      /* keep the encoded path */
    }
    if (!SITE_PAGE_RE.test(decoded) && !SITE_PAGE_RE.test(l.text)) continue;
    const key = pathKey(u.pathname);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(`${u.origin}${u.pathname}`);
  }
  return out;
}

function hostPath(u: URL): string {
  return `${u.host}${u.pathname}`.slice(0, L.maxLabelChars);
}

// ---------- entry ----------

interface Slot {
  input: string;
  google: GoogleLink | null;
  extraction?: Extraction;
  failure?: LinkFailure;
  page?: PageText;
}

function fail(input: string, code: LinkFailureCode): LinkFailure {
  return { url: input.slice(0, L.maxEchoedUrlChars), code, message: MESSAGES[code] };
}

export async function fetchLinkSources(urls: string[], opts: FetchSourcesOptions = {}): Promise<FetchSourcesResult> {
  if (!Array.isArray(urls) || urls.some((u) => typeof u !== "string")) throw new WbError("รูปแบบลิงก์ไม่ถูกต้อง", 400);
  const unique: string[] = [];
  for (const raw of urls) {
    const t = raw.trim();
    if (t && !unique.includes(t)) unique.push(t);
  }
  if (unique.length === 0) throw new WbError("ใส่ลิงก์อย่างน้อย 1 รายการ", 400);
  if (unique.length > L.maxUrls) throw new WbError(`ใส่ลิงก์ได้ไม่เกิน ${L.maxUrls} รายการต่อครั้ง`, 400);

  const fetchImpl = opts.fetchImpl ?? fetch;
  const doc = opts.fetchDocument ?? safeFetchDocument;
  const started = Date.now();
  const budgetMs = opts.deadlineMs ?? L.deadlineMs;
  const overall = AbortSignal.timeout(budgetMs);
  const remaining = () => budgetMs - (Date.now() - started);
  // The first fetch of every URL is always allowed; this budget covers the Slides fallback and extra site pages.
  let extraBudget = Math.max(0, L.maxFetchesPerCall - unique.length);
  const takeExtra = (): boolean => {
    if (extraBudget <= 0) return false;
    extraBudget--;
    return true;
  };

  const slots: Slot[] = unique.map((input) => ({ input, google: null }));

  // Phase 1: one primary fetch per URL, in parallel.
  await Promise.all(
    slots.map(async (slot) => {
      const input = slot.input;
      try {
        if (input.length > L.maxUrlChars) throw new LinkError("invalid");
        let parsed: URL;
        try {
          parsed = new URL(input);
        } catch {
          throw new LinkError("invalid");
        }
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new LinkError("invalid");
        if (parsed.username !== "" || parsed.password !== "") throw new LinkError("invalid");
        const g = parseGoogleLink(input);
        if (g) {
          slot.google = g;
          slot.extraction = await raceAbort(fetchGoogle(g, fetchImpl, overall, takeExtra), overall);
          return;
        }
        if (parsed.hostname === "docs.google.com") throw new LinkError("unsupported");
        const { html, finalUrl } = await fetchPage(parsed.toString(), doc, overall, remaining());
        const page = readPage(html, finalUrl);
        slot.page = page;
        const capped = capText(page.text);
        slot.extraction = {
          kind: "web_page",
          label: hostPath(page.finalUrl),
          url: `${page.finalUrl.origin}${page.finalUrl.pathname}${page.finalUrl.search}`,
          text: capped.text,
          truncated: capped.truncated,
          units: page.text ? page.text.split("\n").length : 0,
          table: null,
          headings: page.headings,
        };
      } catch (e) {
        slot.failure = fail(input, classify(e));
      }
    }),
  );

  // Phase 2: optional same-origin pages, chosen from the fetched HTML only, in input order (deterministic budget).
  if (opts.includeSitePages) {
    const jobs: { slot: Slot; url: string }[] = [];
    for (const slot of slots) {
      if (!slot.page || !slot.extraction) continue;
      for (const u of pickSiteLinks(slot.page, L.maxSitePages)) {
        if (!takeExtra()) break;
        jobs.push({ slot, url: u });
      }
    }
    const results = await Promise.all(
      jobs.map(async (j) => {
        try {
          const { html, finalUrl } = await fetchPage(j.url, doc, overall, remaining());
          return { j, page: readPage(html, finalUrl) };
        } catch {
          return { j, page: null }; // an extra page that fails is simply skipped
        }
      }),
    );
    for (const { j, page } of results) {
      const ex = j.slot.extraction;
      if (!page || !ex || !page.text) continue;
      const path = new URL(j.url).pathname;
      const c = capText(`${ex.text}\n--- ${path} ---\n${page.text}`);
      ex.text = c.text;
      if (c.truncated) ex.truncated = true;
      ex.headings = [...ex.headings, ...page.headings].slice(0, 500);
      ex.units += page.text.split("\n").length;
    }
  }

  const extractions: Extraction[] = [];
  const failures: LinkFailure[] = [];
  for (const s of slots) {
    if (s.failure) failures.push(s.failure);
    else if (s.extraction) extractions.push({ ...s.extraction, inputUrl: s.input.slice(0, L.maxEchoedUrlChars) });
  }
  return { extractions, failures };
}
