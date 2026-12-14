/**
 * Website Monitor Crawler: the writes of wm_crawl_items, the kept inventory of every link target and image of the
 * latest finished scan. It is built from the working tables of the scan (wm_link_urls, wm_link_refs) right before the
 * scan deletes them. Every function is best effort and never throws: the table is created by hand, and a scan must
 * finish the same whether it exists or not (see crawler-storage.ts).
 */
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { LINK_AREAS } from "./audit-model";
import { crawlBestEffort } from "./crawler-storage";
import { MAX_ITEM_SOURCES } from "./crawler-types";

export interface CrawlItemsScan {
  id: string;
  monitorId: string;
  organizationId: string;
}

/** Longest anchor text kept in the list of source pages of an item. */
const MAX_SOURCE_ANCHOR_CHARS = 200;

/**
 * One statement of the inventory, cancelled by the database when it is still running at `deadline`: the route is cut
 * at 60 s and the scan still has to finish after the inventory, so a statement must never outlive the call. Both
 * settings are SET LOCAL: they live only inside this transaction.
 *
 * Nested loops are switched off for the statement: the working tables grow from empty to millions of rows within one
 * scan, and when the statistics of the database still say "empty" the planner joins them row by row, which does not
 * finish on a large site. Hash and merge joins take about the same time whatever the statistics say.
 */
async function runCapped(statement: Prisma.Sql, deadline: number): Promise<number> {
  const timeoutMs = Math.max(1_000, Math.floor(deadline - Date.now()));
  const results = await prisma.$transaction([
    prisma.$executeRawUnsafe(`SET LOCAL statement_timeout = ${timeoutMs}`),
    prisma.$executeRawUnsafe(`SET LOCAL enable_nestloop = off`),
    prisma.$executeRaw(statement),
  ]);
  return Number(results[2]);
}

/**
 * Writes the inventory of one scan: one row per link target and one per image, with how many pages reference it and up
 * to MAX_ITEM_SOURCES of those pages. Safe to run again for the same scan (its rows are replaced).
 *
 * Each of the two statements reads the references of the scan once (one pass with a window function). It must not look
 * the sources up per target: on a scan of 20,000 pages that plan ran for more than 13 minutes when the planner had no
 * fresh statistics of the working tables. Measured on a local database with 27,000 URLs and 1.8 million references:
 * 4 s with fresh statistics, 13 to 15 s with statistics that still say the tables are empty.
 *
 * Both statements must be done by `deadline` (a time in ms; runCapped cancels the one still running then), and the
 * inventory is all or nothing: when a statement fails, the rows already written for this scan are removed, so the
 * Crawler keeps showing the inventory of the scan before.
 * Returns the rows written, or null when the table is missing or a statement failed.
 */
