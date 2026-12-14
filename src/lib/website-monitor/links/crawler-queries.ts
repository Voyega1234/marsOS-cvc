/**
 * Website Monitor Crawler: reads behind the crawler API routes. Every function is scoped by organizationId.
 * The Crawler shows the latest finished scan of a site; pages come from wm_audit_pages, links and images from
 * wm_crawl_items (a table the owner creates by hand, so a missing table is an answer, not an error).
 */
import type { WmLinkScan } from "@prisma/client";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { WmError, isMissingStorage } from "../util";
import { crawlerFilterDefs, CRAWLER_PAGE_SIZE, CRAWLER_STORAGE_MESSAGE, CRAWL_FACTS_VERSION, type CrawlerItemRow, type CrawlerPageRow, type CrawlerResponse, type CrawlerSourceDto, type CrawlerTab } from "./crawler-types";
import {
  analyzeItems,
  analyzePages,
  crawlerCsv,
  itemRow,
  pageRow,
  parseSources,
  viewItems,
  viewPages,
  type Analyzed,
  type CrawlerItemInput,
  type CrawlerPageInput,
  type CrawlerParams,
  type CrawlerView,
} from "./crawler-model";
import { isCrawlStorageMissing, noteCrawlMissing, noteCrawlStoragePresent } from "./crawler-storage";
import { scanDto } from "./queries";

/** Most rows one CSV holds, the same ceiling the audit exports use. */
export const CRAWLER_MAX_EXPORT_ROWS = 20_000;
/** Item URLs whose `sources` are loaded in one query (the export loads them for every matching row). */
const SOURCE_CHUNK = 500;

const PAGES_TABLE = Prisma.raw(`"plans_seo_pipeline"."wm_audit_pages"`);
const ITEMS_TABLE = Prisma.raw(`"plans_seo_pipeline"."wm_crawl_items"`);

async function requireOrgMonitor(orgId: string, monitorId: string) {
  const m = await prisma.wmMonitor.findFirst({ where: { id: monitorId, organizationId: orgId }, select: { id: true, name: true, url: true } });
  if (!m) throw new WmError("ไม่พบเว็บนี้", 404);
  return m;
}

/** A number stored in the `facts` JSON, or null when the key is absent or not a number. Keys are constants of this file only. */
function numFact(key: string, alias: string, cast: "int" | "float8" = "int"): Prisma.Sql {
  return Prisma.raw(`CASE WHEN jsonb_typeof("facts"->'${key}') = 'number' THEN ("facts"->>'${key}')::${cast} END AS "${alias}"`);
}

/** Pages of a scan, slim: scalar columns plus the few JSON keys the filters read, never the whole `facts` value. */
async function loadPages(monitorId: string, scanId: string): Promise<CrawlerPageInput[]> {
  const rows = await prisma.$queryRaw<CrawlerPageInput[]>`
    SELECT "url", "title", "description", "h1", "h1Count", "canonical", "noindex", "nofollow", "inSitemap",
           "httpStatus", "error", "redirectUrl", "ttfbMs", "depth", "inlinks",
           ${numFact("imagesNoAltCount", "imagesNoAltCount")},
           ${numFact("v", "v")},
           ${numFact("words", "words")},
           ${numFact("textRatio", "textRatio", "float8")},
           ${numFact("h2Count", "h2Count")},
           ${numFact("emptyHeadings", "emptyHeadings")},
           ${numFact("headingJumps", "headingJumps")},
           CASE WHEN jsonb_typeof("facts"->'schemaTypes') = 'array' THEN jsonb_array_length("facts"->'schemaTypes') END AS "schemaTypeCount",
           ${numFact("og", "og")},
           ${numFact("tw", "tw")},
           ${numFact("sec", "sec")},
           ${numFact("linksIn", "linksIn")},
           ${numFact("linksOut", "linksOut")},
           ${numFact("images", "images")}
    FROM ${PAGES_TABLE}
    WHERE "monitorId" = ${monitorId} AND "scanId" = ${scanId} AND "kind" = 'page'`;
  return rows;
}

async function loadItems(monitorId: string, scanId: string, kind: "link" | "image"): Promise<CrawlerItemInput[]> {
  return prisma.$queryRaw<CrawlerItemInput[]>`
    SELECT "url", "internal", "httpStatus", "error", "redirectUrl", "checked", "sourcePages", "emptyAnchors",
           "flagged", "noAlt", "noDimensions", "noSrcset"
    FROM ${ITEMS_TABLE}
    WHERE "monitorId" = ${monitorId} AND "scanId" = ${scanId} AND "kind" = ${kind}`;
}

