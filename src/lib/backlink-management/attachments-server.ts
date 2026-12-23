/**
 * ไฟล์แนบของคำขอ Backlink ฝั่งเซิร์ฟเวอร์ — ตาราง BlmAttachment (ข้อมูลกำกับ) + BlmAttachmentBlob (ตัวไฟล์)
 * กฎ:
 * - ทุกคำสั่งกรองด้วย organizationId เสมอ
 * - ตัวไฟล์ (bytea) อ่านได้จาก readAttachment ที่เดียว การอ่านรายการไม่แตะตาราง blob
 * - ตารางยังไม่ถูกสร้างบน production ได้ (scripts/sql/add-blm-attachment-table.sql) — ทุกฟังก์ชันต้องทนกรณีนั้น
 * - คอลัมน์ category (scripts/sql/add-blm-attachment-category.sql) อาจยังไม่มี — withCategory ทำงานต่อโดยไม่ใช้คอลัมน์นั้น
 * - เขียนลง Asana ด้วยบัญชีของคนที่ทำถ้าเชื่อมไว้ (asana-actor) — อ่าน/ลบด้วย token กลาง
 */
import { prisma } from "@/lib/prisma";
import { AsanaError, deleteTaskAttachment, getTaskNotes, updateTask, uploadTaskAttachment } from "./asana";
import { asActor, resolveAuth, type AsanaAuth } from "./asana-actor";
import { hasOurSections, hasRichMarkup, mergeHtmlNotes, mergePlainNotes, type NotesItem } from "./asana-notes";
import {
  LINK_MIME, MAX_FILES_PER_REQUEST, ORG_QUOTA_BYTES, asanaFileState, effectiveCategory, formatBytes, isImageMime, isLinkMime,
  type AttachmentCategory, type AttachmentRow,
} from "./attachments";
import { isApprover } from "./types";

export const MISSING_STORAGE_MESSAGE =
  "ยังไม่เปิดใช้ไฟล์แนบ — ต้องรัน scripts/sql/add-blm-attachment-table.sql ใน Supabase โปรเจกต์ SEO PROJECT ก่อน";

/** ตาราง (P2021) หรือคอลัมน์ (P2022) ของไฟล์แนบยังไม่มีในฐานข้อมูล */
export function isMissingStorage(e: unknown): boolean {
  const code = typeof e === "object" && e !== null ? (e as { code?: unknown }).code : undefined;
  return code === "P2021" || code === "P2022";
}

export class AttachmentError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = "AttachmentError";
  }
}

export interface Viewer { userId: string; role: string }

/** คอลัมน์ category ยังไม่ถูกสร้าง (P2022) — จำไว้ 5 นาทีแล้วลองใหม่ (เจ้าของรัน SQL แล้วใช้ได้เองโดยไม่ต้อง deploy) */
let categoryMissingUntil = 0;
const CATEGORY_RECHECK_MS = 5 * 60_000;

function isMissingColumn(e: unknown): boolean {
  return typeof e === "object" && e !== null && (e as { code?: unknown }).code === "P2022";
}

/** ทำงานโดยใช้คอลัมน์ category ถ้ามี ไม่งั้นทำซ้ำโดยไม่ใช้ (transaction ใหม่ทั้งก้อน) */
async function withCategory<T>(run: (withCat: boolean) => Promise<T>): Promise<T> {
  if (Date.now() >= categoryMissingUntil) {
    try {
      return await run(true);
    } catch (e) {
      if (!isMissingColumn(e)) throw e;
      categoryMissingUntil = Date.now() + CATEGORY_RECHECK_MS;
    }
  }
  return run(false);
}

const META_SELECT = {
  id: true, fileName: true, mimeType: true, sizeBytes: true, uploadedById: true,
  asanaAttachmentGid: true, asanaPushedTaskGid: true, asanaSyncError: true, createdAt: true,
} as const;
const META_SELECT_CAT = { ...META_SELECT, category: true } as const;

/** select ของข้อมูลกำกับ — ชนิดผลลัพธ์ใช้แบบมี category เสมอ (ค่าอาจไม่มีจริงเมื่อคอลัมน์ยังไม่ถูกสร้าง) */
function metaSelect(withCat: boolean): typeof META_SELECT_CAT {
  return (withCat ? META_SELECT_CAT : META_SELECT) as typeof META_SELECT_CAT;
}

