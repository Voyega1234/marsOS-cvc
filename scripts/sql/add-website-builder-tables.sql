-- Website Builder module: 19 independent tables (wb_*) — CREATE only, safe to re-run, never alters existing tables.
-- Source of truth for the models: prisma/schema.prisma (WbCustomer ... WbInterchange). Docs: src/lib/website-builder/docs/DATABASE_SCHEMA.md
-- ต้องรัน 1 ครั้งด้วยมือใน Supabase SQL editor ของโปรเจกต์ "SEO PROJECT" (ref falakbebwdnrbkvnamrs) โดยเจ้าของ
-- (The owner runs this file by hand in the Supabase SQL editor. Run on production by the owner on 2026-11-29: "Success. No rows returned".)
-- No foreign keys: every cross-table link is a plain TEXT id.

BEGIN;

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."wb_customers" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "industry" TEXT,
    "website" TEXT,
    "contactName" TEXT,
    "contactEmail" TEXT,
    "contactPhone" TEXT,
    "notes" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wb_customers_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "wb_customers_organizationId_status_idx" ON "plans_seo_pipeline"."wb_customers"("organizationId", "status");

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."wb_company_profiles" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "businessSummary" TEXT,
    "services" TEXT NOT NULL DEFAULT '[]',
    "targetAudience" TEXT,
    "toneOfVoice" TEXT,
    "sellingPoints" TEXT NOT NULL DEFAULT '[]',
    "brandColors" TEXT NOT NULL DEFAULT '[]',
    "brandFonts" TEXT NOT NULL DEFAULT '[]',
    "logoAssetId" TEXT,
    "sourceNotes" TEXT,
    "sourceUrls" TEXT NOT NULL DEFAULT '[]',
    "analysis" TEXT NOT NULL DEFAULT '{}',
    "analyzedAt" TIMESTAMP(3),
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wb_company_profiles_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "wb_company_profiles_customerId_key" ON "plans_seo_pipeline"."wb_company_profiles"("customerId");
CREATE INDEX IF NOT EXISTS "wb_company_profiles_organizationId_idx" ON "plans_seo_pipeline"."wb_company_profiles"("organizationId");

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."wb_projects" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "language" TEXT NOT NULL DEFAULT 'th',
    "siteType" TEXT,
    "brief" TEXT,
    "designLibraryId" TEXT,
    "activeVariantId" TEXT,
    "previewConnectionId" TEXT,
    "destinationConnectionId" TEXT,
    "approvedApprovalId" TEXT,
    "lockedAt" TIMESTAMP(3),
    "revision" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wb_projects_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "wb_projects_organizationId_customerId_idx" ON "plans_seo_pipeline"."wb_projects"("organizationId", "customerId");
CREATE INDEX IF NOT EXISTS "wb_projects_organizationId_status_idx" ON "plans_seo_pipeline"."wb_projects"("organizationId", "status");

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."wb_design_library" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'general',
    "description" TEXT,
    "tags" TEXT NOT NULL DEFAULT '[]',
    "thumbnailAssetId" TEXT,
    "logoAssetId" TEXT,
    "sourceUrl" TEXT,
    "usageRights" TEXT NOT NULL DEFAULT 'unknown',
    "usageNotes" TEXT,
    "designMd" TEXT NOT NULL,
    "tokens" TEXT NOT NULL DEFAULT '{}',
    "tokenStatus" TEXT NOT NULL DEFAULT 'PENDING',
    "useCount" INTEGER NOT NULL DEFAULT 0,
    "viewCount" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "source" TEXT NOT NULL DEFAULT 'manual',
    "externalId" TEXT,
    "referenceUrl" TEXT,
    "contentSha256" TEXT,
    "theme" TEXT,
    "preview" TEXT NOT NULL DEFAULT '{}',
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wb_design_library_pkey" PRIMARY KEY ("id")
);

-- For databases where wb_design_library was created before these columns existed.
ALTER TABLE "plans_seo_pipeline"."wb_design_library" ADD COLUMN IF NOT EXISTS "source" TEXT NOT NULL DEFAULT 'manual';
ALTER TABLE "plans_seo_pipeline"."wb_design_library" ADD COLUMN IF NOT EXISTS "externalId" TEXT;
ALTER TABLE "plans_seo_pipeline"."wb_design_library" ADD COLUMN IF NOT EXISTS "referenceUrl" TEXT;
ALTER TABLE "plans_seo_pipeline"."wb_design_library" ADD COLUMN IF NOT EXISTS "contentSha256" TEXT;
ALTER TABLE "plans_seo_pipeline"."wb_design_library" ADD COLUMN IF NOT EXISTS "theme" TEXT;
ALTER TABLE "plans_seo_pipeline"."wb_design_library" ADD COLUMN IF NOT EXISTS "preview" TEXT NOT NULL DEFAULT '{}';

CREATE UNIQUE INDEX IF NOT EXISTS "wb_design_library_organizationId_source_externalId_key" ON "plans_seo_pipeline"."wb_design_library"("organizationId", "source", "externalId");