/** `sources` of the given item URLs (one scan, one kind), keyed by URL. */
async function loadSources(monitorId: string, scanId: string, kind: "link" | "image", urls: string[]): Promise<Map<string, CrawlerSourceDto[]>> {
  const out = new Map<string, CrawlerSourceDto[]>();
  for (let i = 0; i < urls.length; i += SOURCE_CHUNK) {
    const chunk = urls.slice(i, i + SOURCE_CHUNK);
    const rows = await prisma.$queryRaw<{ url: string; sources: unknown }[]>`
      SELECT "url", "sources" FROM ${ITEMS_TABLE}
      WHERE "monitorId" = ${monitorId} AND "scanId" = ${scanId} AND "kind" = ${kind} AND "url" = ANY(${chunk}::text[])`;
    for (const r of rows) out.set(r.url, parseSources(r.sources));
  }
  return out;
}

/** True when at least one page of the scan was stored with the Crawler facts. */
async function scanHasNewFacts(monitorId: string, scanId: string): Promise<boolean> {
  const rows = await prisma.$queryRaw<{ one: number }[]>`
    SELECT 1 AS "one" FROM ${PAGES_TABLE}
    WHERE "monitorId" = ${monitorId} AND "scanId" = ${scanId} AND "kind" = 'page' AND "facts"->>'v' = ${String(CRAWL_FACTS_VERSION)}
    LIMIT 1`;
  return rows.length > 0;
}

type Loaded =
  | { state: "ok"; hasNewFacts: boolean; pages: Analyzed<CrawlerPageInput>[]; items: null }
  | { state: "ok"; hasNewFacts: boolean; pages: null; items: Analyzed<CrawlerItemInput>[] }
  | { state: "missing" | "rescan" | "no_scan"; hasNewFacts: boolean; pages: null; items: null };

const EMPTY = (state: "missing" | "rescan" | "no_scan", hasNewFacts = false): Loaded => ({ state, hasNewFacts, pages: null, items: null });

/** Loads and analyses every row of one tab of a finished scan. Never throws for a missing table. */
async function loadTab(monitorId: string, scan: WmLinkScan | null, tab: CrawlerTab): Promise<Loaded> {
  if (!scan) return EMPTY("no_scan");
  if (tab === "pages") {
    let pages: CrawlerPageInput[];
    try {
      pages = await loadPages(monitorId, scan.id);
    } catch (e) {
      // The audit tables were never created: the site has nothing to show yet.
      if (isMissingStorage(e) || isCrawlStorageMissing(e)) return EMPTY("no_scan");
      throw e;
    }
    return { state: "ok", hasNewFacts: pages.some((p) => p.v === CRAWL_FACTS_VERSION), pages: analyzePages(pages), items: null };
  }

  const kind = tab === "links" ? "link" : "image";
  let items: CrawlerItemInput[];
  try {
    items = await loadItems(monitorId, scan.id, kind);
    noteCrawlStoragePresent();
    if (!items.length) {
      // No row of this kind: the scan ran before the Crawler existed when it left no row of the other kind either.
      const any = await prisma.$queryRaw<{ one: number }[]>`SELECT 1 AS "one" FROM ${ITEMS_TABLE} WHERE "monitorId" = ${monitorId} AND "scanId" = ${scan.id} LIMIT 1`;
      if (!any.length) {
        const pageCount = await prisma.wmAuditPage.count({ where: { monitorId, scanId: scan.id, kind: "page" } });
        if (pageCount > 0) return EMPTY("rescan", await safeHasNewFacts(monitorId, scan.id));
      }
    }
  } catch (e) {
    if (noteCrawlMissing(e)) return EMPTY("missing");
    throw e;
  }
  const hasNewFacts = await safeHasNewFacts(monitorId, scan.id);
  return { state: "ok", hasNewFacts, pages: null, items: analyzeItems(tab, items) };
}

async function safeHasNewFacts(monitorId: string, scanId: string): Promise<boolean> {
  try {
    return await scanHasNewFacts(monitorId, scanId);
  } catch (e) {
    if (isMissingStorage(e) || isCrawlStorageMissing(e)) return false;
    throw e;
  }
}

