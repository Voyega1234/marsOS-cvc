-- Backlink Management: ปุ่ม "เชื่อม Asana" — แต่ละคนเชื่อมบัญชี Asana ของตัวเอง (OAuth)
--   งานที่สร้าง/แก้จาก MarsOS จะขึ้นชื่อคนที่ทำ แทนชื่อเจ้าของ token กลางของระบบ
--   BlmAsanaUserToken = token ของผู้ใช้ (เข้ารหัสแล้ว) หนึ่งคนหนึ่งแถว
-- CREATE only, รันซ้ำได้ปลอดภัย — ไม่แตะตารางเดิม
-- ต้องรัน 1 ครั้งใน Supabase SQL editor ของโปรเจกต์ "SEO PROJECT" (ref falakbebwdnrbkvnamrs)
-- ก่อนรัน: ปุ่มเชื่อมจะแจ้งว่ายังไม่เปิดใช้ และทุกงานยังใช้ token กลางเหมือนเดิม

BEGIN;

CREATE TABLE IF NOT EXISTS "plans_seo_pipeline"."BlmAsanaUserToken" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "asanaUserGid" TEXT NOT NULL DEFAULT '',
    "asanaName" TEXT NOT NULL DEFAULT '',
    "asanaEmail" TEXT NOT NULL DEFAULT '',
    "accessTokenEnc" TEXT NOT NULL DEFAULT '',
    "refreshTokenEnc" TEXT NOT NULL DEFAULT '',
    "expiresAt" TIMESTAMP(3),
    "needsReconnect" BOOLEAN NOT NULL DEFAULT false,
    "lastError" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BlmAsanaUserToken_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "BlmAsanaUserToken_userId_key" ON "plans_seo_pipeline"."BlmAsanaUserToken"("userId");
CREATE INDEX IF NOT EXISTS "BlmAsanaUserToken_organizationId_idx" ON "plans_seo_pipeline"."BlmAsanaUserToken"("organizationId");

COMMIT;
