-- Website Monitor module: 1 new independent table (wm_domains) for the domain expiry date of each monitor.
-- CREATE only, safe to re-run, never alters or reads any existing table.
-- Source of truth for the model: prisma/schema.prisma (WmDomain).
-- The owner runs this file by hand in the Supabase SQL editor of the SEO PROJECT.
-- Until it is run, everything else in Website Monitor keeps working; only the Domain box stays empty.
-- No foreign keys: "monitorId" is a plain TEXT id of wm_monitors.

BEGIN;

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."wm_domains" (
    "id" TEXT NOT NULL,
    "monitorId" TEXT NOT NULL,
    "domain" TEXT,
    "expiresAt" TIMESTAMP(3),
    "registrar" TEXT,
    "checkedAt" TIMESTAMP(3) NOT NULL,
    "alertStage" INTEGER,
    "error" TEXT,

    CONSTRAINT "wm_domains_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "wm_domains_monitorId_key" ON "plans_seo_pipeline"."wm_domains"("monitorId");

COMMIT;