interface MetaRow {
  id: string; fileName: string; mimeType: string; sizeBytes: number; uploadedById: string;
  asanaAttachmentGid: string; asanaPushedTaskGid: string; asanaSyncError: string; createdAt: Date;
  category?: string | null;
}

function toRow(
  m: MetaRow, taskGid: string | null, names: Map<string, string>, viewer: Viewer, linkUrl?: string,
): AttachmentRow {
  const state = asanaFileState(m, taskGid);
  return {
    id: m.id,
    fileName: m.fileName,
    mimeType: m.mimeType,
    sizeBytes: m.sizeBytes,
    isImage: isImageMime(m.mimeType),
    uploadedById: m.uploadedById,
    uploadedByName: names.get(m.uploadedById) ?? "",
    createdAt: m.createdAt.toISOString(),
    asana: state,
    asanaError: state === "error" ? m.asanaSyncError : "",
    canDelete: m.uploadedById === viewer.userId || isApprover(viewer.role),
    category: effectiveCategory(m.category, m.mimeType),
    ...(isLinkMime(m.mimeType) ? { linkUrl: linkUrl ?? "" } : {}),
  };
}

/** URL ของแถวลิงก์ (อ่านตาราง blob เฉพาะแถวลิงก์) */
async function linkUrls(orgId: string, ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const blobs = await prisma.blmAttachmentBlob.findMany({
    where: { organizationId: orgId, id: { in: ids } },
    select: { id: true, data: true },
  });
  return new Map(blobs.map((b) => [b.id, Buffer.from(b.data).toString("utf8")]));
}

async function userNames(orgId: string, ids: string[]): Promise<Map<string, string>> {
  const uniq = Array.from(new Set(ids.filter(Boolean)));
  if (uniq.length === 0) return new Map();
  const users = await prisma.user.findMany({
    where: { organizationId: orgId, id: { in: uniq } },
    select: { id: true, name: true, email: true },
  });
  return new Map(users.map((u) => [u.id, u.name ?? u.email ?? ""]));
}

/** คำขอของ org นี้ (null = ไม่มี) */
export async function findRequestRef(orgId: string, requestId: string) {
  return prisma.blmRequest.findFirst({
    where: { id: requestId, organizationId: orgId },
    select: { id: true, asanaTaskGid: true },
  });
}

export async function listAttachments(
  orgId: string, requestId: string, taskGid: string | null, viewer: Viewer,
): Promise<{ available: boolean; rows: AttachmentRow[] }> {
  try {
    const metas: MetaRow[] = await withCategory((withCat) => prisma.blmAttachment.findMany({
      where: { organizationId: orgId, requestId },
      orderBy: { createdAt: "asc" },
      select: metaSelect(withCat),
    }));
    const names = await userNames(orgId, metas.map((m) => m.uploadedById));
    const urls = await linkUrls(orgId, metas.filter((m) => isLinkMime(m.mimeType)).map((m) => m.id));
    return { available: true, rows: metas.map((m) => toRow(m, taskGid, names, viewer, urls.get(m.id))) };
  } catch (e) {
    if (isMissingStorage(e)) return { available: false, rows: [] };
    throw e;
  }
}

/** แถวเดียว หลังอัปโหลดหรือส่ง Asana */
export async function getAttachmentRow(
  orgId: string, requestId: string, id: string, taskGid: string | null, viewer: Viewer,
): Promise<AttachmentRow | null> {
  const m: MetaRow | null = await withCategory((withCat) =>
    prisma.blmAttachment.findFirst({ where: { id, organizationId: orgId, requestId }, select: metaSelect(withCat) }));
  if (!m) return null;
  const urls = isLinkMime(m.mimeType) ? await linkUrls(orgId, [m.id]) : new Map<string, string>();
  return toRow(m, taskGid, await userNames(orgId, [m.uploadedById]), viewer, urls.get(m.id));
}

