/**
 * เลือก token Asana ตามคนที่ทำ (เซิร์ฟเวอร์เท่านั้น)
 * - เขียน (สร้างงาน, แก้งาน, คอมเมนต์, แนบไฟล์, แก้ description): token ของผู้ใช้ที่กด "เชื่อม Asana" ก่อน → Asana ขึ้นชื่อคนนั้น
 *   ผู้ใช้ไม่มีสิทธิ์ในงาน/โปรเจกต์ (401/403/404) = ทำซ้ำด้วย token กลาง ไม่ถอยเมื่อ Asana ล่มหรือเน็ตหลุด (กันทำซ้ำสองรอบ)
 * - อ่าน (getTask, getTaskNotes) และลบไฟล์แนบ: token กลางเสมอ — token ผู้ใช้ที่มองไม่เห็นงานจะตอบ 404 แล้วระบบเข้าใจผิดว่างานถูกลบ
 */
import { prisma } from "@/lib/prisma";
import { AsanaError, resolveToken } from "./asana";
import { getUserAsanaToken } from "./asana-oauth";

export interface AsanaAuth {
  /** token สำหรับอ่าน/ลบ — token กลาง (ถ้าไม่มี ใช้ของผู้ใช้) */
  read: string;
  /** ลำดับ token สำหรับเขียน — ของผู้ใช้ก่อน แล้วจึง token กลาง */
  write: string[];
  /** มี token ของผู้ใช้อยู่ในลำดับ */
  asUser: boolean;
}

export function buildAuth(orgToken: string | null, userToken: string | null): AsanaAuth | null {
  const write: string[] = [];
  if (userToken) write.push(userToken);
  if (orgToken && orgToken !== userToken) write.push(orgToken);
  if (write.length === 0) return null;
  return { read: orgToken || write[0], write, asUser: !!userToken };
}

/** config: ส่ง BlmAsanaConfig ที่อ่านมาแล้ว (กันอ่านซ้ำ) — undefined = อ่านเอง */
export async function resolveAuth(
  orgId: string,
  actorId: string | null | undefined,
  config?: { tokenEnc?: string | null } | null,
): Promise<AsanaAuth | null> {
  const cfg = config === undefined
    ? await prisma.blmAsanaConfig.findUnique({ where: { organizationId: orgId }, select: { tokenEnc: true } })
    : config;
  const userToken = await getUserAsanaToken(orgId, actorId);
  return buildAuth(resolveToken(cfg), userToken);
}

const FALLBACK_STATUS = new Set([401, 403, 404]);

/** ผิดพลาดเพราะสิทธิ์ของ token นี้ — ลอง token ถัดไปได้ (คำขอไม่ได้ถูกทำไปแล้ว) */
export function isPermissionError(e: unknown): boolean {
  return e instanceof AsanaError && FALLBACK_STATUS.has(e.status);
}

/** ทำ fn ด้วย token ของผู้ใช้ก่อน ถ้าไม่มีสิทธิ์จึงใช้ token กลาง */
export async function asActor<T>(auth: AsanaAuth, fn: (token: string) => Promise<T>): Promise<T> {
  let last: unknown = new AsanaError(0, "ไม่มี Asana token");
  for (let i = 0; i < auth.write.length; i++) {
    try {
      return await fn(auth.write[i]);
    } catch (e) {
      last = e;
      if (i < auth.write.length - 1 && isPermissionError(e)) continue;
      throw e;
    }
  }
  throw last;
}
