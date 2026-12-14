/** URL state of the Crawler page: `?site=&tab=&filter=&q=&page=&sort=&dir=`. Pure, no React. */
import {
  CRAWLER_FILTER_ALL,
  CRAWLER_SORTS,
  CRAWLER_TABS,
  isCrawlerFilter,
  type CrawlerItemRow,
  type CrawlerPageRow,
  type CrawlerRow,
  type CrawlerTab,
} from "@/lib/website-monitor/links/crawler-types";

export type SortDir = "asc" | "desc";

export interface CrawlerQuery {
  site: string;
  tab: CrawlerTab;
  filter: string;
  q: string;
  page: number;
  /** "" = the default sort of the server. */
  sort: string;
  dir: SortDir;
}

export const DEFAULT_QUERY: CrawlerQuery = {
  site: "",
  tab: "pages",
  filter: CRAWLER_FILTER_ALL,
  q: "",
  page: 1,
  sort: "",
  dir: "desc",
};

function isTab(v: string | null): v is CrawlerTab {
  return v !== null && (CRAWLER_TABS as readonly string[]).includes(v);
}

/** Reads `window.location.search`; every value is checked, a bad one falls back to the default. */
export function parseQuery(search: string): CrawlerQuery {
  const p = new URLSearchParams(search);
  const tabRaw = p.get("tab");
  const tab: CrawlerTab = isTab(tabRaw) ? tabRaw : DEFAULT_QUERY.tab;
  const filterRaw = p.get("filter") ?? CRAWLER_FILTER_ALL;
  const sortRaw = p.get("sort") ?? "";
  const pageNum = Number(p.get("page"));
  return {
    site: p.get("site") ?? "",
    tab,
    filter: isCrawlerFilter(tab, filterRaw) ? filterRaw : CRAWLER_FILTER_ALL,
    q: (p.get("q") ?? "").slice(0, 200),
    page: Number.isInteger(pageNum) && pageNum >= 1 ? pageNum : 1,
    sort: CRAWLER_SORTS[tab].includes(sortRaw) ? sortRaw : "",
    dir: p.get("dir") === "asc" ? "asc" : "desc",
  };
}

/** Query string of the browser URL: default values are left out. */
export function buildUrlSearch(q: CrawlerQuery): string {
  const p = new URLSearchParams();
  if (q.site) p.set("site", q.site);
  if (q.tab !== DEFAULT_QUERY.tab) p.set("tab", q.tab);
  if (q.filter !== CRAWLER_FILTER_ALL) p.set("filter", q.filter);
  if (q.q) p.set("q", q.q);
  if (q.page > 1) p.set("page", String(q.page));
  if (q.sort) {
    p.set("sort", q.sort);
    p.set("dir", q.dir);
  }
  const s = p.toString();
  return s ? `?${s}` : "";
}

/** Query string for the data API (without `?`). */
export function buildApiParams(q: CrawlerQuery): string {
  const p = new URLSearchParams({ tab: q.tab, filter: q.filter });
  if (q.q) p.set("q", q.q);
  p.set("page", String(q.page));
  if (q.sort) {
    p.set("sort", q.sort);
    p.set("dir", q.dir);
  }
  return p.toString();
}

/** Query string of the CSV export: tab, filter and search only. */
export function buildExportParams(q: CrawlerQuery): string {
  const p = new URLSearchParams({ tab: q.tab, filter: q.filter });
  if (q.q) p.set("q", q.q);
  return p.toString();
}

/** First click on a column: text columns A to Z, numbers biggest first. */
export function defaultDir(column: string): SortDir {
  return column === "url" || column === "status" ? "asc" : "desc";
}

export function isPageRow(r: CrawlerRow): r is CrawlerPageRow {
  return "depth" in r;
}

export function isItemRow(r: CrawlerRow): r is CrawlerItemRow {
  return "sourcePages" in r;
}

/** Page rows of a response of the pages tab; empty for any other tab. */
export function pageRows(tab: CrawlerTab, rows: CrawlerRow[]): CrawlerPageRow[] {
  return tab === "pages" ? rows.filter(isPageRow) : [];
}

/** Link / image rows of a response of the links or images tab; empty for the pages tab. */
export function itemRows(tab: CrawlerTab, rows: CrawlerRow[]): CrawlerItemRow[] {
  return tab === "pages" ? [] : rows.filter(isItemRow);
}
