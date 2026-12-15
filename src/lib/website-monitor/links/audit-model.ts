/**
 * Website Monitor, site audit: the shapes passed between the crawl (runner.ts), the page reader (audit-extract.ts),
 * the rules (audit-rules.ts) and the Slack text (audit-message.ts). Pure types and constants, no imports of server code.
 */
import type { AuditLevel, AuditSummary } from "./audit-types";
import type { CrawlPageFacts } from "./crawler-types";
import type { BrokenLinksReport } from "./message";

/** Areas of wm_link_refs written for a clickable link (`<a href>`). Only these count as links and as inlinks. */
export const LINK_AREAS = ["content", "menu", "footer", "page"] as const;

/**
 * Areas of wm_link_refs written for things a page loads or points to without a clickable link.
 * A reference of these areas is never a "broken link" source; the audit rules read them.
 */
export const NON_LINK_AREAS = ["image", "script", "style", "canonical", "hreflang"] as const;
export type NonLinkArea = (typeof NON_LINK_AREAS)[number];

export function isLinkArea(area: string): boolean {
  return (LINK_AREAS as readonly string[]).includes(area);
}

export type AuditUrlKind = "page" | "image" | "css" | "js" | "other";

export const MAX_FACT_TEXT = 300;
export const MAX_HREFLANG = 50;
export const MAX_IMAGES_NO_ALT_LISTED = 20;
export const MAX_MIXED_LISTED = 10;
export const MAX_RESOURCES_PER_PAGE = 300;

/** What audit-extract.ts reads from one HTML page. Stored in wm_audit_pages (columns + the `facts` JSON). */
export interface PageFacts {
  /** `<title>` text, whitespace collapsed, at most MAX_FACT_TEXT characters; null when missing or empty. */
  title: string | null;
  /** `<meta name="description">` content, same treatment. */
  description: string | null;
  /** Text of the first `<h1>`, same treatment. */
  h1: string | null;
  h1Count: number;
  /** `<link rel="canonical">` as a normalised absolute URL; null when missing or not http(s). */
  canonical: string | null;
  /** From `<meta name="robots">` / `<meta name="googlebot">` or the X-Robots-Tag header ("none" sets both). */
  noindex: boolean;
  nofollow: boolean;
  /** `<meta property="og:url">` as a normalised absolute URL. */
  ogUrl: string | null;
  /** `<link rel="alternate" hreflang>` entries, at most MAX_HREFLANG. `lang` is lower case. */
  hreflang: { lang: string; url: string }[];
  /** Absolute URLs of `<img>` with a missing or empty alt (decorative images are left out), at most MAX_IMAGES_NO_ALT_LISTED. */
  imagesNoAlt: string[];
  /** All of them, also beyond the listed ones. */
  imagesNoAltCount: number;
  /** On an https page: http:// URLs of loaded files (img, script, stylesheet), at most MAX_MIXED_LISTED. */
  mixedContent: string[];
  /**
   * What the page loads or points to, once per URL and area, at most MAX_RESOURCES_PER_PAGE:
   * img[src] = image, script[src] = script, link[rel~=stylesheet][href] = style,
   * the canonical (when it is not the page itself) = canonical, hreflang URLs (not the page itself) = hreflang.
   */
  resources: { url: string; area: NonLinkArea; /** Images only: IMG_HAS_* bits of crawler-types.ts for that <img>. */ flags?: number }[];
  /** What the Crawler page shows about the page. Optional so a hand-built PageFacts (tests, older data) stays valid. */
  crawl?: HtmlCrawlFacts;
}

/** The Crawler facts read from the HTML itself; the rest of CrawlPageFacts comes from the response headers and the link list. */
export type HtmlCrawlFacts = Pick<CrawlPageFacts, "words" | "textRatio" | "h2Count" | "emptyHeadings" | "headingJumps" | "schemaTypes" | "og" | "tw" | "images">;

/** The part of PageFacts kept in the `facts` JSON column of wm_audit_pages (the rest has its own column). */
export interface StoredFacts extends Partial<CrawlPageFacts> {
  ogUrl: string | null;
  hreflang: { lang: string; url: string }[];
  imagesNoAlt: string[];
  imagesNoAltCount: number;
  mixedContent: string[];
  /** Redirect hops followed before the final answer. */
  hops: number;
}

/** One fetched URL as the rules see it (internal URLs, and external ones when the site checks external links). */
export interface AuditUrlInput {
  urlHash: string;
  url: string;
  internal: boolean;
  kind: AuditUrlKind;
  /** True when the URL was read as a page (body parsed); false when only its status was checked. */
  bodyRead: boolean;
  /** Status of the final answer after redirects; null when there was no answer. */
  status: number | null;
  /** Fetch error code of links/fetch.ts, or null. */
  error: string | null;
  /** Final URL when the URL redirected, otherwise null. */
  redirectUrl: string | null;
  hops: number;
  contentType: string | null;
  ttfbMs: number | null;
  /** The URL is listed in the site's sitemap. */
  inSitemap: boolean;
  /** Present for an internal HTML page that answered 200 without a redirect and was read. */
  facts: PageFacts | null;
}

