/**
 * Website Monitor Crawler: flags, counts, filter, search, sort, paging and CSV rows of the stored crawl. Pure, no I/O.
 * The queries load plain rows, this file decides which filters a row matches (see crawler-types.ts for the contract).
 */
import { toCsv, type CsvValue } from "./audit-csv";
import { DESCRIPTION_MAX_CHARS, SLOW_PAGE_MS, TITLE_MAX_CHARS } from "./audit-types";
import {
  CRAWLER_FILTER_ALL,
  CRAWLER_FILTER_ISSUES,
  CRAWLER_PAGE_SIZE,
  CRAWLER_SORTS,
  CRAWLER_TABS,
  DEEP_PAGE_DEPTH,
  DESCRIPTION_MIN_CHARS,
  LOW_TEXT_RATIO,
  MAX_ITEM_SOURCES,
  OG_ALL,
  SEC_CSP,
  SEC_HSTS,
  SEC_X_CONTENT_TYPE_OPTIONS,
  SEC_X_FRAME_OPTIONS,
  THIN_CONTENT_WORDS,
  TITLE_MIN_CHARS,
  TW_ALL,
  crawlerFilterDefs,
  crawlerFilterLabel,
  isCrawlerFilter,
  type CrawlerItemRow,
  type CrawlerPageRow,
  type CrawlerSourceDto,
  type CrawlerTab,
} from "./crawler-types";
import { normalizeUrl } from "./url";

// ---------------------------------------------------------------------------
// Inputs: what the queries load (no `sources`, no JSON blobs)
// ---------------------------------------------------------------------------

/** One page of the scan. Every fact is null when the page was scanned before the Crawler stored it ("not known", never zero). */
export interface CrawlerPageInput {
  url: string;
  title: string | null;
  description: string | null;
  h1: string | null;
  h1Count: number;
  canonical: string | null;
  noindex: boolean;
  nofollow: boolean;
  inSitemap: boolean;
  httpStatus: number | null;
  error: string | null;
  redirectUrl: string | null;
  ttfbMs: number | null;
  depth: number;
  inlinks: number;
  imagesNoAltCount: number | null;
  /** facts.v */
  v: number | null;
  words: number | null;
  textRatio: number | null;
  h2Count: number | null;
  emptyHeadings: number | null;
  headingJumps: number | null;
  /** Number of entries of facts.schemaTypes. */
  schemaTypeCount: number | null;
  og: number | null;
  tw: number | null;
  sec: number | null;
  linksIn: number | null;
  linksOut: number | null;
  images: number | null;
}

/** One row of wm_crawl_items without its `sources`. */
export interface CrawlerItemInput {
  url: string;
  internal: boolean;
  httpStatus: number | null;
  error: string | null;
  redirectUrl: string | null;
  checked: boolean;
  sourcePages: number;
  emptyAnchors: number;
  flagged: number;
  noAlt: number;
  noDimensions: number;
  noSrcset: number;
}

/** A row together with the filters it matches. */
export interface Analyzed<T> {
  item: T;
  /** Ids of every filter of the tab the row matches, including "all" and (when it has an issue) "issues". */
  matched: Set<string>;
  /** Ids of the matching issue filters, in the order of the contract's groups. */
  issues: string[];
}

// ---------------------------------------------------------------------------
// Request parameters
// ---------------------------------------------------------------------------

export interface CrawlerParams {
  tab: CrawlerTab;
  filter: string;
  q: string;
  page: number;
  sort: string;
  dir: "asc" | "desc";
}

const DESC_BY_DEFAULT = new Set(["issues", "sources", "ttfb", "words", "depth", "inlinks"]);

export function defaultSortDir(sort: string): "asc" | "desc" {
  return DESC_BY_DEFAULT.has(sort) ? "desc" : "asc";
}

