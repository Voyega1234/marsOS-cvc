/** Website Monitor site audit: pure mapping between the crawl, the wm_audit_pages columns and the rule inputs. */
import { kindOf } from "./audit-rules";
import { MAX_RULE_URLS, type AuditMessageRule, type AuditUrlInput, type AuditUrlKind, type AuditWeekPart, type AuditWeekReport, type HtmlCrawlFacts, type PageFacts, type StoredFacts } from "./audit-model";
import type { AuditLevel } from "./audit-types";
import { CRAWL_FACTS_VERSION } from "./crawler-types";
import type { LinkFetchResult } from "./fetch";

export function emptyStoredFacts(hops: number): StoredFacts {
  return { ogUrl: null, hreflang: [], imagesNoAlt: [], imagesNoAltCount: 0, mixedContent: [], hops };
}

export function storedFactsOf(f: PageFacts, hops: number): StoredFacts {
  return { ogUrl: f.ogUrl, hreflang: f.hreflang, imagesNoAlt: f.imagesNoAlt, imagesNoAltCount: f.imagesNoAltCount, mixedContent: f.mixedContent, hops };
}

/** Reads the `facts` JSON column back; anything unexpected falls back to the empty value. */
export function parseStoredFacts(v: unknown): StoredFacts {
  const o = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  const strings = (x: unknown): string[] => (Array.isArray(x) ? x.filter((i): i is string => typeof i === "string") : []);
  const hreflang = Array.isArray(o.hreflang)
    ? o.hreflang.filter((h): h is { lang: string; url: string } => !!h && typeof (h as { lang?: unknown }).lang === "string" && typeof (h as { url?: unknown }).url === "string")
    : [];
  const facts: StoredFacts = {
    ogUrl: typeof o.ogUrl === "string" ? o.ogUrl : null,
    hreflang,
    imagesNoAlt: strings(o.imagesNoAlt),
    imagesNoAltCount: typeof o.imagesNoAltCount === "number" ? o.imagesNoAltCount : 0,
    mixedContent: strings(o.mixedContent),
    hops: typeof o.hops === "number" ? o.hops : 0,
  };
  // The Crawler keys count only when the page was stored by a scan that writes them; each one is checked on its own.
  if (o.v === CRAWL_FACTS_VERSION) {
    facts.v = CRAWL_FACTS_VERSION;
    for (const key of NUMBER_KEYS) if (typeof o[key] === "number" && Number.isFinite(o[key])) facts[key] = o[key] as number;
    if (Array.isArray(o.schemaTypes) && o.schemaTypes.every((t) => typeof t === "string")) facts.schemaTypes = o.schemaTypes as string[];
  }
  return facts;
}

/** The numeric keys the crawl adds to the stored facts of a page. */
const NUMBER_KEYS = ["words", "textRatio", "h2Count", "emptyHeadings", "headingJumps", "og", "tw", "sec", "linksIn", "linksOut", "images"] as const;

/** The Crawler facts of a stored page, or undefined when it was stored before they existed or one of them is missing or wrong. */
function crawlFactsOf(stored: StoredFacts): HtmlCrawlFacts | undefined {
  if (stored.v !== CRAWL_FACTS_VERSION) return undefined;
  const { words, textRatio, h2Count, emptyHeadings, headingJumps, schemaTypes, og, tw, images } = stored;
  if (words === undefined || textRatio === undefined || h2Count === undefined || emptyHeadings === undefined || headingJumps === undefined) return undefined;
  if (schemaTypes === undefined || og === undefined || tw === undefined || images === undefined) return undefined;
  return { words, textRatio, h2Count, emptyHeadings, headingJumps, schemaTypes, og, tw, images };
}

