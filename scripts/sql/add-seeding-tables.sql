-- Seeding module: 6 independent tables (sd_*). CREATE only, safe to re-run, never alters existing tables.
-- Source of truth for the models: prisma/schema.prisma (SdProject ... SdImage).
-- The owner runs this file by hand in the Supabase SQL editor of the SEO PROJECT.
-- No foreign keys: every cross-table link is a plain TEXT id.

BEGIN;

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."sd_projects" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "brandName" TEXT,
    "brandAliases" JSONB NOT NULL DEFAULT '[]',
    "brandInfo" TEXT,
    "competitors" JSONB NOT NULL DEFAULT '[]',
    "scoreWeights" JSONB,
    "archived" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sd_projects_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."sd_searches" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "keyword" TEXT NOT NULL,
    "language" TEXT NOT NULL DEFAULT 'th',
    "depth" INTEGER NOT NULL DEFAULT 100,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "error" TEXT,
    "organicCount" INTEGER NOT NULL DEFAULT 0,
    "answerableCount" INTEGER NOT NULL DEFAULT 0,
    "costUsd" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sd_searches_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."sd_posts" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "postKey" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "answerable" BOOLEAN NOT NULL DEFAULT false,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "domain" TEXT NOT NULL,
    "commentHint" INTEGER,
    "selected" BOOLEAN NOT NULL DEFAULT false,
    "workStatus" TEXT NOT NULL DEFAULT 'todo',
    "assignee" TEXT,
    "note" TEXT,
    "commentStatus" TEXT NOT NULL DEFAULT 'none',
    "commentError" TEXT,
    "commentRun" TEXT,
    "commentStartedAt" TIMESTAMP(3),
    "commentReadAt" TIMESTAMP(3),
    "commentReadCount" INTEGER NOT NULL DEFAULT 0,
    "commentTotal" INTEGER,
    "commenters" INTEGER,
    "commentCostUsd" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "postBody" TEXT,
    "mentions" JSONB,
    "replyStatus" TEXT NOT NULL DEFAULT 'none',
    "replyError" TEXT,
    "replyRun" TEXT,
    "replyStartedAt" TIMESTAMP(3),
    "reply" JSONB,
    "finalReply" TEXT,
    "imageStatus" TEXT NOT NULL DEFAULT 'none',
    "imageError" TEXT,
    "imageRun" TEXT,
    "imageStartedAt" TIMESTAMP(3),
    "imageId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sd_posts_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."sd_ranks" (
    "searchId" TEXT NOT NULL,
    "postId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "rank" INTEGER NOT NULL,

    CONSTRAINT "sd_ranks_pkey" PRIMARY KEY ("searchId", "postId")
);

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."sd_comments" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "postId" TEXT NOT NULL,
    "externalId" TEXT,
    "authorKey" TEXT,
    "text" TEXT NOT NULL,
    "likes" INTEGER,
    "isReply" BOOLEAN NOT NULL DEFAULT false,
    "postedAt" TIMESTAMP(3),
    "position" INTEGER NOT NULL,

    CONSTRAINT "sd_comments_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."sd_images" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "postId" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "data" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sd_images_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "sd_projects_organizationId_archived_idx" ON "plans_seo_pipeline"."sd_projects"("organizationId", "archived");
CREATE INDEX IF NOT EXISTS "sd_searches_organizationId_projectId_createdAt_idx" ON "plans_seo_pipeline"."sd_searches"("organizationId", "projectId", "createdAt");
CREATE UNIQUE INDEX IF NOT EXISTS "sd_posts_projectId_postKey_key" ON "plans_seo_pipeline"."sd_posts"("projectId", "postKey");
CREATE INDEX IF NOT EXISTS "sd_posts_organizationId_projectId_answerable_idx" ON "plans_seo_pipeline"."sd_posts"("organizationId", "projectId", "answerable");
CREATE INDEX IF NOT EXISTS "sd_ranks_projectId_idx" ON "plans_seo_pipeline"."sd_ranks"("projectId");
CREATE INDEX IF NOT EXISTS "sd_ranks_postId_idx" ON "plans_seo_pipeline"."sd_ranks"("postId");
CREATE INDEX IF NOT EXISTS "sd_comments_postId_position_idx" ON "plans_seo_pipeline"."sd_comments"("postId", "position");
CREATE INDEX IF NOT EXISTS "sd_comments_organizationId_projectId_idx" ON "plans_seo_pipeline"."sd_comments"("organizationId", "projectId");
CREATE INDEX IF NOT EXISTS "sd_images_postId_idx" ON "plans_seo_pipeline"."sd_images"("postId");

COMMIT;
