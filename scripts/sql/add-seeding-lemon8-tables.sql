-- Seeding > Lemon8 posts: 1 independent table (sd_drafts). CREATE only, safe to re-run, never alters existing tables.
-- Source of truth for the model: prisma/schema.prisma (SdDraft).
-- The owner runs this file by hand once in the Supabase SQL editor of the SEO PROJECT.
-- No foreign keys: every cross-table link is a plain TEXT id. Pictures reuse sd_images (postId = the draft id).

BEGIN;

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."sd_drafts" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "searchId" TEXT,
    "keyword" TEXT NOT NULL,
    "language" TEXT NOT NULL DEFAULT 'th',
    "title" TEXT NOT NULL,
    "titleOptions" JSONB NOT NULL DEFAULT '[]',
    "body" TEXT NOT NULL,
    "hashtags" JSONB NOT NULL DEFAULT '[]',
    "imagePlan" JSONB NOT NULL DEFAULT '[]',
    "imageIds" JSONB NOT NULL DEFAULT '[]',
    "imageStatus" TEXT NOT NULL DEFAULT 'none',
    "imageError" TEXT,
    "imageRun" TEXT,
    "imageStartedAt" TIMESTAMP(3),
    "selected" BOOLEAN NOT NULL DEFAULT false,
    "workStatus" TEXT NOT NULL DEFAULT 'todo',
    "assignee" TEXT,
    "note" TEXT,
    "costUsd" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sd_drafts_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "sd_drafts_organizationId_projectId_createdAt_idx"
    ON "plans_seo_pipeline"."sd_drafts"("organizationId", "projectId", "createdAt");

COMMIT;
