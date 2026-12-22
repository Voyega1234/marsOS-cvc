-- Seeding > Google Alerts: 3 independent tables (sd_alerts, sd_alert_items, sd_alert_settings). CREATE only, safe to re-run, never alters existing tables.
-- Source of truth for the models: prisma/schema.prisma (SdAlert, SdAlertItem, SdAlertSetting).
-- The owner runs this file by hand once in the Supabase SQL editor of the SEO PROJECT.
-- No foreign keys: every cross-table link is a plain TEXT id.

BEGIN;

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."sd_alerts" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "term" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "termKey" TEXT NOT NULL,
    "feedUrl" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "lastCheckDay" TEXT,
    "lastCheckedAt" TIMESTAMP(3),
    "checkingAt" TIMESTAMP(3),
    "lastError" TEXT,
    "lastNewCount" INTEGER NOT NULL DEFAULT 0,
    "costUsd" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sd_alerts_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."sd_alert_items" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "alertId" TEXT NOT NULL,
    "urlKey" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "snippet" TEXT,
    "domain" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "platform" TEXT NOT NULL DEFAULT 'web',
    "publishedAt" TIMESTAMP(3),
    "brandHit" BOOLEAN NOT NULL DEFAULT false,
    "names" JSONB NOT NULL DEFAULT '[]',
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),

    CONSTRAINT "sd_alert_items_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."sd_alert_settings" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "dailyEnabled" BOOLEAN NOT NULL DEFAULT false,
    "sendHour" INTEGER NOT NULL DEFAULT 8,
    "useNews" BOOLEAN NOT NULL DEFAULT true,
    "useWeb" BOOLEAN NOT NULL DEFAULT true,
    "slackChannelId" TEXT,
    "slackChannelName" TEXT,
    "lastDigestDay" TEXT,
    "lastDigestAt" TIMESTAMP(3),
    "lastDigestError" TEXT,
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sd_alert_settings_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "sd_alerts_projectId_kind_termKey_key" ON "plans_seo_pipeline"."sd_alerts"("projectId", "kind", "termKey");
CREATE INDEX IF NOT EXISTS "sd_alerts_organizationId_projectId_idx" ON "plans_seo_pipeline"."sd_alerts"("organizationId", "projectId");
CREATE UNIQUE INDEX IF NOT EXISTS "sd_alert_items_projectId_urlKey_key" ON "plans_seo_pipeline"."sd_alert_items"("projectId", "urlKey");
CREATE INDEX IF NOT EXISTS "sd_alert_items_organizationId_projectId_firstSeenAt_idx" ON "plans_seo_pipeline"."sd_alert_items"("organizationId", "projectId", "firstSeenAt");
CREATE INDEX IF NOT EXISTS "sd_alert_items_alertId_idx" ON "plans_seo_pipeline"."sd_alert_items"("alertId");
CREATE UNIQUE INDEX IF NOT EXISTS "sd_alert_settings_projectId_key" ON "plans_seo_pipeline"."sd_alert_settings"("projectId");

COMMIT;