/** The latest finished scan and the scan running now. Never throws for a missing table. */
async function loadScans(orgId: string, monitorId: string): Promise<{ done: WmLinkScan | null; running: WmLinkScan | null }> {
  try {
    const [running, done] = await Promise.all([
      prisma.wmLinkScan.findFirst({ where: { monitorId, organizationId: orgId, status: "RUNNING" }, orderBy: { startedAt: "desc" } }),
      prisma.wmLinkScan.findFirst({ where: { monitorId, organizationId: orgId, status: "DONE" }, orderBy: { startedAt: "desc" } }),
    ]);
    return { done, running };
  } catch (e) {
    if (isMissingStorage(e)) return { done: null, running: null };
    throw e;
  }
}

function zeroCounts(tab: CrawlerTab): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const f of crawlerFilterDefs(tab)) counts[f.id] = 0;
  return counts;
}

/** GET .../crawler/[monitorId]: one page of rows of the asked tab, filter, search and sort. */
export async function getCrawler(orgId: string, monitorId: string, params: CrawlerParams): Promise<CrawlerResponse> {
  const monitor = await requireOrgMonitor(orgId, monitorId);
  const { done, running } = await loadScans(orgId, monitorId);
  const loaded = await loadTab(monitorId, done, params.tab);

  const base = {
    monitor: { id: monitor.id, name: monitor.name, url: monitor.url },
    tab: params.tab,
    filter: params.filter,
    scan: done ? scanDto(done) : null,
    running: running ? scanDto(running) : null,
    hasNewFacts: loaded.hasNewFacts,
    pageSize: CRAWLER_PAGE_SIZE,
  };
  const storageMessage = loaded.state === "missing" ? CRAWLER_STORAGE_MESSAGE : null;

  if (loaded.pages) {
    const v = viewPages(loaded.pages, params);
    return { ...base, state: "ok", storageMessage, counts: v.counts, total: v.total, page: v.page, rows: v.rows.map(pageRow) };
  }
  if (loaded.items && done) {
    const tab = params.tab as "links" | "images";
    const v = viewItems(tab, loaded.items, params);
    const kind = tab === "links" ? "link" : "image";
    const sources = await loadSources(monitorId, done.id, kind, v.rows.map((r) => r.item.url));
    return { ...base, state: "ok", storageMessage, counts: v.counts, total: v.total, page: v.page, rows: v.rows.map((r) => itemRow(r, sources.get(r.item.url) ?? [])) };
  }
  return { ...base, state: loaded.state as "missing" | "rescan" | "no_scan", storageMessage, counts: zeroCounts(params.tab), total: 0, page: 1, rows: [] };
}

function fileStem(url: string): string {
  try {
    return new URL(url).hostname.replace(/[^a-z0-9.-]/gi, "_");
  } catch {
    return "site";
  }
}

/**
 * GET .../crawler/[monitorId]/export: the CSV of every row matching filter and search (no paging), at most
 * CRAWLER_MAX_EXPORT_ROWS rows, in the default order of the tab. A missing table is a 409 with the message that
 * names the SQL file; a site without a finished scan or with nothing stored yet gets a CSV with the header only.
 */
export async function buildCrawlerExport(orgId: string, monitorId: string, params: CrawlerParams): Promise<{ filename: string; body: string }> {
  const monitor = await requireOrgMonitor(orgId, monitorId);
  const { done } = await loadScans(orgId, monitorId);
  const loaded = await loadTab(monitorId, done, params.tab);
  if (loaded.state === "missing") throw new WmError(CRAWLER_STORAGE_MESSAGE, 409);
  const filename = `crawler-${params.tab}-${fileStem(monitor.url)}-${new Date().toISOString().slice(0, 10)}.csv`;

  // The export has its own sort (the default of the tab), not the one of the screen.
  const exportParams: CrawlerParams = { ...params, sort: params.tab === "pages" ? "issues" : "sources", dir: "desc" };
  let rows: (CrawlerPageRow | CrawlerItemRow)[] = [];
  if (loaded.pages) {
    const v: CrawlerView<CrawlerPageInput> = viewPages(loaded.pages, exportParams, false);
    rows = v.rows.slice(0, CRAWLER_MAX_EXPORT_ROWS).map(pageRow);
  } else if (loaded.items && done) {
    const tab = params.tab as "links" | "images";
    const v = viewItems(tab, loaded.items, exportParams, false);
    const picked = v.rows.slice(0, CRAWLER_MAX_EXPORT_ROWS);
    const sources = await loadSources(monitorId, done.id, tab === "links" ? "link" : "image", picked.map((r) => r.item.url));
    rows = picked.map((r) => itemRow(r, sources.get(r.item.url) ?? []));
  }
  return { filename, body: crawlerCsv(params.tab, rows) };
}
