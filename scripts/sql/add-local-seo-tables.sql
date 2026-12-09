-- Local SEO module: 8 independent tables (ls_*) — CREATE only, safe to re-run, never alters existing tables.
-- Source of truth for the models: prisma/schema.prisma (LsLocation ... LsUsage).
-- The owner runs this file by hand in the Supabase SQL editor of the SEO PROJECT.
-- No foreign keys: every cross-table link is a plain TEXT id.

BEGIN;

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."ls_locations" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "placeId" TEXT NOT NULL,
    "cid" TEXT,
    "address" TEXT,
    "lat" DOUBLE PRECISION NOT NULL,
    "lng" DOUBLE PRECISION NOT NULL,
    "category" TEXT,
    "rating" DOUBLE PRECISION,
    "votesCount" INTEGER,
    "phone" TEXT,
    "website" TEXT,
    "gridSize" INTEGER NOT NULL DEFAULT 9,
    "radiusKm" DOUBLE PRECISION NOT NULL DEFAULT 2,
    "zoom" INTEGER NOT NULL DEFAULT 15,
    "language" TEXT NOT NULL DEFAULT 'th',
    "schedule" TEXT NOT NULL DEFAULT 'manual',
    "scheduleDay" INTEGER NOT NULL DEFAULT 1,
    "nextRunAt" TIMESTAMP(3),
    "lastScanAt" TIMESTAMP(3),
    "lastScanId" TEXT,
    "archived" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ls_locations_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."ls_keywords" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "locationId" TEXT NOT NULL,
    "keyword" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ls_keywords_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."ls_scans" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "locationId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'RUNNING',
    "mode" TEXT NOT NULL DEFAULT 'queue',
    "trigger" TEXT NOT NULL DEFAULT 'manual',
    "placeId" TEXT NOT NULL,
    "cid" TEXT,
    "centerLat" DOUBLE PRECISION NOT NULL,
    "centerLng" DOUBLE PRECISION NOT NULL,
    "gridSize" INTEGER NOT NULL,
    "radiusKm" DOUBLE PRECISION NOT NULL,
    "zoom" INTEGER NOT NULL,
    "language" TEXT NOT NULL,
    "pointsTotal" INTEGER NOT NULL DEFAULT 0,
    "pointsDone" INTEGER NOT NULL DEFAULT 0,
    "pointsFailed" INTEGER NOT NULL DEFAULT 0,
    "estimatedCostUsd" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "costUsd" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "summary" JSONB,
    "periodKey" TEXT,
    "error" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ls_scans_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."ls_scan_points" (
    "id" BIGSERIAL NOT NULL,
    "organizationId" TEXT NOT NULL,
    "scanId" TEXT NOT NULL,
    "keywordId" TEXT NOT NULL,
    "keyword" TEXT NOT NULL,
    "idx" INTEGER NOT NULL,
    "row" INTEGER NOT NULL,
    "col" INTEGER NOT NULL,
    "lat" DOUBLE PRECISION NOT NULL,
    "lng" DOUBLE PRECISION NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "dfsTaskId" TEXT,
    "rank" INTEGER,
    "resultsCount" INTEGER,
    "costUsd" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "top" JSONB,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lockedAt" TIMESTAMP(3),
    "postedAt" TIMESTAMP(3),
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ls_scan_points_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."ls_places" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "placeId" TEXT NOT NULL,
    "cid" TEXT,
    "title" TEXT NOT NULL,
    "address" TEXT,
    "lat" DOUBLE PRECISION,
    "lng" DOUBLE PRECISION,
    "category" TEXT,
    "additionalCategories" JSONB,
    "rating" DOUBLE PRECISION,
    "votesCount" INTEGER,
    "ratingDistribution" JSONB,
    "totalPhotos" INTEGER,
    "isClaimed" BOOLEAN,
    "phone" TEXT,
    "domain" TEXT,
    "url" TEXT,
    "workHours" JSONB,
    "mainImage" TEXT,
    "reviewsStatus" TEXT NOT NULL DEFAULT 'NONE',
    "reviewsTaskId" TEXT,
    "reviewsRequestedAt" TIMESTAMP(3),
    "reviewsFetchedAt" TIMESTAMP(3),
    "reviewsTotal" INTEGER,
    "reviewsError" TEXT,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ls_places_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."ls_reviews" (
    "id" BIGSERIAL NOT NULL,
    "organizationId" TEXT NOT NULL,
    "placeId" TEXT NOT NULL,
    "reviewId" TEXT NOT NULL,
    "rating" DOUBLE PRECISION,
    "text" TEXT,
    "language" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "ownerAnswer" TEXT,
    "highlights" JSONB,
    "photosCount" INTEGER,
    "localGuide" BOOLEAN,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ls_reviews_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."ls_analyses" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "locationId" TEXT NOT NULL,
    "scanId" TEXT,
    "keywordId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'DONE',
    "model" TEXT,
    "result" JSONB,
    "costUsd" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "tokens" INTEGER,
    "error" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ls_analyses_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."ls_usage" (
    "id" BIGSERIAL NOT NULL,
    "organizationId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "calls" INTEGER NOT NULL DEFAULT 0,
    "costUsd" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "locationId" TEXT,
    "scanId" TEXT,
    "userId" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ls_usage_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "ls_locations_organizationId_placeId_key" ON "plans_seo_pipeline"."ls_locations"("organizationId", "placeId");
CREATE INDEX IF NOT EXISTS "ls_locations_organizationId_idx" ON "plans_seo_pipeline"."ls_locations"("organizationId");
CREATE INDEX IF NOT EXISTS "ls_locations_schedule_nextRunAt_idx" ON "plans_seo_pipeline"."ls_locations"("schedule", "nextRunAt");

CREATE UNIQUE INDEX IF NOT EXISTS "ls_keywords_locationId_keyword_key" ON "plans_seo_pipeline"."ls_keywords"("locationId", "keyword");
CREATE INDEX IF NOT EXISTS "ls_keywords_organizationId_idx" ON "plans_seo_pipeline"."ls_keywords"("organizationId");

CREATE UNIQUE INDEX IF NOT EXISTS "ls_scans_locationId_periodKey_key" ON "plans_seo_pipeline"."ls_scans"("locationId", "periodKey");
CREATE INDEX IF NOT EXISTS "ls_scans_organizationId_locationId_createdAt_idx" ON "plans_seo_pipeline"."ls_scans"("organizationId", "locationId", "createdAt");
CREATE INDEX IF NOT EXISTS "ls_scans_status_updatedAt_idx" ON "plans_seo_pipeline"."ls_scans"("status", "updatedAt");

CREATE INDEX IF NOT EXISTS "ls_scan_points_scanId_status_idx" ON "plans_seo_pipeline"."ls_scan_points"("scanId", "status");
CREATE INDEX IF NOT EXISTS "ls_scan_points_scanId_keywordId_idx" ON "plans_seo_pipeline"."ls_scan_points"("scanId", "keywordId");

CREATE UNIQUE INDEX IF NOT EXISTS "ls_places_organizationId_placeId_key" ON "plans_seo_pipeline"."ls_places"("organizationId", "placeId");
CREATE INDEX IF NOT EXISTS "ls_places_organizationId_reviewsStatus_idx" ON "plans_seo_pipeline"."ls_places"("organizationId", "reviewsStatus");

CREATE UNIQUE INDEX IF NOT EXISTS "ls_reviews_organizationId_placeId_reviewId_key" ON "plans_seo_pipeline"."ls_reviews"("organizationId", "placeId", "reviewId");
CREATE INDEX IF NOT EXISTS "ls_reviews_organizationId_placeId_reviewedAt_idx" ON "plans_seo_pipeline"."ls_reviews"("organizationId", "placeId", "reviewedAt");

CREATE INDEX IF NOT EXISTS "ls_analyses_organizationId_locationId_createdAt_idx" ON "plans_seo_pipeline"."ls_analyses"("organizationId", "locationId", "createdAt");

CREATE INDEX IF NOT EXISTS "ls_usage_organizationId_createdAt_idx" ON "plans_seo_pipeline"."ls_usage"("organizationId", "createdAt");

COMMIT;
