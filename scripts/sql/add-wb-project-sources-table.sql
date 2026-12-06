-- Website Builder — project sources.
-- Creates wb_project_sources: what the owner hands the AI before it builds a site (Word documents,
-- a Figma export, page screenshots, a free note, and contact/media links). Nothing existing is changed.
-- Safe to run more than once. Run this BEFORE deploying the code that reads it.

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."wb_project_sources" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "text" TEXT NOT NULL DEFAULT '',
    "meta" TEXT NOT NULL DEFAULT '{}',
    "images" TEXT NOT NULL DEFAULT '[]',
    "sizeBytes" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "wb_project_sources_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "wb_project_sources_organizationId_projectId_idx" ON "plans_seo_pipeline"."wb_project_sources"("organizationId", "projectId");

-- one channels row and one note row per project
CREATE UNIQUE INDEX IF NOT EXISTS "wb_project_sources_projectId_single_kind_key" ON "plans_seo_pipeline"."wb_project_sources"("projectId", "kind") WHERE "kind" IN ('channels', 'note');
