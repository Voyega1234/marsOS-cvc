-- Website Monitor module: 11 new independent tables.
--   Site audit (runs in the same crawl as layer 2)
--     wm_audit_pages       : every internal URL of the latest crawl of a site (pages and the files they load).
--     wm_audit_issues      : each (rule, URL) that has or had an issue; kept between crawls.
--     wm_audit_runs        : the result of one crawl: health score, counts, the figures behind the charts.
--   Slack channel per monitor
--     wm_slack             : the Slack bot token of an organization (stored encrypted) and its default channel.
--     wm_monitor_channels  : which Slack channel a monitor's alerts go to.
--   Layer 2, broken links
--     wm_link_configs      : per monitor: on/off, weekly or daily, day and hour, page limit.
--     wm_link_scans        : one row per crawl of a site.
--     wm_link_urls         : working rows of a running crawl (deleted when the crawl ends).
--     wm_link_refs         : working rows of a running crawl (deleted when the crawl ends).
--     wm_link_issues       : the result: each broken URL and each page that links to it.
--     wm_link_known        : pages seen working, so a later crawl can say "this URL worked until ...".
-- Safe to re-run: every statement uses IF NOT EXISTS. Never alters or reads an existing table, inserts no rows.
-- Source of truth for the models: prisma/schema.prisma (WmSlack, WmMonitorChannel, WmLink*, WmAudit*).
-- The owner runs this file by hand in the Supabase SQL editor of the SEO PROJECT.
-- Until it is run, everything else in Website Monitor keeps working: alerts keep going to the one webhook,
-- and the Broken Links pages say the tables are missing.
-- No foreign keys: every link is a plain TEXT id.