/** บันทึกลิงก์ (ผ่าน normalizeAttachmentLink แล้วเท่านั้น) — ขนาด 0 ไม่กินโควตาไบต์ แต่นับรวมในเพดานจำนวนต่อคำขอ */
export async function createLinkAttachment(input: {
  orgId: string; requestId: string; userId: string; fileName: string; url: string; category: AttachmentCategory | "";
}): Promise<{ id: string }> {
  const { orgId, requestId } = input;
  try {
    return await withCategory((withCat) => prisma.$transaction(async (tx) => {
      const lockKey = `blm-attachment:${orgId}`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;
      const req = await tx.blmRequest.findFirst({ where: { id: requestId, organizationId: orgId }, select: { id: true } });
      if (!req) throw new AttachmentError(404, "ไม่พบคำขอ");
      const count = await tx.blmAttachment.count({ where: { organizationId: orgId, requestId } });
      if (count >= MAX_FILES_PER_REQUEST) {
        throw new AttachmentError(409, `แนบได้ไม่เกิน ${MAX_FILES_PER_REQUEST} รายการต่อคำขอ — ลบรายการเดิมก่อน`);
      }
      const meta = await tx.blmAttachment.create({
        data: {
          organizationId: orgId, requestId, fileName: input.fileName, mimeType: LINK_MIME,
          sizeBytes: 0, uploadedById: input.userId, ...(withCat ? { category: input.category } : {}),
        },
        select: { id: true },
      });
      await tx.blmAttachmentBlob.create({
        data: { id: meta.id, organizationId: orgId, data: Buffer.from(input.url, "utf8") },
        select: { id: true },
      });
      return { id: meta.id };
    }, { timeout: 20_000, maxWait: 5_000 }));
  } catch (e) {
    if (isMissingStorage(e)) throw new AttachmentError(503, MISSING_STORAGE_MESSAGE);
    throw e;
  }
}

/**
 * บันทึกไฟล์ (ผ่าน validateUpload แล้วเท่านั้น) — ตรวจจำนวนต่อคำขอและโควตารวมของ org ใน transaction เดียว
 * ล็อกระดับ org กันอัปโหลดพร้อมกันทะลุเพดาน
 */
export async function createAttachment(input: {
  orgId: string; requestId: string; userId: string; fileName: string; mimeType: string; bytes: Uint8Array;
  category: AttachmentCategory | "";
}): Promise<{ id: string }> {
  const { orgId, requestId } = input;
  const size = input.bytes.length;
  try {
    return await withCategory((withCat) => prisma.$transaction(async (tx) => {
      const lockKey = `blm-attachment:${orgId}`;
      // $executeRaw: ฟังก์ชันคืน void ซึ่ง $queryRaw แปลงค่าไม่ได้
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;
      const req = await tx.blmRequest.findFirst({ where: { id: requestId, organizationId: orgId }, select: { id: true } });
      if (!req) throw new AttachmentError(404, "ไม่พบคำขอ");
      const count = await tx.blmAttachment.count({ where: { organizationId: orgId, requestId } });
      if (count >= MAX_FILES_PER_REQUEST) {
        throw new AttachmentError(409, `แนบได้ไม่เกิน ${MAX_FILES_PER_REQUEST} ไฟล์ต่อคำขอ — ลบไฟล์เดิมก่อน`);
      }
      const used = await tx.blmAttachment.aggregate({ where: { organizationId: orgId }, _sum: { sizeBytes: true } });
      if ((used._sum.sizeBytes ?? 0) + size > ORG_QUOTA_BYTES) {
        throw new AttachmentError(409, `พื้นที่ไฟล์แนบเต็ม (${formatBytes(ORG_QUOTA_BYTES)}) — ลบไฟล์เก่าก่อน`);
      }
      const meta = await tx.blmAttachment.create({
        data: {
          organizationId: orgId, requestId, fileName: input.fileName, mimeType: input.mimeType,
          sizeBytes: size, uploadedById: input.userId, ...(withCat ? { category: input.category } : {}),
        },
        select: { id: true },
      });
      await tx.blmAttachmentBlob.create({
        data: { id: meta.id, organizationId: orgId, data: Buffer.from(input.bytes) },
        select: { id: true },
      });
      return { id: meta.id };
    }, { timeout: 20_000, maxWait: 5_000 }));
  } catch (e) {
    if (isMissingStorage(e)) throw new AttachmentError(503, MISSING_STORAGE_MESSAGE);
    throw e;
  }
}