CREATE INDEX IF NOT EXISTS "wb_design_library_organizationId_status_createdAt_idx" ON "plans_seo_pipeline"."wb_design_library"("organizationId", "status", "createdAt");
CREATE INDEX IF NOT EXISTS "wb_design_library_organizationId_category_idx" ON "plans_seo_pipeline"."wb_design_library"("organizationId", "category");

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."wb_design_systems" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "libraryId" TEXT,
    "designMd" TEXT NOT NULL DEFAULT '',
    "tokens" TEXT NOT NULL DEFAULT '{}',
    "overrides" TEXT NOT NULL DEFAULT '{}',
    "revision" INTEGER NOT NULL DEFAULT 0,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wb_design_systems_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "wb_design_systems_projectId_key" ON "plans_seo_pipeline"."wb_design_systems"("projectId");
CREATE INDEX IF NOT EXISTS "wb_design_systems_organizationId_idx" ON "plans_seo_pipeline"."wb_design_systems"("organizationId");

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."wb_design_variants" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'DEFAULT',
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "direction" TEXT NOT NULL DEFAULT '{}',
    "tree" TEXT NOT NULL DEFAULT '{}',
    "critique" TEXT NOT NULL DEFAULT '{}',
    "score" DOUBLE PRECISION,
    "selected" BOOLEAN NOT NULL DEFAULT false,
    "aiJobId" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wb_design_variants_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "wb_design_variants_organizationId_projectId_idx" ON "plans_seo_pipeline"."wb_design_variants"("organizationId", "projectId");

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."wb_assets" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "projectId" TEXT,
    "customerId" TEXT,
    "libraryId" TEXT,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "width" INTEGER,
    "height" INTEGER,
    "alt" TEXT,
    "source" TEXT NOT NULL DEFAULT 'UPLOAD',
    "remoteMap" TEXT NOT NULL DEFAULT '{}',
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wb_assets_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "wb_assets_organizationId_projectId_idx" ON "plans_seo_pipeline"."wb_assets"("organizationId", "projectId");
CREATE INDEX IF NOT EXISTS "wb_assets_organizationId_sha256_idx" ON "plans_seo_pipeline"."wb_assets"("organizationId", "sha256");

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."wb_asset_blobs" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "data" BYTEA NOT NULL,

    CONSTRAINT "wb_asset_blobs_pkey" PRIMARY KEY ("id")
);

-- bytes are already compressed (images, zip) — no need for Postgres to compress again
ALTER TABLE "plans_seo_pipeline"."wb_asset_blobs" ALTER COLUMN "data" SET STORAGE EXTERNAL;

CREATE INDEX IF NOT EXISTS "wb_asset_blobs_organizationId_idx" ON "plans_seo_pipeline"."wb_asset_blobs"("organizationId");

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."wb_pages" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "pageType" TEXT NOT NULL DEFAULT 'PAGE',
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isHome" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "tree" TEXT NOT NULL DEFAULT '{}',
    "seo" TEXT NOT NULL DEFAULT '{}',
    "settings" TEXT NOT NULL DEFAULT '{}',
    "revision" INTEGER NOT NULL DEFAULT 0,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wb_pages_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "wb_pages_projectId_pageType_slug_key" ON "plans_seo_pipeline"."wb_pages"("projectId", "pageType", "slug");
CREATE INDEX IF NOT EXISTS "wb_pages_organizationId_projectId_idx" ON "plans_seo_pipeline"."wb_pages"("organizationId", "projectId");

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."wb_page_versions" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "pageId" TEXT NOT NULL,
    "versionNo" INTEGER NOT NULL,
    "label" TEXT,
    "reason" TEXT NOT NULL DEFAULT 'MANUAL',
    "tree" TEXT NOT NULL,
    "seo" TEXT NOT NULL DEFAULT '{}',
    "settings" TEXT NOT NULL DEFAULT '{}',
    "treeHash" TEXT NOT NULL,
    "immutable" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wb_page_versions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "wb_page_versions_pageId_versionNo_key" ON "plans_seo_pipeline"."wb_page_versions"("pageId", "versionNo");
