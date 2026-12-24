// Daily cap on the slips and PDFs one LINE user can have read by AI, per project.
//
// The counter is one lt_project_connection row per project (type AI_READ_COUNTER, kept
// NOT_CONNECTED so the setup checklist ignores it) holding {day, counts: {lineUserId: n}}.
// It starts again on a new Bangkok day. One INSERT ... ON CONFLICT statement does the
// increment, so webhooks running at the same time cannot lose a count.
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";

export const MAX_AI_READS_PER_DAY = 20;
export const AI_READ_COUNTER_TYPE = "AI_READ_COUNTER";

const LIMIT_NOTE = `⚠️ ลูกค้าส่งรูป/PDF ครบขีดจำกัดการอ่านอัตโนมัติของวันนี้แล้ว (${MAX_AI_READS_PER_DAY} ครั้ง) — ไฟล์ที่ส่งหลังจากนี้ระบบไม่ได้อ่าน ทีมงานต้องเปิดตรวจสอบไฟล์เอง`;

/** Calendar day in Bangkok, as YYYY-MM-DD. */
export function bangkokDay(now: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok" }).format(now);
}

/** True when today's reads are used up. Fails open (false) when the database cannot answer. */
export async function isAiReadLimitReached(projectId: string, lineUserId: string, now = new Date()): Promise<boolean> {
  try {
    const rows = await prisma.$queryRawUnsafe<{ n: number | null }[]>(
      `SELECT ("configJson"::jsonb->'counts'->>$3::text)::int AS n FROM "line_tracking"."lt_project_connection"
        WHERE "projectId" = $1 AND type = $4 AND "configJson"::jsonb->>'day' = $2`,
      projectId,
      bangkokDay(now),
      lineUserId,
      AI_READ_COUNTER_TYPE
    );
    return (rows[0]?.n ?? 0) >= MAX_AI_READS_PER_DAY;
  } catch (err) {
    console.error("[ai-read-limit] could not read the counter", err, { projectId });
    return false;
  }
}

/** Adds one to today's count and returns it, or null when the database cannot answer. */
async function countAiRead(projectId: string, lineUserId: string, now: Date): Promise<number | null> {
  try {
    const rows = await prisma.$queryRawUnsafe<{ n: number }[]>(
      `INSERT INTO "line_tracking"."lt_project_connection" AS c
         (id, "projectId", type, status, "configJson", "createdAt", "updatedAt")
       VALUES ($1, $2, $5, 'NOT_CONNECTED',
         jsonb_build_object('day', $3::text, 'counts', jsonb_build_object($4::text, 1))::text, now(), now())
       ON CONFLICT ("projectId", type) DO UPDATE SET
         "configJson" = (CASE WHEN c."configJson"::jsonb->>'day' = $3::text
           THEN jsonb_set(c."configJson"::jsonb, ARRAY['counts', $4::text],
             to_jsonb(COALESCE((c."configJson"::jsonb->'counts'->>$4::text)::int, 0) + 1))
           ELSE EXCLUDED."configJson"::jsonb END)::text,
         "updatedAt" = now()
       RETURNING ("configJson"::jsonb->'counts'->>$4::text)::int AS n`,
      randomUUID(),
      projectId,
      bangkokDay(now),
      lineUserId,
      AI_READ_COUNTER_TYPE
    );
    return rows[0]?.n ?? null;
  } catch (err) {
    console.error("[ai-read-limit] could not count the read", err, { projectId });
    return null;
  }
}

/**
 * Counts one read and says whether it may go ahead. The first one over the cap (once per
 * LINE user per day) writes a history note on the lead, so staff know to open the file.
 * Fails open when the counter cannot be written.
 */
export async function takeAiRead(
  projectId: string,
  lineUserId: string,
  leadId: string,
  now = new Date()
): Promise<boolean> {
  const n = await countAiRead(projectId, lineUserId, now);
  if (n === null || n <= MAX_AI_READS_PER_DAY) return true;
  if (n === MAX_AI_READS_PER_DAY + 1) {
    const lead = await prisma.lead.findUnique({ where: { id: leadId }, select: { status: true } });
    if (lead) {
      await prisma.leadStatusHistory.create({
        data: { leadId, newStatus: lead.status, changedBy: "OCR (Gemini)", note: LIMIT_NOTE },
      });
    }
  }
  return false;
}