/** Unknown tab / filter / sort / dir values fall back to the defaults instead of an error. */
export function parseCrawlerParams(raw: { tab?: string | null; filter?: string | null; q?: string | null; page?: string | number | null; sort?: string | null; dir?: string | null }): CrawlerParams {
  const tab = (CRAWLER_TABS as readonly string[]).includes(raw.tab ?? "") ? (raw.tab as CrawlerTab) : "pages";
  const filter = raw.filter && isCrawlerFilter(tab, raw.filter) ? raw.filter : CRAWLER_FILTER_ALL;
  const sorts = CRAWLER_SORTS[tab];
  const sort = raw.sort && sorts.includes(raw.sort) ? raw.sort : sorts[0];
  const dir = raw.dir === "asc" || raw.dir === "desc" ? raw.dir : defaultSortDir(sort);
  const n = Number(raw.page);
  const page = Number.isFinite(n) && n >= 1 ? Math.floor(n) : 1;
  return { tab, filter, q: (raw.q ?? "").trim(), page, sort, dir };
}

// ---------------------------------------------------------------------------
// Flags
// ---------------------------------------------------------------------------

/** The ids of the issue filters of a tab, in the order of the contract's groups. */
export function issueFilterIds(tab: CrawlerTab): string[] {
  return crawlerFilterDefs(tab).filter((f) => f.issue).map((f) => f.id);
}

/** A page is read when it answered 200 without an error or a redirect: only such a page has content to judge. */
export function isReadPage(p: Pick<CrawlerPageInput, "httpStatus" | "error" | "redirectUrl">): boolean {
  return p.httpStatus === 200 && p.error == null && p.redirectUrl == null;
}

function normText(s: string | null): string {
  return (s ?? "").trim().replace(/\s+/g, " ").toLowerCase();
}

/** How many read pages share each title / description / H1 / canonical. */
interface DupCounts {
  title: Map<string, number>;
  description: Map<string, number>;
  h1: Map<string, number>;
  canonical: Map<string, number>;
}

function bump(m: Map<string, number>, key: string): void {
  if (key) m.set(key, (m.get(key) ?? 0) + 1);
}

function dupCounts(pages: CrawlerPageInput[]): DupCounts {
  const d: DupCounts = { title: new Map(), description: new Map(), h1: new Map(), canonical: new Map() };
  for (const p of pages) {
    if (!isReadPage(p)) continue;
    bump(d.title, normText(p.title));
    bump(d.description, normText(p.description));
    bump(d.h1, normText(p.h1));
    bump(d.canonical, (p.canonical ?? "").trim());
  }
  return d;
}

function isDup(m: Map<string, number>, key: string): boolean {
  return !!key && (m.get(key) ?? 0) >= 2;
}

function addStatusFlags(out: Set<string>, httpStatus: number | null, redirectUrl: string | null): void {
  const s = httpStatus;
  if (s !== null && s >= 200 && s <= 299 && !redirectUrl) out.add("s2xx");
  if (redirectUrl || (s !== null && s >= 300 && s <= 399)) out.add("s3xx");
  if (s !== null && s >= 400 && s <= 499) out.add("s4xx");
  if (s !== null && s >= 500 && s <= 599) out.add("s5xx");
}