/** ตัวไฟล์สำหรับดาวน์โหลด — จุดเดียวที่อ่านตาราง blob */
export async function readAttachment(orgId: string, requestId: string, id: string): Promise<{
  fileName: string; mimeType: string; data: Buffer;
} | null> {
  try {
    const meta = await prisma.blmAttachment.findFirst({
      where: { id, organizationId: orgId, requestId },
      select: { id: true, fileName: true, mimeType: true },
    });
    if (!meta) return null;
    const blob = await prisma.blmAttachmentBlob.findFirst({ where: { id: meta.id, organizationId: orgId }, select: { data: true } });
    if (!blob) return null;
    return { fileName: meta.fileName, mimeType: meta.mimeType, data: Buffer.from(blob.data) };
  } catch (e) {
    if (isMissingStorage(e)) return null;
    throw e;
  }
}

/** แถวไฟล์แนบสำหรับเขียน description — ตาราง/คอลัมน์ยังไม่มี = ไม่มีไฟล์แนบ (หมายเหตุยังเขียนได้) */
async function descriptionRows(orgId: string, requestId: string): Promise<Array<{
  id: string; fileName: string; mimeType: string; asanaAttachmentGid: string; asanaPushedTaskGid: string; category?: string | null;
}>> {
  try {
    return await withCategory((withCat) => prisma.blmAttachment.findMany({
      where: { organizationId: orgId, requestId },
      orderBy: { createdAt: "asc" },
      select: {
        id: true, fileName: true, mimeType: true, asanaAttachmentGid: true, asanaPushedTaskGid: true,
        ...(withCat ? { category: true } : {}),
      } as { id: true; fileName: true; mimeType: true; asanaAttachmentGid: true; asanaPushedTaskGid: true; category: true },
    }));
  } catch (e) {
    if (isMissingStorage(e)) return [];
    throw e;
  }
}

/**
 * เขียนหมายเหตุของคำขอ + รายการลิงก์/ไฟล์แนบ (แยกหัวข้อ ไฟล์บทความ / ไฟล์รูป) ลงใน description ของงาน Asana
 * (ช่องเดียวที่ทุกคนเห็น — ไม่ใช่ feed ที่ดูเหมือนคอมเมนต์)
 * เขียนเฉพาะช่วงของเรา ข้อความที่คนพิมพ์ไว้คงเดิม — throw ถ้าไม่สำเร็จ ผู้เรียกต้องจัดการเอง
 */
export async function syncTaskDescription(orgId: string, requestId: string, taskGid: string, auth: AsanaAuth): Promise<void> {
  const req = await prisma.blmRequest.findFirst({ where: { id: requestId, organizationId: orgId }, select: { notes: true } });
  const requestNotes = req?.notes ?? "";
  const rows = await descriptionRows(orgId, requestId);
  const urls = await linkUrls(orgId, rows.filter((r) => isLinkMime(r.mimeType)).map((r) => r.id));
  const items: NotesItem[] = [];
  for (const r of rows) {
    const group = effectiveCategory(r.category, r.mimeType);
    if (isLinkMime(r.mimeType)) {
      const url = urls.get(r.id);
      if (url) items.push({ kind: "link", name: r.fileName, url, group });
    } else if (r.asanaPushedTaskGid === taskGid && r.asanaAttachmentGid) {
      items.push({ kind: isImageMime(r.mimeType) ? "image" : "file", name: r.fileName, asanaGid: r.asanaAttachmentGid, group });
    }
  }
  const cur = await getTaskNotes(auth.read, taskGid);
  if (!cur) throw new Error("ไม่พบงานใน Asana");
  // ไม่มีอะไรจะเขียนและไม่เคยมีช่วงของเรา = ไม่แตะ (กันเขียน description ของงานที่ไม่เกี่ยวกัน)
  if (items.length === 0 && !requestNotes.trim() && !hasOurSections(cur.htmlNotes) && !hasOurSections(cur.notes)) return;
  const merged = mergeHtmlNotes(cur.htmlNotes, items, { requestNotes });
  if (merged === cur.htmlNotes) return;
  const write = (fields: Record<string, unknown>) => asActor(auth, (token) => updateTask(token, taskGid, fields));
  try {
    await write({ html_notes: merged });
    return;
  } catch (e) {
    if (!(e instanceof AsanaError) || e.status !== 400) throw e;
  }
  // Asana ปฏิเสธ <img> (400) — ลองใหม่โดยไม่ฝังรูป
  try {
    await write({ html_notes: mergeHtmlNotes(cur.htmlNotes, items, { images: false, requestNotes }) });
    return;
  } catch (e) {
    if (!(e instanceof AsanaError) || e.status !== 400) throw e;
    // description ที่คนจัดรูปแบบไว้ห้ามถูกแปลงเป็นข้อความล้วน
    if (hasRichMarkup(cur.htmlNotes)) throw e;
  }
  await write({ notes: mergePlainNotes(cur.notes, items, requestNotes) });
}

