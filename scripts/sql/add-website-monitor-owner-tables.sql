-- Website Monitor module: 2 new independent tables for the people who look after a site and get tagged in Slack alerts.
--   wm_people          : name + Slack member id of each person, per organization.
--   wm_monitor_owners  : which person owns which monitor.
-- Creates the two tables, then adds the team's starting list of people (name + Slack member id, given by the owner on 2026-11-30).
-- Safe to re-run: tables use IF NOT EXISTS, and a person who is already in the list is skipped (a person deleted in Settings comes back on a re-run).
-- Never alters an existing table. The starting list only reads which organizations already use Website Monitor (wm_monitors, wm_settings).
-- Source of truth for the models: prisma/schema.prisma (WmPerson, WmMonitorOwner).
-- The owner runs this file by hand in the Supabase SQL editor of the SEO PROJECT.
-- Until it is run, everything else in Website Monitor keeps working; only the owner list stays empty and alerts carry no mention.
-- No foreign keys: "monitorId" and "personId" are plain TEXT ids.

BEGIN;

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."wm_people" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slackMemberId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wm_people_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "wm_people_organizationId_slackMemberId_key" ON "plans_seo_pipeline"."wm_people"("organizationId", "slackMemberId");
CREATE INDEX IF NOT EXISTS "wm_people_organizationId_idx" ON "plans_seo_pipeline"."wm_people"("organizationId");

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."wm_monitor_owners" (
    "id" TEXT NOT NULL,
    "monitorId" TEXT NOT NULL,
    "personId" TEXT NOT NULL,

    CONSTRAINT "wm_monitor_owners_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "wm_monitor_owners_monitorId_personId_key" ON "plans_seo_pipeline"."wm_monitor_owners"("monitorId", "personId");
CREATE INDEX IF NOT EXISTS "wm_monitor_owners_personId_idx" ON "plans_seo_pipeline"."wm_monitor_owners"("personId");

-- Starting list of people, for every organization that already uses Website Monitor.
-- More people can be added, and any of these removed, on the Settings page of the module.
-- Names are in Thai because the alert addresses each person as "พี่" + name + "ครับ" (owner's order, 2026-11-30).
-- Given as Giggs, Boat, Bank, Fah, Masia, Mild, Nut, Pran, Tata; only "กิ๊ก" was spelled by the owner, the other Thai spellings are a best guess.
INSERT INTO "plans_seo_pipeline"."wm_people" ("id", "organizationId", "name", "slackMemberId")
SELECT 'wmp_' || md5(o."organizationId" || ':' || v."slackMemberId"), o."organizationId", v."name", v."slackMemberId"
FROM (
    SELECT "organizationId" FROM "plans_seo_pipeline"."wm_monitors"
    UNION
    SELECT "organizationId" FROM "plans_seo_pipeline"."wm_settings"
) AS o
CROSS JOIN (VALUES
    ('กิ๊ก', 'U06CAFEQ621'),
    ('โบ๊ท', 'U09AS5EAHFG'),
    ('แบงค์', 'U0CJFCCR004'),
    ('ฟ้า', 'U011RNGSFJ9'),
    ('มาเซีย', 'U06DUF6DMD1'),
    ('มายด์', 'U0169CT114K'),
    ('นัท', 'U0AHBJKB0R2'),
    ('ปราณ', 'U03MVBVSF2R'),
    ('ตาต้า', 'U0BRFLT0NLS')
) AS v("name", "slackMemberId")
ON CONFLICT DO NOTHING;

COMMIT;