/** Every filter id of the pages tab the page matches (without "all" / "issues"). */
function pageFlags(p: CrawlerPageInput, dup: DupCounts): Set<string> {
  const out = new Set<string>();
  addStatusFlags(out, p.httpStatus, p.redirectUrl);
  if (p.httpStatus === null) out.add("no_answer");
  if (!isReadPage(p)) return out;

  if (p.ttfbMs !== null && p.ttfbMs > SLOW_PAGE_MS) out.add("slow");
  if (p.words !== null && p.words < THIN_CONTENT_WORDS) out.add("thin");
  if (p.textRatio !== null && p.textRatio < LOW_TEXT_RATIO) out.add("low_ratio");
  if (p.depth >= DEEP_PAGE_DEPTH) out.add("deep");

  const title = (p.title ?? "").trim();
  if (!title) out.add("title_missing");
  else {
    if (p.title!.length < TITLE_MIN_CHARS) out.add("title_short");
    if (p.title!.length > TITLE_MAX_CHARS) out.add("title_long");
    if (isDup(dup.title, normText(p.title))) out.add("title_dup");
  }
  const desc = (p.description ?? "").trim();
  if (!desc) out.add("desc_missing");
  else {
    if (p.description!.length < DESCRIPTION_MIN_CHARS) out.add("desc_short");
    if (p.description!.length > DESCRIPTION_MAX_CHARS) out.add("desc_long");
    if (isDup(dup.description, normText(p.description))) out.add("desc_dup");
  }

  if (p.h1Count === 0) out.add("h1_missing");
  if (p.h1Count > 1) out.add("h1_multiple");
  if (isDup(dup.h1, normText(p.h1))) out.add("h1_dup");
  if (p.h2Count !== null && p.h2Count === 0) out.add("h2_missing");
  if (p.emptyHeadings !== null && p.emptyHeadings > 0) out.add("heading_empty");
  if (p.headingJumps !== null && p.headingJumps > 0) out.add("heading_jump");

  const canonical = (p.canonical ?? "").trim();
  if (!canonical) out.add("canonical_missing");
  else {
    if (normalizeUrl(canonical, p.url) !== normalizeUrl(p.url, p.url)) out.add("canonical_mismatch");
    if (isDup(dup.canonical, canonical)) out.add("canonical_dup");
  }

  if (p.noindex) out.add("noindex");
  if (p.nofollow) out.add("nofollow");
  if (!p.inSitemap) out.add("not_in_sitemap");

  if (p.schemaTypeCount !== null) out.add(p.schemaTypeCount > 0 ? "schema_has" : "schema_missing");
  if (p.og !== null) {
    if (p.og === 0) out.add("og_missing");
    else if ((p.og & OG_ALL) !== OG_ALL) out.add("og_incomplete");
  }
  if (p.tw !== null) {
    if (p.tw === 0) out.add("twitter_missing");
    else if ((p.tw & TW_ALL) !== TW_ALL) out.add("twitter_incomplete");
  }

  if (p.imagesNoAltCount !== null && p.imagesNoAltCount > 0) out.add("img_no_alt");

  if (p.sec !== null) {
    if (/^https:/i.test(p.url) && !(p.sec & SEC_HSTS)) out.add("hsts_missing");
    if (!(p.sec & SEC_CSP)) out.add("csp_missing");
    if (!(p.sec & SEC_X_FRAME_OPTIONS)) out.add("xfo_missing");
    if (!(p.sec & SEC_X_CONTENT_TYPE_OPTIONS)) out.add("xcto_missing");
  }
  return out;
}