/**
 * เขียน description ของงาน Asana ใหม่ (เช่น หลังแก้หมายเหตุ) — ไม่ throw
 * ok: false + message = มีงานใน Asana แต่เขียนไม่สำเร็จ (ผู้เรียกแสดงคำเตือน)
 */
export async function pushDescription(
  orgId: string, requestId: string, actorId: string | null,
): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    const ref = await findRequestRef(orgId, requestId);
    if (!ref?.asanaTaskGid) return { ok: true };
    const auth = await resolveAuth(orgId, actorId);
    if (!auth) return { ok: true }; // ไม่ได้เชื่อม Asana — ไม่มีอะไรต้องทำ
    await syncTaskDescription(orgId, requestId, ref.asanaTaskGid, auth);
    return { ok: true };
  } catch (e) {
    return { ok: false, message: shortErr(e) };
  }
}

/** ลบไฟล์เดียว (ผู้แนบหรือผู้อนุมัติ) — ลบใน Asana ด้วยถ้าเคยส่ง โดยใช้รหัสจากแถวของเราเองเท่านั้น */
export async function deleteAttachment(
  orgId: string, requestId: string, id: string, viewer: Viewer,
): Promise<{ fileName: string; asanaWarning?: string }> {
  let meta: { id: string; fileName: string; uploadedById: string; asanaAttachmentGid: string } | null;
  try {
    meta = await prisma.blmAttachment.findFirst({
      where: { id, organizationId: orgId, requestId },
      select: { id: true, fileName: true, uploadedById: true, asanaAttachmentGid: true },
    });
  } catch (e) {
    if (isMissingStorage(e)) throw new AttachmentError(503, MISSING_STORAGE_MESSAGE);
    throw e;
  }
  if (!meta) throw new AttachmentError(404, "ไม่พบไฟล์แนบ");
  if (meta.uploadedById !== viewer.userId && !isApprover(viewer.role)) {
    throw new AttachmentError(403, "ลบได้เฉพาะผู้แนบไฟล์หรือผู้อนุมัติ");
  }
  const auth = await resolveAuth(orgId, viewer.userId).catch(() => null);
  await prisma.$transaction([
    prisma.blmAttachmentBlob.deleteMany({ where: { id: meta.id, organizationId: orgId } }),
    prisma.blmAttachment.deleteMany({ where: { id: meta.id, organizationId: orgId } }),
  ]);
  // ลบใน Asana ไม่ได้ ไม่ถือว่าล้มเหลว (ไฟล์ในระบบเราถูกลบแล้ว) — แต่ต้องบอกผู้ใช้ว่าไฟล์ยังค้างอยู่ในงาน Asana
  let asanaWarning: string | undefined;
  if (meta.asanaAttachmentGid) {
    const stillInAsana = `ลบไฟล์ ${meta.fileName} ออกจาก MarsOS แล้ว แต่ลบในงาน Asana ไม่สำเร็จ — ต้องลบในงาน Asana เอง`;
    try {
      if (auth) await deleteTaskAttachment(auth.read, meta.asanaAttachmentGid);
      else asanaWarning = stillInAsana;
    } catch {
      asanaWarning = stillInAsana; // deleteTaskAttachment ถือว่า 404 (ไม่อยู่ใน Asana แล้ว) คือสำเร็จ
    }
  }
  // ปรับ description ของงานให้ตรงกับรายการที่เหลือ — best effort ไม่ throw
  try {
    const ref = await findRequestRef(orgId, requestId);
    if (ref?.asanaTaskGid && auth) await syncTaskDescription(orgId, requestId, ref.asanaTaskGid, auth);
  } catch {
    const msg = `ลบ ${meta.fileName} ออกจาก MarsOS แล้ว แต่ปรับ description ของงาน Asana ไม่สำเร็จ — ลบบรรทัดนั้นในงาน Asana เอง`;
    asanaWarning = asanaWarning ? `${asanaWarning} ${msg}` : msg;
  }
  return { fileName: meta.fileName, ...(asanaWarning ? { asanaWarning } : {}) };
}

