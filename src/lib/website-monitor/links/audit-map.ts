/** Website Monitor site audit: pure mapping between the crawl, the wm_audit_pages columns and the rule inputs. */
import { kindOf } from "./audit-rules";
import type { AuditMessageRule, AuditUrlInput, AuditUrlKind, PageFacts, StoredFacts } from "./audit-model";
import type { AuditLevel } from "./audit-types";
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
  return {
    ogUrl: typeof o.ogUrl === "string" ? o.ogUrl : null,
    hreflang,
    imagesNoAlt: strings(o.imagesNoAlt),
    imagesNoAltCount: typeof o.imagesNoAltCount === "number" ? o.imagesNoAltCount : 0,
    mixedContent: strings(o.mixedContent),
    hops: typeof o.hops === "number" ? o.hops : 0,
  };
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
  result: Pick<LinkFetchResult, "status" | "finalUrl" | "error" | "redirected" | "contentType" | "ttfbMs" | "hops">;
  /** Facts of a page that was read (200, no redirect); null for everything else. */
  facts: PageFacts | null;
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
    facts: f ? storedFactsOf(f, r.hops) : emptyStoredFacts(r.hops),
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
          imagesNoAltCount: stored.imagesNoAltCount, mixedContent: stored.mixedContent, resources: [],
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

/** New error and warning issues by rule: errors first, then the biggest count; up to 3 URLs each. Notices are not sent. */
export function groupNewByRule(issues: { rule: string; level: string; url: string }[]): AuditMessageRule[] {
  const by = new Map<string, AuditMessageRule>();
  for (const i of issues) {
    if (i.level !== "error" && i.level !== "warning") continue;
    let g = by.get(i.rule);
    if (!g) {
      g = { rule: i.rule, level: i.level as AuditLevel, count: 0, urls: [] };
      by.set(i.rule, g);
    }
    g.count++;
    if (g.urls.length < 3) g.urls.push(i.url);
  }
  return Array.from(by.values()).sort((a, b) => Number(a.level === "warning") - Number(b.level === "warning") || b.count - a.count || (a.rule < b.rule ? -1 : 1));
}
