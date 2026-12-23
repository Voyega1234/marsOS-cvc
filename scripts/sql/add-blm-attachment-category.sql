-- Backlink Management: แยกไฟล์แนบเป็น 2 ช่อง (ไฟล์บทความ / ไฟล์รูป)
--   BlmAttachment.category = 'article' | 'image' | '' (แถวเดิม — หน้าจอเดาจากชนิดไฟล์: รูป = ไฟล์รูป, ที่เหลือ = ไฟล์บทความ)
-- เพิ่มคอลัมน์อย่างเดียว รันซ้ำได้ปลอดภัย — ไม่แก้/ลบข้อมูลเดิม
-- ต้องรัน 1 ครั้งใน Supabase SQL editor ของโปรเจกต์ "SEO PROJECT" (ref falakbebwdnrbkvnamrs)
-- ก่อนรัน: ระบบยังทำงานได้ แต่ช่องที่เลือกจะไม่ถูกบันทึก (ทุกไฟล์ถูกเดาช่องจากชนิดไฟล์)

BEGIN;

ALTER TABLE "plans_seo_pipeline"."BlmAttachment" ADD COLUMN IF NOT EXISTS "category" TEXT NOT NULL DEFAULT '';

COMMIT;
