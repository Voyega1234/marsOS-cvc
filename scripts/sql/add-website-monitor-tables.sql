-- Website Monitor module: 6 independent tables (wm_*) — CREATE only, safe to re-run, never alters existing tables.
-- Source of truth for the models: prisma/schema.prisma (WmMonitor ... WmSettings).
-- The owner runs this file by hand in the Supabase SQL editor of the SEO PROJECT. Run on production 2026-11-30.
-- No foreign keys: every cross-table link is a plain TEXT id.

BEGIN;

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."wm_monitors" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "keyword" TEXT,
    "keywordMode" TEXT NOT NULL DEFAULT 'present',
    "intervalSec" INTEGER NOT NULL DEFAULT 60,
    "timeoutMs" INTEGER NOT NULL DEFAULT 10000,
    "slowThresholdMs" INTEGER,
    "paused" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "statusSince" TIMESTAMP(3) NOT NULL,
    "consecutiveFailures" INTEGER NOT NULL DEFAULT 0,
    "firstFailureAt" TIMESTAMP(3),
    "lastCheckedAt" TIMESTAMP(3),
    "nextCheckAt" TIMESTAMP(3) NOT NULL,
    "lastError" TEXT,
    "sslExpiresAt" TIMESTAMP(3),
    "sslCheckedAt" TIMESTAMP(3),
    "sslIssuer" TEXT,
    "sslAlertStage" INTEGER,
    "openIncidentId" TEXT,
    "slowStreak" INTEGER NOT NULL DEFAULT 0,
    "notify" BOOLEAN NOT NULL DEFAULT true,
    "claimToken" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wm_monitors_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "wm_monitors_organizationId_url_key" ON "plans_seo_pipeline"."wm_monitors"("organizationId", "url");
CREATE INDEX IF NOT EXISTS "wm_monitors_paused_nextCheckAt_idx" ON "plans_seo_pipeline"."wm_monitors"("paused", "nextCheckAt");
CREATE INDEX IF NOT EXISTS "wm_monitors_organizationId_idx" ON "plans_seo_pipeline"."wm_monitors"("organizationId");
CREATE INDEX IF NOT EXISTS "wm_monitors_claimToken_idx" ON "plans_seo_pipeline"."wm_monitors"("claimToken");

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."wm_checks" (
    "id" BIGSERIAL NOT NULL,
    "monitorId" TEXT NOT NULL,
    "checkedAt" TIMESTAMP(3) NOT NULL,
    "ok" BOOLEAN NOT NULL,
    "httpStatus" INTEGER,
    "responseMs" INTEGER,
    "cause" TEXT,

    CONSTRAINT "wm_checks_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "wm_checks_monitorId_checkedAt_idx" ON "plans_seo_pipeline"."wm_checks"("monitorId", "checkedAt");
CREATE INDEX IF NOT EXISTS "wm_checks_checkedAt_idx" ON "plans_seo_pipeline"."wm_checks"("checkedAt");

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."wm_incidents" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "monitorId" TEXT NOT NULL,
    "cause" TEXT NOT NULL,
    "causeDetail" TEXT,
    "httpStatus" INTEGER,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "resolvedAt" TIMESTAMP(3),
    "durationSec" INTEGER,
    "alertedAt" TIMESTAMP(3),

    CONSTRAINT "wm_incidents_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "wm_incidents_organizationId_startedAt_idx" ON "plans_seo_pipeline"."wm_incidents"("organizationId", "startedAt");
CREATE INDEX IF NOT EXISTS "wm_incidents_monitorId_startedAt_idx" ON "plans_seo_pipeline"."wm_incidents"("monitorId", "startedAt");

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."wm_daily_stats" (
    "id" TEXT NOT NULL,
    "monitorId" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "checks" INTEGER NOT NULL,
    "okChecks" INTEGER NOT NULL,
    "avgMs" INTEGER,
    "minMs" INTEGER,
    "maxMs" INTEGER,

    CONSTRAINT "wm_daily_stats_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "wm_daily_stats_monitorId_day_key" ON "plans_seo_pipeline"."wm_daily_stats"("monitorId", "day");

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."wm_maintenance" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "monitorId" TEXT,
    "title" TEXT NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wm_maintenance_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "wm_maintenance_organizationId_endsAt_idx" ON "plans_seo_pipeline"."wm_maintenance"("organizationId", "endsAt");

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."wm_settings" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "slackWebhookEnc" TEXT,
    "defaultIntervalSec" INTEGER NOT NULL DEFAULT 60,
    "defaultTimeoutMs" INTEGER NOT NULL DEFAULT 10000,
    "confirmFailures" INTEGER NOT NULL DEFAULT 2,
    "notifyDown" BOOLEAN NOT NULL DEFAULT true,
    "notifyUp" BOOLEAN NOT NULL DEFAULT true,
    "notifySsl" BOOLEAN NOT NULL DEFAULT true,
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wm_settings_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "wm_settings_organizationId_key" ON "plans_seo_pipeline"."wm_settings"("organizationId");

COMMIT;