export interface AuditRefInput {
  sourceHash: string;
  targetHash: string;
  /** One of LINK_AREAS or NON_LINK_AREAS. */
  area: string;
}

export interface AuditPrevious {
  /** False on the first audit of a site. */
  hasPrevious: boolean;
  /** Issues that were open when this scan started. */
  openIssues: { rule: string; urlHash: string }[];
  /** urlHash of every internal URL of the previous audit. */
  crawledHashes: Set<string>;
  /** urlHash of every live HTML page (kind "page", answered 200 without a redirect) of the previous audit; absent or null = not known. */
  crawledPageHashes?: Set<string> | null;
}

export interface EvaluateInput {
  /** urlHash of the start page of the site. */
  homeHash: string;
  urls: AuditUrlInput[];
  refs: AuditRefInput[];
  /** The page limit stopped the crawl. */
  truncated: boolean;
  previous: AuditPrevious;
}

export interface EvaluatedIssue {
  rule: string;
  level: AuditLevel;
  urlHash: string;
  url: string;
  /** Short Thai text with the other half of the problem, at most 500 characters. */
  detail: string | null;
  /** Only meaningful for an issue that was not open before: true = the URL was not in the previous audit. */
  newUrl: boolean;
  /** True when the issue was not open when this scan started. */
  isNew: boolean;
}

/** Per internal URL: the values the rules compute, written back to wm_audit_pages. */
export interface EvaluatedPage {
  urlHash: string;
  /** Clicks from the start page over clickable links; -1 when no chain of links reaches the URL. */
  depth: number;
  /** Other pages that link to the URL with a clickable link. */
  inlinks: number;
  errorCount: number;
  warningCount: number;
  noticeCount: number;
}

export interface EvaluateResult {
  issues: EvaluatedIssue[];
  pages: EvaluatedPage[];
  summary: AuditSummary;
  healthScore: number;
  internalUrls: number;
  urlsWithErrors: number;
  errors: number;
  warnings: number;
  notices: number;
  /** Issues with isNew, all levels. */
  newIssues: number;
  /** Issues open before this scan that are gone and whose URL was crawled again. */
  fixedIssues: number;
}

/**
 * URLs kept per rule and part for the Slack message. The tables list as many of them as Slack's size limit for one
 * message allows; a message cannot hold more than a few hundred links in total, so more than this is never shown.
 */
export const MAX_RULE_URLS = 100;

export interface AuditMessageRule {
  rule: string;
  level: AuditLevel;
  /** URLs with this issue in the part of the report the row belongs to. */
  count: number;
  /** Up to MAX_RULE_URLS URLs, sorted. */
  urls: string[];
}

/**
 * The weekly report compares with the audit that finished at least this long before the scan started. Six days and
 * not seven: weekly scans start seven days apart, and the one before finished a little later than it started.
 */
export const WEEK_ANCHOR_MS = 6 * 86400_000;

/** The three parts of the weekly report. Every issue of the site that is open, or was fixed this week, is in exactly one. */
export type AuditWeekPart = "open" | "fixed" | "fresh";

export interface AuditWeekReport {
  /**
   * Finish time of the audit the week is compared with: the newest one that finished WEEK_ANCHOR_MS or more before
   * this scan started, else the oldest earlier one. Null on the first audit of a site (then every issue is `fresh`).
   */
  since: Date | null;
  /** Open now and already open at `since`. All levels; errors first, then warnings, then notices, then by count. */
  open: AuditMessageRule[];
  /** Fixed after `since`: the URL was crawled again without the issue. Same order. */
  fixed: AuditMessageRule[];
  /** Open now and first seen after `since`. Same order. */
  fresh: AuditMessageRule[];
  /** Issues that went away after `since` because their URL is no longer in the crawl. Not counted as fixed. */
  gone: number;
}

/** Rounds of the Health score chart in the Slack message. */
export const MAX_HEALTH_HISTORY = 8;

/** The figures of the SEO Health card (shown on the Crawler page and in the Slack message) that the audit run does not hold in a column of its own. */
export interface AuditMessageHealth {
  /** HTML pages the crawl read; null on a run stored before the figure existed. */
  pages: number | null;
  /** Live HTML pages that are new / gone since the previous crawl; null when not known. */
  pagesAdded: number | null;
  pagesRemoved: number | null;
  /** Deepest click depth of a crawled HTML page; null when not known. */
  maxDepth: number | null;
  /** Average time to first byte of the HTML pages, in milliseconds; null when not known. */
  avgTtfbMs: number | null;
  /** Health score of the latest rounds, oldest first, this round last; at most MAX_HEALTH_HISTORY. */
  history: { at: Date; score: number }[];
}

export interface AuditMessageInput {
  monitor: { id: string; name: string; url: string };
  healthScore: number;
  previousHealthScore: number | null;
  errors: number;
  previousErrors: number | null;
  warnings: number;
  notices: number;
  internalUrls: number;
  week: AuditWeekReport;
  /** The broken links, or null when the site has no open broken link. */
  broken: BrokenLinksReport | null;
  truncated: boolean;
  /** The rest of the SEO Health card. Absent or null: the card shows the figures above only. */
  health?: AuditMessageHealth | null;
}
