-- Website Builder — Design Library: order columns.
-- Adds three nullable columns to wb_design_library so the gallery can be ordered the same way as the
-- catalogue an item was imported from (Trending / Popular / Newest). Nothing is deleted or rewritten;
-- existing rows keep NULL until an order list is imported from the Design Library page.
-- Safe to run more than once. Run this BEFORE deploying the code that reads these columns.

ALTER TABLE "plans_seo_pipeline"."wb_design_library" ADD COLUMN IF NOT EXISTS "sourceCreatedAt" TIMESTAMP(3);
ALTER TABLE "plans_seo_pipeline"."wb_design_library" ADD COLUMN IF NOT EXISTS "sourceTrendingRank" INTEGER;
ALTER TABLE "plans_seo_pipeline"."wb_design_library" ADD COLUMN IF NOT EXISTS "sourcePopularRank" INTEGER;