/** The columns of wm_audit_pages the crawl fills (depth, inlinks and the counters come from the audit phase). */
export interface PageRecord {
  url: string;
  kind: AuditUrlKind;
  httpStatus: number | null;
  error: string | null;
  redirectUrl: string | null;
  contentType: string | null;
  ttfbMs: number | null;
  title: string | null;
  description: string | null;
  h1: string | null;
  h1Count: number;
  canonical: string | null;
  noindex: boolean;
  nofollow: boolean;
  inSitemap: boolean;
  facts: StoredFacts;
}

export function pageRecordOf(input: {
  url: string;
  foundOn: string | null;
  result: Pick<LinkFetchResult, "status" | "finalUrl" | "error" | "redirected" | "contentType" | "ttfbMs" | "hops" | "secHeaders">;
  /** Facts of a page that was read (200, no redirect); null for everything else. */
  facts: PageFacts | null;
  /** Links the page has to the same site / to other sites (one per target URL). */
  links?: { internal: number; external: number };
}): PageRecord {
  const { result: r, facts: f } = input;
  return {
    url: input.url,
    // An error page is HTML whatever it stands in for, so only an answer that was not an error says what the URL is.
    kind: kindOf(r.status !== null && r.status >= 400 ? null : r.contentType, input.url),
    httpStatus: r.status,
    error: r.error,
    redirectUrl: r.redirected ? r.finalUrl.slice(0, 2000) : null,
    contentType: r.contentType,
    ttfbMs: r.ttfbMs,
    title: f?.title ?? null,
    description: f?.description ?? null,
    h1: f?.h1 ?? null,
    h1Count: f?.h1Count ?? 0,
    canonical: f?.canonical ?? null,
    noindex: f?.noindex ?? false,
    nofollow: f?.nofollow ?? false,
    inSitemap: input.foundOn === "sitemap",
    facts: f ? withCrawlFacts(storedFactsOf(f, r.hops), f, r.secHeaders ?? 0, input.links) : emptyStoredFacts(r.hops),
  };
}

/** Adds the Crawler keys to the stored facts of a page that was read; a page without `crawl` stays as it was. */
function withCrawlFacts(stored: StoredFacts, f: PageFacts, sec: number, links: { internal: number; external: number } | undefined): StoredFacts {
  if (!f.crawl) return stored;
  return {
    ...stored,
    v: CRAWL_FACTS_VERSION,
    words: f.crawl.words,
    textRatio: f.crawl.textRatio,
    h2Count: f.crawl.h2Count,
    emptyHeadings: f.crawl.emptyHeadings,
    headingJumps: f.crawl.headingJumps,
    schemaTypes: f.crawl.schemaTypes,
    og: f.crawl.og,
    tw: f.crawl.tw,
    images: f.crawl.images,
    sec,
    linksIn: links?.internal ?? 0,
    linksOut: links?.external ?? 0,
  };
}

export interface AuditPageRow {
  kind: string;
  httpStatus: number | null;
  error: string | null;
  redirectUrl: string | null;
  contentType: string | null;
  ttfbMs: number | null;
  title: string | null;
  description: string | null;
  h1: string | null;
  h1Count: number;
  canonical: string | null;
  noindex: boolean;
  nofollow: boolean;
  inSitemap: boolean;
  facts: unknown;
}

export interface LinkUrlRow {
  urlHash: string;
  url: string;
  kind: string;
  httpStatus: number | null;
  error: string | null;
  finalUrl: string | null;
  foundOn: string | null;
}

const KINDS: AuditUrlKind[] = ["page", "image", "css", "js", "other"];