BEGIN;

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."wm_slack" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "botTokenEnc" TEXT,
    "teamName" TEXT,
    "defaultChannelId" TEXT,
    "defaultChannelName" TEXT,
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wm_slack_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "wm_slack_organizationId_key" ON "plans_seo_pipeline"."wm_slack"("organizationId");

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."wm_monitor_channels" (
    "id" TEXT NOT NULL,
    "monitorId" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "channelName" TEXT NOT NULL,

    CONSTRAINT "wm_monitor_channels_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "wm_monitor_channels_monitorId_key" ON "plans_seo_pipeline"."wm_monitor_channels"("monitorId");

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."wm_link_configs" (
    "id" TEXT NOT NULL,
    "monitorId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "frequency" TEXT NOT NULL DEFAULT 'weekly',
    "weekday" INTEGER NOT NULL DEFAULT 1,
    "hour" INTEGER NOT NULL DEFAULT 9,
    "maxPages" INTEGER NOT NULL DEFAULT 500,
    "checkExternal" BOOLEAN NOT NULL DEFAULT false,
    "nextRunAt" TIMESTAMP(3),
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wm_link_configs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "wm_link_configs_monitorId_key" ON "plans_seo_pipeline"."wm_link_configs"("monitorId");
CREATE INDEX IF NOT EXISTS "wm_link_configs_enabled_nextRunAt_idx" ON "plans_seo_pipeline"."wm_link_configs"("enabled", "nextRunAt");
CREATE INDEX IF NOT EXISTS "wm_link_configs_organizationId_idx" ON "plans_seo_pipeline"."wm_link_configs"("organizationId");

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."wm_link_scans" (
    "id" TEXT NOT NULL,
    "monitorId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "trigger" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'RUNNING',
    "phase" TEXT NOT NULL DEFAULT 'seed',
    "maxPages" INTEGER NOT NULL,
    "checkExternal" BOOLEAN NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "heartbeatAt" TIMESTAMP(3) NOT NULL,
    "finishedAt" TIMESTAMP(3),
    "claimToken" TEXT,
    "pagesCrawled" INTEGER NOT NULL DEFAULT 0,
    "urlsChecked" INTEGER NOT NULL DEFAULT 0,
    "brokenTargets" INTEGER NOT NULL DEFAULT 0,
    "brokenRefs" INTEGER NOT NULL DEFAULT 0,
    "newBroken" INTEGER NOT NULL DEFAULT 0,
    "fixedCount" INTEGER NOT NULL DEFAULT 0,
    "truncated" BOOLEAN NOT NULL DEFAULT false,
    "error" TEXT,
    "alertedAt" TIMESTAMP(3),

    CONSTRAINT "wm_link_scans_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "wm_link_scans_status_heartbeatAt_idx" ON "plans_seo_pipeline"."wm_link_scans"("status", "heartbeatAt");
CREATE INDEX IF NOT EXISTS "wm_link_scans_monitorId_startedAt_idx" ON "plans_seo_pipeline"."wm_link_scans"("monitorId", "startedAt");

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."wm_link_urls" (
    "id" BIGSERIAL NOT NULL,
    "scanId" TEXT NOT NULL,
    "urlHash" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "internal" BOOLEAN NOT NULL,
    "depth" INTEGER NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "httpStatus" INTEGER,
    "error" TEXT,
    "finalUrl" TEXT,
    "foundOn" TEXT,

    CONSTRAINT "wm_link_urls_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "wm_link_urls_scanId_urlHash_key" ON "plans_seo_pipeline"."wm_link_urls"("scanId", "urlHash");
CREATE INDEX IF NOT EXISTS "wm_link_urls_scanId_state_id_idx" ON "plans_seo_pipeline"."wm_link_urls"("scanId", "state", "id");

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."wm_link_refs" (
    "id" BIGSERIAL NOT NULL,
    "scanId" TEXT NOT NULL,
    "sourceHash" TEXT NOT NULL,
    "targetHash" TEXT NOT NULL,
    "anchor" TEXT,
    "area" TEXT NOT NULL,

    CONSTRAINT "wm_link_refs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "wm_link_refs_scanId_sourceHash_targetHash_key" ON "plans_seo_pipeline"."wm_link_refs"("scanId", "sourceHash", "targetHash");
CREATE INDEX IF NOT EXISTS "wm_link_refs_scanId_targetHash_idx" ON "plans_seo_pipeline"."wm_link_refs"("scanId", "targetHash");

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."wm_link_issues" (
    "id" TEXT NOT NULL,
    "monitorId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "scanId" TEXT NOT NULL,
    "targetUrl" TEXT NOT NULL,
    "targetHash" TEXT NOT NULL,
    "internal" BOOLEAN NOT NULL,
    "httpStatus" INTEGER,
    "error" TEXT,
    "sourceUrl" TEXT NOT NULL,
    "sourceHash" TEXT NOT NULL,
    "anchor" TEXT,
    "area" TEXT NOT NULL,
    "inlinkCount" INTEGER NOT NULL,
    "lastOkAt" TIMESTAMP(3),
    "firstSeenAt" TIMESTAMP(3) NOT NULL,
    "lastSeenAt" TIMESTAMP(3) NOT NULL,
    "resolvedAt" TIMESTAMP(3),

    CONSTRAINT "wm_link_issues_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "wm_link_issues_monitorId_targetHash_sourceHash_key" ON "plans_seo_pipeline"."wm_link_issues"("monitorId", "targetHash", "sourceHash");
CREATE INDEX IF NOT EXISTS "wm_link_issues_monitorId_resolvedAt_idx" ON "plans_seo_pipeline"."wm_link_issues"("monitorId", "resolvedAt");
CREATE INDEX IF NOT EXISTS "wm_link_issues_organizationId_resolvedAt_idx" ON "plans_seo_pipeline"."wm_link_issues"("organizationId", "resolvedAt");

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."wm_link_known" (
    "id" BIGSERIAL NOT NULL,
    "monitorId" TEXT NOT NULL,
    "urlHash" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "lastOkAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wm_link_known_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "wm_link_known_monitorId_urlHash_key" ON "plans_seo_pipeline"."wm_link_known"("monitorId", "urlHash");

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."wm_audit_pages" (
    "id" BIGSERIAL NOT NULL,
    "monitorId" TEXT NOT NULL,
    "scanId" TEXT NOT NULL,
    "urlHash" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "depth" INTEGER NOT NULL DEFAULT 0,
    "httpStatus" INTEGER,
    "error" TEXT,
    "redirectUrl" TEXT,
    "contentType" TEXT,
    "ttfbMs" INTEGER,
    "title" TEXT,
    "description" TEXT,
    "h1" TEXT,
    "h1Count" INTEGER NOT NULL DEFAULT 0,
    "canonical" TEXT,
    "noindex" BOOLEAN NOT NULL DEFAULT false,
    "nofollow" BOOLEAN NOT NULL DEFAULT false,
    "inSitemap" BOOLEAN NOT NULL DEFAULT false,
    "inlinks" INTEGER NOT NULL DEFAULT 0,
    "facts" JSONB,
    "errorCount" INTEGER NOT NULL DEFAULT 0,
    "warningCount" INTEGER NOT NULL DEFAULT 0,
    "noticeCount" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "wm_audit_pages_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "wm_audit_pages_scanId_urlHash_key" ON "plans_seo_pipeline"."wm_audit_pages"("scanId", "urlHash");
CREATE INDEX IF NOT EXISTS "wm_audit_pages_monitorId_scanId_idx" ON "plans_seo_pipeline"."wm_audit_pages"("monitorId", "scanId");

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."wm_audit_issues" (
    "id" TEXT NOT NULL,
    "monitorId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "scanId" TEXT NOT NULL,
    "rule" TEXT NOT NULL,
    "level" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "urlHash" TEXT NOT NULL,
    "detail" TEXT,
    "newUrl" BOOLEAN NOT NULL DEFAULT false,
    "firstSeenAt" TIMESTAMP(3) NOT NULL,
    "lastSeenAt" TIMESTAMP(3) NOT NULL,
    "resolvedAt" TIMESTAMP(3),
    "resolvedHow" TEXT,

    CONSTRAINT "wm_audit_issues_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "wm_audit_issues_monitorId_rule_urlHash_key" ON "plans_seo_pipeline"."wm_audit_issues"("monitorId", "rule", "urlHash");
CREATE INDEX IF NOT EXISTS "wm_audit_issues_monitorId_resolvedAt_idx" ON "plans_seo_pipeline"."wm_audit_issues"("monitorId", "resolvedAt");
CREATE INDEX IF NOT EXISTS "wm_audit_issues_organizationId_resolvedAt_idx" ON "plans_seo_pipeline"."wm_audit_issues"("organizationId", "resolvedAt");

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."wm_audit_runs" (
    "id" TEXT NOT NULL,
    "scanId" TEXT NOT NULL,
    "monitorId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "finishedAt" TIMESTAMP(3) NOT NULL,
    "healthScore" INTEGER NOT NULL,
    "internalUrls" INTEGER NOT NULL,
    "urlsWithErrors" INTEGER NOT NULL,
    "errors" INTEGER NOT NULL,
    "warnings" INTEGER NOT NULL,
    "notices" INTEGER NOT NULL,
    "newIssues" INTEGER NOT NULL DEFAULT 0,
    "fixedIssues" INTEGER NOT NULL DEFAULT 0,
    "summary" JSONB NOT NULL,

    CONSTRAINT "wm_audit_runs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "wm_audit_runs_scanId_key" ON "plans_seo_pipeline"."wm_audit_runs"("scanId");
CREATE INDEX IF NOT EXISTS "wm_audit_runs_monitorId_finishedAt_idx" ON "plans_seo_pipeline"."wm_audit_runs"("monitorId", "finishedAt");

COMMIT;