/** ลบไฟล์แนบทั้งหมดของคำขอ (เรียกหลังลบคำขอ) — ไม่ throw */
export async function deleteRequestAttachments(orgId: string, requestId: string): Promise<void> {
  try {
    const metas = await prisma.blmAttachment.findMany({ where: { organizationId: orgId, requestId }, select: { id: true } });
    if (metas.length === 0) return;
    const ids = metas.map((m) => m.id);
    await prisma.$transaction([
      prisma.blmAttachmentBlob.deleteMany({ where: { organizationId: orgId, id: { in: ids } } }),
      prisma.blmAttachment.deleteMany({ where: { organizationId: orgId, id: { in: ids } } }),
    ]);
  } catch {
    /* ตารางยังไม่มี หรือฐานข้อมูลมีปัญหา — การลบคำขอสำเร็จไปแล้ว ไม่ย้อน */
  }
}

const CLAIM_STALE_MS = 3 * 60_000;
const MIN_BUDGET_MS = 5_000;

function shortErr(e: unknown): string {
  if (e instanceof AsanaError && e.status === 403) {
    return "Asana ไม่อนุญาตให้แนบไฟล์ — ตรวจว่า token มีสิทธิ์ attachments:write และเข้าถึงงานนี้ได้";
  }
  const m = e instanceof Error ? e.message : String(e);
  return m.slice(0, 200);
}

/** เหตุที่ไม่ได้ลองส่งเลย: คำขอยังไม่มีงาน Asana หรือยังไม่ได้ตั้ง Asana token */
export type PushSkipReason = "no_task" | "no_token";
export interface PushResult { pushed: number; failed: number; reason?: PushSkipReason; descriptionError?: string }

/**
 * ส่งไฟล์ที่ยังไม่อยู่ในงาน Asana ปัจจุบันของคำขอ — ไม่ throw
 * จองแถวก่อนส่ง (asanaPushStartedAt) กันสองคำสั่งส่งไฟล์เดียวกันซ้ำ การจองหมดอายุเองใน 3 นาที
 */
