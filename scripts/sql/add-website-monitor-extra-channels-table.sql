-- Website Monitor module: 1 new independent table.
--   wm_monitor_extra_channels : more Slack channels of a monitor beyond the one in wm_monitor_channels.
--     kind 'monitor' = further Website Monitor channels (the wm_monitor_channels row stays the first one),
--     kind 'audit'   = the channels the Site Audit / broken-link scan report goes to.
-- Safe to re-run: every statement uses IF NOT EXISTS. Never alters or reads an existing table, inserts no rows.
-- Source of truth for the model: prisma/schema.prisma (WmMonitorExtraChannel).
-- The owner runs this file by hand in the Supabase SQL editor of the SEO PROJECT.
-- Until it is run, everything else in Website Monitor keeps working: every site keeps its one Website Monitor channel,
-- and saving two or more Website Monitor channels, or any Site Audit channel, answers that this table is missing.
-- No foreign keys: every link is a plain TEXT id.

BEGIN;

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."wm_monitor_extra_channels" (
    "id" TEXT NOT NULL,
    "monitorId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "channelName" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "wm_monitor_extra_channels_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "wm_monitor_extra_channels_monitorId_kind_channelId_key" ON "plans_seo_pipeline"."wm_monitor_extra_channels"("monitorId", "kind", "channelId");
CREATE INDEX IF NOT EXISTS "wm_monitor_extra_channels_monitorId_idx" ON "plans_seo_pipeline"."wm_monitor_extra_channels"("monitorId");

COMMIT;