export async function storeCrawlItems(scan: CrawlItemsScan, deadline: number): Promise<number | null> {
  return crawlBestEffort("store the crawl items", async () => {
    const linkAreas = Array.from(LINK_AREAS) as string[];
    await prisma.$executeRaw`DELETE FROM "plans_seo_pipeline"."wm_crawl_items" WHERE "scanId" = ${scan.id}`;
    try {
      // A link target: counted over the clickable links only. `checked` = the URL was fetched (state DONE, not PENDING).
      // A reference whose source page has no row (never the case in practice) counts, but is not listed as a source.
      const links = await runCapped(Prisma.sql`
        INSERT INTO "plans_seo_pipeline"."wm_crawl_items"
          ("id", "monitorId", "organizationId", "scanId", "kind", "urlHash", "url", "internal", "httpStatus", "error", "redirectUrl", "checked",
           "sourcePages", "emptyAnchors", "flagged", "noAlt", "noDimensions", "noSrcset", "sources")
        SELECT gen_random_uuid()::text, ${scan.monitorId}, ${scan.organizationId}, ${scan.id}, 'link', g."targetHash", u."url", u."internal",
               u."httpStatus", u."error",
               CASE WHEN u."finalUrl" IS NOT NULL AND u."finalUrl" <> u."url" THEN u."finalUrl" ELSE NULL END,
               (u."state" = 'DONE'),
               g.n, g.empty, 0, 0, 0, 0, g.sources
        FROM (
          SELECT x."targetHash", COUNT(*)::int AS n,
                 COUNT(*) FILTER (WHERE x."anchor" IS NULL OR btrim(x."anchor") = '')::int AS empty,
                 COALESCE(
                   jsonb_agg(jsonb_build_object('url', x."src", 'anchor', left(x."anchor", ${MAX_SOURCE_ANCHOR_CHARS}::int), 'area', x."area") ORDER BY x."src")
                     FILTER (WHERE x."src" IS NOT NULL AND x.rn <= ${MAX_ITEM_SOURCES}::int),
                   '[]'::jsonb) AS sources
          FROM (
            SELECT r."targetHash", r."anchor", r."area", su."url" AS "src",
                   row_number() OVER (PARTITION BY r."targetHash" ORDER BY su."url") AS rn
            FROM "plans_seo_pipeline"."wm_link_refs" r
            LEFT JOIN "plans_seo_pipeline"."wm_link_urls" su ON su."scanId" = ${scan.id} AND su."urlHash" = r."sourceHash"
            WHERE r."scanId" = ${scan.id} AND r."area" = ANY(${linkAreas}::text[])
          ) x
          GROUP BY x."targetHash"
        ) g
        JOIN "plans_seo_pipeline"."wm_link_urls" u ON u."scanId" = ${scan.id} AND u."urlHash" = g."targetHash"
        ON CONFLICT ("scanId", "kind", "urlHash") DO NOTHING`, deadline);

      // An image: the anchor of an image reference is "img:<bits>" (crawler-types.ts). Only a value of that exact shape is
      // cast, and the CASE keeps the cast off every other row. A reference written without flags is not counted as flagged.
      const images = await runCapped(Prisma.sql`
        INSERT INTO "plans_seo_pipeline"."wm_crawl_items"
          ("id", "monitorId", "organizationId", "scanId", "kind", "urlHash", "url", "internal", "httpStatus", "error", "redirectUrl", "checked",
           "sourcePages", "emptyAnchors", "flagged", "noAlt", "noDimensions", "noSrcset", "sources")
        SELECT gen_random_uuid()::text, ${scan.monitorId}, ${scan.organizationId}, ${scan.id}, 'image', g."targetHash", u."url", u."internal",
               u."httpStatus", u."error",
               CASE WHEN u."finalUrl" IS NOT NULL AND u."finalUrl" <> u."url" THEN u."finalUrl" ELSE NULL END,
               (u."state" = 'DONE'),
               g.n, 0, g.flagged, g.no_alt, g.no_dim, g.no_srcset, g.sources
        FROM (
          SELECT x."targetHash", COUNT(*)::int AS n,
                 COUNT(*) FILTER (WHERE x."anchor" ~ '^img:[0-7]$')::int AS flagged,
                 COUNT(*) FILTER (WHERE CASE WHEN x."anchor" ~ '^img:[0-7]$' THEN (substr(x."anchor", 5)::int & 1) = 0 ELSE false END)::int AS no_alt,
                 COUNT(*) FILTER (WHERE CASE WHEN x."anchor" ~ '^img:[0-7]$' THEN (substr(x."anchor", 5)::int & 2) = 0 ELSE false END)::int AS no_dim,
                 COUNT(*) FILTER (WHERE CASE WHEN x."anchor" ~ '^img:[0-7]$' THEN (substr(x."anchor", 5)::int & 4) = 0 ELSE false END)::int AS no_srcset,
                 COALESCE(
                   jsonb_agg(jsonb_build_object('url', x."src", 'anchor', NULL::text, 'area', x."area") ORDER BY x."src")
                     FILTER (WHERE x."src" IS NOT NULL AND x.rn <= ${MAX_ITEM_SOURCES}::int),
                   '[]'::jsonb) AS sources
          FROM (
            SELECT r."targetHash", r."anchor", r."area", su."url" AS "src",
                   row_number() OVER (PARTITION BY r."targetHash" ORDER BY su."url") AS rn
            FROM "plans_seo_pipeline"."wm_link_refs" r
            LEFT JOIN "plans_seo_pipeline"."wm_link_urls" su ON su."scanId" = ${scan.id} AND su."urlHash" = r."sourceHash"
            WHERE r."scanId" = ${scan.id} AND r."area" = 'image'
          ) x
          GROUP BY x."targetHash"
        ) g
        JOIN "plans_seo_pipeline"."wm_link_urls" u ON u."scanId" = ${scan.id} AND u."urlHash" = g."targetHash"
        ON CONFLICT ("scanId", "kind", "urlHash") DO NOTHING`, deadline);

      return links + images;
    } catch (e) {
      // All or nothing: half an inventory would replace the complete one of the scan before (dropOlderCrawlItems).
      await prisma.$executeRaw`DELETE FROM "plans_seo_pipeline"."wm_crawl_items" WHERE "scanId" = ${scan.id}`.catch(() => undefined);
      throw e;
    }
  });
}

/** After a scan is DONE and its items are written: the items of every older scan of the monitor go. */
export async function dropOlderCrawlItems(monitorId: string, keepScanId: string): Promise<void> {
  await crawlBestEffort("remove the previous crawl items", async () => {
    // Only when this scan has items: otherwise the older ones are still the best the Crawler can show.
    await prisma.$executeRaw`
      DELETE FROM "plans_seo_pipeline"."wm_crawl_items"
      WHERE "monitorId" = ${monitorId} AND "scanId" <> ${keepScanId}
        AND EXISTS (SELECT 1 FROM "plans_seo_pipeline"."wm_crawl_items" k WHERE k."scanId" = ${keepScanId})`;
  });
}

/** The items of a scan that failed or was cancelled. */
export async function dropCrawlItemsOfScan(scanId: string): Promise<void> {
  await crawlBestEffort("remove the crawl items of a failed scan", async () => {
    await prisma.$executeRaw`DELETE FROM "plans_seo_pipeline"."wm_crawl_items" WHERE "scanId" = ${scanId}`;
  });
}

/** Everything the Crawler keeps for these monitors (used when a monitor is deleted). */
export async function dropCrawlItemsOfMonitors(monitorIds: string[]): Promise<void> {
  if (!monitorIds.length) return;
  await crawlBestEffort("remove the crawl items of deleted monitors", async () => {
    await prisma.$executeRaw`DELETE FROM "plans_seo_pipeline"."wm_crawl_items" WHERE "monitorId" = ANY(${monitorIds}::text[])`;
  });
}

/** Hourly: items of monitors that no longer exist. */
export async function crawlHousekeeping(): Promise<void> {
  await crawlBestEffort("crawl housekeeping", async () => {
    await prisma.$executeRaw`DELETE FROM "plans_seo_pipeline"."wm_crawl_items" WHERE "monitorId" NOT IN (SELECT "id" FROM "plans_seo_pipeline"."wm_monitors")`;
  });
}