export async function pushPendingAttachments(
  orgId: string, requestId: string, budgetMs: number, firstId?: string,
  opts?: { forceDescription?: boolean; actorId?: string | null },
): Promise<PushResult> {
  const out: PushResult = { pushed: 0, failed: 0 };
  const deadline = Date.now() + budgetMs;
  try {
    const req = await findRequestRef(orgId, requestId);
    const taskGid = req?.asanaTaskGid;
    if (!taskGid) { out.reason = "no_task"; return out; }
    const auth = await resolveAuth(orgId, opts?.actorId);
    if (!auth) { out.reason = "no_token"; return out; }
    const pending = await prisma.blmAttachment.findMany({
      where: { organizationId: orgId, requestId, NOT: { asanaPushedTaskGid: taskGid } },
      orderBy: { createdAt: "asc" },
      select: { id: true, fileName: true, mimeType: true },
    });
    if (firstId) pending.sort((a, b) => Number(b.id === firstId) - Number(a.id === firstId));

    const claimedLinks: string[] = [];
    let filesPushedThisRound = 0;
    for (const file of pending) {
      const remaining = deadline - Date.now();
      if (remaining < MIN_BUDGET_MS) break;
      const now = new Date();
      const claim = await prisma.blmAttachment.updateMany({
        where: {
          id: file.id, organizationId: orgId,
          NOT: { asanaPushedTaskGid: taskGid },
          OR: [{ asanaPushStartedAt: null }, { asanaPushStartedAt: { lt: new Date(now.getTime() - CLAIM_STALE_MS) } }],
        },
        data: { asanaPushStartedAt: now },
      });
      if (claim.count !== 1) continue; // อีกคำสั่งกำลังส่งอยู่ หรือส่งไปแล้ว
      // ลิงก์ไม่ถูกอัปโหลดเป็น attachment (ใน feed หน้าตาเหมือนคอมเมนต์) — เขียนลง description ทีเดียวหลังจบลูป
      if (isLinkMime(file.mimeType)) { claimedLinks.push(file.id); continue; }

      // ไฟล์ที่ขึ้น Asana แล้วแต่ยังจดลงฐานข้อมูลไม่สำเร็จ — ถ้าจดไม่ได้ต้องลบออกจาก Asana กันไฟล์ซ้ำตอนส่งรอบถัดไป
      let unrecordedGid = "";
      try {
        const blob = await prisma.blmAttachmentBlob.findFirst({ where: { id: file.id, organizationId: orgId }, select: { data: true } });
        if (!blob) throw new Error("ไม่พบตัวไฟล์ในฐานข้อมูล");
        const timeoutMs = Math.min(20_000, deadline - Date.now());
        const sent = await asActor(auth, (token) => uploadTaskAttachment(token, {
          taskGid, fileName: file.fileName, mimeType: file.mimeType, data: blob.data,
          timeoutMs: Math.min(timeoutMs, deadline - Date.now()),
        }));
        unrecordedGid = sent.gid;
        const record = () => prisma.blmAttachment.updateMany({
          where: { id: file.id, organizationId: orgId },
          data: { asanaAttachmentGid: sent.gid, asanaPushedTaskGid: taskGid, asanaPushStartedAt: null, asanaSyncError: "" },
        });
        let saved: { count: number };
        try {
          saved = await record();
        } catch {
          await new Promise((r) => setTimeout(r, 500));
          saved = await record(); // ลองจดอีกครั้งเดียว
        }
        if (saved.count === 0) {
          // ไฟล์ถูกลบระหว่างส่ง — เก็บกวาดฝั่ง Asana
          await deleteTaskAttachment(auth.read, sent.gid).catch(() => {});
          unrecordedGid = "";
          continue;
        }
        unrecordedGid = "";
        out.pushed++;
        filesPushedThisRound++;
      } catch (e) {
        out.failed++;
        if (unrecordedGid) await deleteTaskAttachment(auth.read, unrecordedGid).catch(() => {});
        await prisma.blmAttachment.updateMany({
          where: { id: file.id, organizationId: orgId },
          data: { asanaPushStartedAt: null, asanaSyncError: shortErr(e) },
        }).catch(() => {});
      }
    }

    // เขียนลิงก์ (และรูป/ไฟล์ที่เพิ่งส่ง) ลง description ของงาน — ไฟล์ที่จดแล้วอยู่ใน Asana จริง ไม่ย้อนแม้ขั้นนี้ล้ม
    // forceDescription (ผู้ใช้กดปุ่มเอง) = เขียน description ซ้ำแม้รอบนี้ไม่ได้ส่งอะไร — ใช้ลองใหม่เมื่อรอบก่อนส่งไฟล์สำเร็จแต่เขียน description ล้ม
    const forced = opts?.forceDescription === true;
    if (claimedLinks.length > 0 || filesPushedThisRound > 0 || forced) {
      if (deadline - Date.now() < MIN_BUDGET_MS) {
        if (forced) out.descriptionError = "เวลาไม่พอ ลองใหม่อีกครั้ง";
        // เวลาไม่พอ — คืนการจอง ไม่นับเป็นสำเร็จหรือล้มเหลว (รอบถัดไปส่งใหม่)
        if (claimedLinks.length > 0) {
          await prisma.blmAttachment.updateMany({
            where: { id: { in: claimedLinks }, organizationId: orgId },
            data: { asanaPushStartedAt: null },
          }).catch(() => {});
        }
      } else {
        try {
          await syncTaskDescription(orgId, requestId, taskGid, auth);
          if (claimedLinks.length > 0) {
            await prisma.blmAttachment.updateMany({
              where: { id: { in: claimedLinks }, organizationId: orgId },
              data: { asanaAttachmentGid: "", asanaPushedTaskGid: taskGid, asanaPushStartedAt: null, asanaSyncError: "" },
            });
            out.pushed += claimedLinks.length;
          }
        } catch (e) {
          const msg = shortErr(e);
          out.descriptionError = msg;
          if (claimedLinks.length > 0) {
            out.failed += claimedLinks.length;
            await prisma.blmAttachment.updateMany({
              where: { id: { in: claimedLinks }, organizationId: orgId },
              data: { asanaPushStartedAt: null, asanaSyncError: msg },
            }).catch(() => {});
          }
        }
      }
    }
  } catch {
    /* ไม่ throw — ไฟล์ยังอยู่ในระบบเรา ส่งใหม่ได้จากปุ่มในหน้าคำขอ */
  }
  return out;
}