CREATE INDEX IF NOT EXISTS "wb_page_versions_organizationId_projectId_idx" ON "plans_seo_pipeline"."wb_page_versions"("organizationId", "projectId");

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."wb_ai_jobs" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "projectId" TEXT,
    "customerId" TEXT,
    "pageId" TEXT,
    "operation" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "progress" INTEGER NOT NULL DEFAULT 0,
    "step" TEXT,
    "totalSteps" INTEGER NOT NULL DEFAULT 0,
    "doneSteps" INTEGER NOT NULL DEFAULT 0,
    "input" TEXT NOT NULL DEFAULT '{}',
    "output" TEXT NOT NULL DEFAULT '{}',
    "state" TEXT NOT NULL DEFAULT '{}',
    "error" TEXT,
    "costUsd" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "tokens" INTEGER NOT NULL DEFAULT 0,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lockedAt" TIMESTAMP(3),
    "cancelRequested" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT NOT NULL,
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wb_ai_jobs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "wb_ai_jobs_organizationId_projectId_createdAt_idx" ON "plans_seo_pipeline"."wb_ai_jobs"("organizationId", "projectId", "createdAt");
CREATE INDEX IF NOT EXISTS "wb_ai_jobs_organizationId_status_idx" ON "plans_seo_pipeline"."wb_ai_jobs"("organizationId", "status");

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."wb_previews" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "label" TEXT,
    "snapshot" TEXT NOT NULL DEFAULT '{}',
    "expiresAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "allowComments" BOOLEAN NOT NULL DEFAULT true,
    "viewCount" INTEGER NOT NULL DEFAULT 0,
    "lastViewedAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wb_previews_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "wb_previews_tokenHash_key" ON "plans_seo_pipeline"."wb_previews"("tokenHash");
CREATE INDEX IF NOT EXISTS "wb_previews_organizationId_projectId_idx" ON "plans_seo_pipeline"."wb_previews"("organizationId", "projectId");

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."wb_comments" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "previewId" TEXT,
    "pageId" TEXT,
    "pageVersionId" TEXT,
    "componentId" TEXT,
    "parentId" TEXT,
    "authorType" TEXT NOT NULL DEFAULT 'STAFF',
    "authorName" TEXT NOT NULL,
    "authorUserId" TEXT,
    "body" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "anchor" TEXT NOT NULL DEFAULT '{}',
    "resolvedAt" TIMESTAMP(3),
    "resolvedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wb_comments_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "wb_comments_organizationId_projectId_status_idx" ON "plans_seo_pipeline"."wb_comments"("organizationId", "projectId", "status");

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."wb_approvals" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "previewId" TEXT,
    "decision" TEXT NOT NULL,
    "approverName" TEXT NOT NULL,
    "approverEmail" TEXT,
    "note" TEXT,
    "snapshot" TEXT NOT NULL,
    "snapshotHash" TEXT NOT NULL,
    "userAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wb_approvals_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "wb_approvals_organizationId_projectId_idx" ON "plans_seo_pipeline"."wb_approvals"("organizationId", "projectId");

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."wb_wp_connections" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "customerId" TEXT,
    "name" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'DESTINATION',
    "siteUrl" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "appPasswordEnc" TEXT NOT NULL,
    "bridgeKeyEnc" TEXT,
    "status" TEXT NOT NULL DEFAULT 'UNVERIFIED',
    "capabilities" TEXT NOT NULL DEFAULT '{}',
    "lastCheckedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "revokedAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wb_wp_connections_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "wb_wp_connections_organizationId_customerId_idx" ON "plans_seo_pipeline"."wb_wp_connections"("organizationId", "customerId");
CREATE INDEX IF NOT EXISTS "wb_wp_connections_organizationId_status_idx" ON "plans_seo_pipeline"."wb_wp_connections"("organizationId", "status");

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."wb_deployments" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'PREVIEW',
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "packageAssetId" TEXT,
    "packageHash" TEXT,
    "manifest" TEXT NOT NULL DEFAULT '{}',
    "remoteJobId" TEXT,
    "result" TEXT NOT NULL DEFAULT '{}',
    "log" TEXT NOT NULL DEFAULT '',
    "qa" TEXT NOT NULL DEFAULT '{}',
    "rollbackOfId" TEXT,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wb_deployments_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "wb_deployments_organizationId_projectId_createdAt_idx" ON "plans_seo_pipeline"."wb_deployments"("organizationId", "projectId", "createdAt");

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."wb_handovers" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "deploymentId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "checklist" TEXT NOT NULL DEFAULT '[]',
    "notes" TEXT,
    "credentialsRevokedAt" TIMESTAMP(3),
    "bridgeRemovedAt" TIMESTAMP(3),
    "verifiedAt" TIMESTAMP(3),
    "report" TEXT NOT NULL DEFAULT '{}',
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wb_handovers_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "wb_handovers_organizationId_projectId_idx" ON "plans_seo_pipeline"."wb_handovers"("organizationId", "projectId");

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."wb_settings" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wb_settings_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "wb_settings_organizationId_key_key" ON "plans_seo_pipeline"."wb_settings"("organizationId", "key");

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."wb_interchanges" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "pageId" TEXT,
    "target" TEXT NOT NULL,
    "direction" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "baseRevision" INTEGER NOT NULL DEFAULT 0,
    "payloadAssetId" TEXT,
    "summary" TEXT NOT NULL DEFAULT '{}',
    "diff" TEXT NOT NULL DEFAULT '{}',
    "error" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wb_interchanges_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "wb_interchanges_organizationId_projectId_createdAt_idx" ON "plans_seo_pipeline"."wb_interchanges"("organizationId", "projectId", "createdAt");

COMMIT;
