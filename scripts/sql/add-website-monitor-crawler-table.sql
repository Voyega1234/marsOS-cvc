-- Website Monitor module, Crawler page: 1 new independent table.
--   wm_crawl_items : one row per link target or image the latest finished scan of a monitored site found
--     (kind 'link' or 'image'), with how many pages reference it and up to 20 of those pages.
--     Written once when a scan ends; rows of an older scan of the same site are removed by the next scan.
-- Safe to re-run: every statement uses IF NOT EXISTS. Never alters or reads an existing table, inserts no rows.
-- Source of truth for the model: prisma/schema.prisma (WmCrawlItem).
-- The owner runs this file by hand in the Supabase SQL editor of the SEO PROJECT.
-- Until it is run, everything else in Website Monitor keeps working (scans, Site Audit, the Pages tab of the Crawler);
-- the Links and Images tabs of the Crawler answer that this table is missing.
-- After it is run, one new scan of a site fills the Links and Images tabs of that site.
-- No foreign keys: every link is a plain TEXT id.

BEGIN;

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."wm_crawl_items" (
    "id" TEXT NOT NULL,
    "monitorId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "scanId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "urlHash" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "internal" BOOLEAN NOT NULL DEFAULT false,
    "httpStatus" INTEGER,
    "error" TEXT,
    "redirectUrl" TEXT,
    "checked" BOOLEAN NOT NULL DEFAULT true,
    "sourcePages" INTEGER NOT NULL DEFAULT 0,
    "emptyAnchors" INTEGER NOT NULL DEFAULT 0,
    "flagged" INTEGER NOT NULL DEFAULT 0,
    "noAlt" INTEGER NOT NULL DEFAULT 0,
    "noDimensions" INTEGER NOT NULL DEFAULT 0,
    "noSrcset" INTEGER NOT NULL DEFAULT 0,
    "sources" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wm_crawl_items_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "wm_crawl_items_scanId_kind_urlHash_key" ON "plans_seo_pipeline"."wm_crawl_items"("scanId", "kind", "urlHash");
CREATE INDEX IF NOT EXISTS "wm_crawl_items_monitorId_kind_idx" ON "plans_seo_pipeline"."wm_crawl_items"("monitorId", "kind");

COMMIT;
