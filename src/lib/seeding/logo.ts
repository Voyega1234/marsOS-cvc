/**
 * Seeding: the project logo. No AI and no outside service.
 * Kept as one row in the picture table, its id in the project's settings JSON.
 */
import sharp from "sharp";
import { prisma } from "@/lib/prisma";
import { logoBytes, logoKey } from "./logo-id";
import { mergeSettings } from "./projects";
import { SdError } from "./util";

const MAX_UPLOAD = 3 * 1024 * 1024;
const EDGE = 320;

/** Sets or replaces (a data URL) or removes (null) the logo of a project. */
export async function saveLogo(orgId: string, projectId: string, image: unknown): Promise<{ logoId: string | null }> {
  const project = await prisma.sdProject.findFirst({ where: { id: projectId, organizationId: orgId, archived: false }, select: { id: true } });
  if (!project) throw new SdError("ไม่พบโปรเจกต์นี้", 404);

  let webp: Buffer | null = null;
  if (image !== null) {
    const raw = logoBytes(image, MAX_UPLOAD);
    if (!raw) throw new SdError("โลโก้ต้องเป็นไฟล์ PNG, JPG หรือ WebP ขนาดไม่เกิน 3 MB", 400);
    try {
      webp = await sharp(raw).rotate().resize(EDGE, EDGE, { fit: "inside", withoutEnlargement: true }).webp({ quality: 88 }).toBuffer();
    } catch {
      throw new SdError("อ่านไฟล์รูปนี้ไม่ได้ ลองบันทึกเป็น PNG หรือ JPG แล้วอัปโหลดใหม่", 400);
    }
  }

  const key = logoKey(project.id);
  const logoId = await prisma.$transaction(async (tx) => {
    const img = webp
      ? await tx.sdImage.create({ data: { organizationId: orgId, postId: key, mimeType: "image/webp", data: new Uint8Array(webp) as never }, select: { id: true } })
      : null;
    const now = await tx.sdProject.findUniqueOrThrow({ where: { id: project.id }, select: { scoreWeights: true } });
    await tx.sdProject.update({ where: { id: project.id }, data: { scoreWeights: mergeSettings(now.scoreWeights, { logoId: img?.id ?? null }) } });
    await tx.sdImage.deleteMany({ where: { organizationId: orgId, postId: key, ...(img ? { id: { not: img.id } } : {}) } });
    return img?.id ?? null;
  });
  return { logoId };
}