/** An internal URL as the rules see it: the wm_audit_pages row when there is one, else only what the link row knows. */
export function internalUrlInput(link: LinkUrlRow, page: AuditPageRow | null): AuditUrlInput {
  const bodyRead = link.kind === "page";
  if (!page) {
    return {
      urlHash: link.urlHash, url: link.url, internal: true, kind: kindOf(null, link.url), bodyRead, status: link.httpStatus, error: link.error,
      redirectUrl: link.finalUrl, hops: 0, contentType: null, ttfbMs: null, inSitemap: link.foundOn === "sitemap", facts: null,
    };
  }
  const stored = parseStoredFacts(page.facts);
  const crawl = crawlFactsOf(stored);
  const readOk = bodyRead && page.httpStatus === 200 && !page.error && !page.redirectUrl;
  return {
    urlHash: link.urlHash,
    url: link.url,
    internal: true,
    kind: (KINDS as string[]).includes(page.kind) ? (page.kind as AuditUrlKind) : "other",
    bodyRead,
    status: page.httpStatus,
    error: page.error,
    redirectUrl: page.redirectUrl,
    hops: stored.hops,
    contentType: page.contentType,
    ttfbMs: page.ttfbMs,
    inSitemap: page.inSitemap,
    facts: readOk
      ? {
          title: page.title, description: page.description, h1: page.h1, h1Count: page.h1Count, canonical: page.canonical,
          noindex: page.noindex, nofollow: page.nofollow, ogUrl: stored.ogUrl, hreflang: stored.hreflang, imagesNoAlt: stored.imagesNoAlt,
          imagesNoAltCount: stored.imagesNoAltCount, mixedContent: stored.mixedContent, resources: [], ...(crawl ? { crawl } : {}),
        }
      : null,
  };
}

export function externalUrlInput(link: LinkUrlRow): AuditUrlInput {
  return {
    urlHash: link.urlHash, url: link.url, internal: false, kind: kindOf(null, link.url), bodyRead: false, status: link.httpStatus, error: link.error,
    redirectUrl: link.finalUrl, hops: 0, contentType: null, ttfbMs: null, inSitemap: false, facts: null,
  };
}

/** One row of the grouped issues query of loadAuditSlackData: a rule, a level and a part of the weekly report. */
export interface WeekGroupRow {
  rule: string;
  level: string;
  /** "open", "fixed", "fresh" or "gone". */
  part: string;
  n: number;
  urls: string[] | null;
}

const LEVEL_ORDER: Record<string, number> = { error: 0, warning: 1, notice: 2 };

function byLevelThenCount(a: AuditMessageRule, b: AuditMessageRule): number {
  return LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level] || b.count - a.count || (a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : 0);
}

/**
 * The weekly report from the grouped rows: per part the rules, errors first, then warnings, then notices, then the
 * biggest count; up to MAX_RULE_URLS URLs each. Rows of an unknown level or part are left out; "gone" rows are only counted.
 */
export function weekReportOf(rows: WeekGroupRow[], since: Date | null): AuditWeekReport {
  const parts: Record<AuditWeekPart, Map<string, AuditMessageRule>> = { open: new Map(), fixed: new Map(), fresh: new Map() };
  let gone = 0;
  for (const r of rows) {
    const n = Number(r.n);
    if (!Number.isFinite(n) || n <= 0) continue;
    if (r.part === "gone") {
      gone += n;
      continue;
    }
    if (r.part !== "open" && r.part !== "fixed" && r.part !== "fresh") continue;
    if (!(r.level in LEVEL_ORDER)) continue;
    const by = parts[r.part];
    // A rule whose level changed between scans has two rows: they are one line, with the more serious level.
    const g = by.get(r.rule);
    if (!g) {
      by.set(r.rule, { rule: r.rule, level: r.level as AuditLevel, count: n, urls: (r.urls ?? []).slice(0, MAX_RULE_URLS) });
      continue;
    }
    g.count += n;
    if (LEVEL_ORDER[r.level] < LEVEL_ORDER[g.level]) g.level = r.level as AuditLevel;
    for (const u of r.urls ?? []) if (g.urls.length < MAX_RULE_URLS && !g.urls.includes(u)) g.urls.push(u);
  }
  const list = (m: Map<string, AuditMessageRule>): AuditMessageRule[] => Array.from(m.values()).sort(byLevelThenCount);
  return { since, open: list(parts.open), fixed: list(parts.fixed), fresh: list(parts.fresh), gone };
}