function urlEndsWithSvg(url: string): boolean {
  let path = url;
  try {
    path = new URL(url).pathname;
  } catch {
    path = url.split(/[?#]/)[0];
  }
  return /\.svg$/i.test(path);
}

/** Every filter id of the links / images tab the item matches (without "all" / "issues"). */
function itemFlags(tab: "links" | "images", it: CrawlerItemInput): Set<string> {
  const out = new Set<string>();
  addStatusFlags(out, it.httpStatus, it.redirectUrl);
  if (it.checked && (it.httpStatus === null || it.httpStatus >= 400)) out.add("broken");
  if (!it.checked) out.add("unchecked");
  if (tab === "links") {
    out.add(it.internal ? "internal" : "external");
    if (it.emptyAnchors > 0) out.add("anchor_empty");
    return out;
  }
  if (!it.internal) out.add("external");
  if (urlEndsWithSvg(it.url)) out.add("svg");
  if (it.flagged > 0) {
    out.add(it.noAlt > 0 ? "alt_missing" : "alt_has");
    out.add(it.noDimensions > 0 ? "dim_missing" : "dim_has");
    out.add(it.noSrcset > 0 ? "srcset_missing" : "srcset_has");
  }
  return out;
}

function finish<T>(tab: CrawlerTab, item: T, flags: Set<string>): Analyzed<T> {
  const issues = issueFilterIds(tab).filter((id) => flags.has(id));
  flags.add(CRAWLER_FILTER_ALL);
  if (issues.length) flags.add(CRAWLER_FILTER_ISSUES);
  return { item, matched: flags, issues };
}

export function analyzePages(pages: CrawlerPageInput[]): Analyzed<CrawlerPageInput>[] {
  const dup = dupCounts(pages);
  return pages.map((p) => finish("pages", p, pageFlags(p, dup)));
}

export function analyzeItems(tab: "links" | "images", items: CrawlerItemInput[]): Analyzed<CrawlerItemInput>[] {
  return items.map((it) => finish(tab, it, itemFlags(tab, it)));
}

// ---------------------------------------------------------------------------
// View: counts, filter, search, sort, paging
// ---------------------------------------------------------------------------

export interface CrawlerView<T> {
  counts: Record<string, number>;
  total: number;
  /** The page served, after clamping. */
  page: number;
  /** Rows of the served page (every matching row when `paged` is false). */
  rows: Analyzed<T>[];
}

/** Rows per filter id of the tab; every filter id is present, 0 when nothing matches. */
export function countFilters<T>(tab: CrawlerTab, all: Analyzed<T>[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const f of crawlerFilterDefs(tab)) counts[f.id] = 0;
  for (const a of all) a.matched.forEach((id) => { if (id in counts) counts[id] += 1; });
  return counts;
}

type SortValue = number | string | null;

function compareRows<T>(a: Analyzed<T>, b: Analyzed<T>, sortValue: (x: Analyzed<T>) => SortValue, urlOf: (x: Analyzed<T>) => string, dir: "asc" | "desc"): number {
  const va = sortValue(a);
  const vb = sortValue(b);
  // A row without a value goes last in both directions.
  if (va === null && vb !== null) return 1;
  if (va !== null && vb === null) return -1;
  if (va !== null && vb !== null && va !== vb) {
    const c = va < vb ? -1 : 1;
    return dir === "asc" ? c : -c;
  }
  const ua = urlOf(a);
  const ub = urlOf(b);
  return ua < ub ? -1 : ua > ub ? 1 : 0;
}

function view<T>(
  tab: CrawlerTab,
  all: Analyzed<T>[],
  params: CrawlerParams,
  searchable: (t: T) => (string | null)[],
  urlOf: (t: T) => string,
  sortValue: (x: Analyzed<T>, sort: string) => SortValue,
  paged: boolean,
): CrawlerView<T> {
  const counts = countFilters(tab, all);
  const needle = params.q.trim().toLowerCase();
  const matching = all.filter((a) => {
    if (!a.matched.has(params.filter)) return false;
    if (!needle) return true;
    return searchable(a.item).some((s) => (s ?? "").toLowerCase().includes(needle));
  });
  matching.sort((a, b) => compareRows(a, b, (x) => sortValue(x, params.sort), (x) => urlOf(x.item), params.dir));
  const total = matching.length;
  if (!paged) return { counts, total, page: 1, rows: matching };
  const lastPage = Math.max(1, Math.ceil(total / CRAWLER_PAGE_SIZE));
  const page = Math.min(Math.max(1, Math.floor(params.page) || 1), lastPage);
  return { counts, total, page, rows: matching.slice((page - 1) * CRAWLER_PAGE_SIZE, page * CRAWLER_PAGE_SIZE) };
}

function pageSortValue(a: Analyzed<CrawlerPageInput>, sort: string): SortValue {
  const p = a.item;
  switch (sort) {
    case "issues": return a.issues.length;
    case "url": return p.url;
    case "status": return p.httpStatus;
    case "ttfb": return p.ttfbMs;
    case "words": return p.words;
    case "depth": return p.depth;
    case "inlinks": return p.inlinks;
    default: return a.issues.length;
  }
}

function itemSortValue(a: Analyzed<CrawlerItemInput>, sort: string): SortValue {
  const it = a.item;
  switch (sort) {
    case "url": return it.url;
    case "status": return it.httpStatus;
    default: return it.sourcePages;
  }
}

export function viewPages(all: Analyzed<CrawlerPageInput>[], params: CrawlerParams, paged = true): CrawlerView<CrawlerPageInput> {
  return view("pages", all, params, (p) => [p.url, p.title], (p) => p.url, pageSortValue, paged);
}

export function viewItems(tab: "links" | "images", all: Analyzed<CrawlerItemInput>[], params: CrawlerParams, paged = true): CrawlerView<CrawlerItemInput> {
  return view(tab, all, params, (it) => [it.url], (it) => it.url, itemSortValue, paged);
}

// ---------------------------------------------------------------------------
// Rows of the API
// ---------------------------------------------------------------------------

export function pageRow(a: Analyzed<CrawlerPageInput>): CrawlerPageRow {
  const p = a.item;
  return {
    url: p.url,
    title: p.title,
    httpStatus: p.httpStatus,
    error: p.error,
    redirectUrl: p.redirectUrl,
    ttfbMs: p.ttfbMs,
    words: p.words,
    depth: p.depth,
    inlinks: p.inlinks,
    linksIn: p.linksIn,
    linksOut: p.linksOut,
    images: p.images,
    imagesNoAlt: p.imagesNoAltCount ?? 0,
    inSitemap: p.inSitemap,
    issues: a.issues,
  };
}

export function itemRow(a: Analyzed<CrawlerItemInput>, sources: CrawlerSourceDto[]): CrawlerItemRow {
  const it = a.item;
  return {
    url: it.url,
    internal: it.internal,
    httpStatus: it.httpStatus,
    error: it.error,
    redirectUrl: it.redirectUrl,
    sourcePages: it.sourcePages,
    emptyAnchors: it.emptyAnchors,
    noAlt: it.noAlt,
    noDimensions: it.noDimensions,
    noSrcset: it.noSrcset,
    flagsKnown: it.flagged > 0,
    issues: a.issues,
    sources,
  };
}

/** The `sources` JSON of a row as the API shape: anything that is not a list of { url, anchor, area } is dropped, at most MAX_ITEM_SOURCES. */
export function parseSources(value: unknown): CrawlerSourceDto[] {
  if (!Array.isArray(value)) return [];
  const out: CrawlerSourceDto[] = [];
  for (const raw of value) {
    const o = raw as { url?: unknown; anchor?: unknown; area?: unknown } | null;
    if (!o || typeof o.url !== "string") continue;
    out.push({ url: o.url, anchor: typeof o.anchor === "string" && o.anchor ? o.anchor : null, area: typeof o.area === "string" ? o.area : "" });
    if (out.length >= MAX_ITEM_SOURCES) break;
  }
  return out;
}

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------

const PAGES_CSV_HEADER = ["URL", "Title", "Status", "Response (ms)", "Words", "Depth", "Inlinks", "Internal links", "External links", "Images", "Images without alt", "In sitemap", "Issues"];
const LINKS_CSV_HEADER = ["URL", "Scope", "Status", "Redirects to", "Source pages", "Empty anchors", "Issues", "Example source pages"];
const IMAGES_CSV_HEADER = ["URL", "Scope", "Status", "Source pages", "Without alt", "Without dimensions", "Without srcset", "Issues", "Example source pages"];

export function crawlerCsvHeader(tab: CrawlerTab): string[] {
  return tab === "pages" ? PAGES_CSV_HEADER : tab === "links" ? LINKS_CSV_HEADER : IMAGES_CSV_HEADER;
}

function issueLabels(tab: CrawlerTab, ids: string[]): string {
  return ids.map((id) => crawlerFilterLabel(tab, id)).join(" | ");
}

function sourceUrls(sources: CrawlerSourceDto[]): string {
  return sources.slice(0, MAX_ITEM_SOURCES).map((s) => s.url).join(" | ");
}

export function pageCsvRow(r: CrawlerPageRow): CsvValue[] {
  return [r.url, r.title, r.error ?? r.httpStatus, r.ttfbMs, r.words, r.depth, r.inlinks, r.linksIn, r.linksOut, r.images, r.imagesNoAlt, r.inSitemap, issueLabels("pages", r.issues)];
}

export function itemCsvRow(tab: "links" | "images", r: CrawlerItemRow): CsvValue[] {
  const scope = r.internal ? "internal" : "external";
  const status = r.error ?? r.httpStatus;
  const issues = issueLabels(tab, r.issues);
  if (tab === "links") return [r.url, scope, status, r.redirectUrl, r.sourcePages, r.emptyAnchors, issues, sourceUrls(r.sources)];
  // A row without image flags cannot say whether alt, dimensions or srcset are there: those cells stay empty.
  const flag = (n: number): number | null => (r.flagsKnown ? n : null);
  return [r.url, scope, status, r.sourcePages, flag(r.noAlt), flag(r.noDimensions), flag(r.noSrcset), issues, sourceUrls(r.sources)];
}

export function crawlerCsv(tab: CrawlerTab, rows: (CrawlerPageRow | CrawlerItemRow)[]): string {
  const body = tab === "pages"
    ? (rows as CrawlerPageRow[]).map(pageCsvRow)
    : (rows as CrawlerItemRow[]).map((r) => itemCsvRow(tab, r));
  return toCsv(crawlerCsvHeader(tab), body);
}
