/**
 * Design Library thumbnails: attaches one image to each library row, matched by Refero style_id.
 * Imports nothing from @/lib/auth, so scripts and tests need no session. Every query filters by organizationId.
 *
 * Each item is handled on its own: a bad item is reported and never fails the batch. Image bytes and base64 are
 * never logged.
 */
import { prisma } from "@/lib/prisma";
import { detectImageMime } from "./assets";
import { createAsset, deleteAsset } from "./assets-server";
import { STYLE_ID_RE } from "./design-library-server";
import {
  DESIGN_THUMBNAIL_LIMITS,
  type DesignThumbnailItem,
  type DesignThumbnailItemResult,
  type DesignThumbnailResult,
} from "./design-library-types";
import { WbError } from "./util";

const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
const THUMB_NAME_PREFIX = "design-thumb-";
/** Longest base64 text that can still decode to maxImageBytes. */
const MAX_BASE64_CHARS = Math.ceil(DESIGN_THUMBNAIL_LIMITS.maxImageBytes / 3) * 4;

function failed(styleId: string, reason: string): DesignThumbnailItemResult {
  return { styleId, outcome: "failed", reason };
}

/** Decoded bytes, or a short Thai reason. */
function decodeImage(dataBase64: unknown): { bytes: Uint8Array } | { error: string } {
  if (typeof dataBase64 !== "string" || dataBase64.length === 0) return { error: "ไม่มีข้อมูลรูป" };
  if (dataBase64.length > MAX_BASE64_CHARS) return { error: "รูปใหญ่เกินกำหนด" };
  if (dataBase64.length % 4 !== 0 || !BASE64_RE.test(dataBase64)) return { error: "ข้อมูลรูปไม่ใช่ base64 ที่ถูกต้อง" };
  const buf = Buffer.from(dataBase64, "base64");
  if (buf.length < 1) return { error: "ไม่มีข้อมูลรูป" };
  if (buf.length > DESIGN_THUMBNAIL_LIMITS.maxImageBytes) return { error: "รูปใหญ่เกินกำหนด" };
  return { bytes: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength) };
}

/**
 * Removes the thumbnail a row had before, but only when it is one of ours (named design-thumb-*, tied to the
 * library, not used by a project or customer) and no row of the organization still shows it as thumbnail or logo.
 * Best effort: errors are swallowed and logged without content.
 */
async function dropOldThumbnail(orgId: string, oldAssetId: string): Promise<void> {
  try {
    const stillUsed = await prisma.wbDesignLibrary.findFirst({
      where: { organizationId: orgId, OR: [{ thumbnailAssetId: oldAssetId }, { logoAssetId: oldAssetId }] },
      select: { id: true },
    });
    if (stillUsed) return;
    const meta = await prisma.wbAsset.findFirst({
      where: { id: oldAssetId, organizationId: orgId },
      select: { name: true, libraryId: true, projectId: true, customerId: true },
    });
    if (!meta || !meta.libraryId || meta.projectId || meta.customerId || !meta.name.startsWith(THUMB_NAME_PREFIX)) return;
    await deleteAsset(orgId, oldAssetId);
  } catch (e) {
    console.error("[website-builder] design thumbnail cleanup failed:", (e as { code?: unknown } | null)?.code ?? "error");
  }
}

async function setOne(orgId: string, userId: string, it: DesignThumbnailItem): Promise<DesignThumbnailItemResult> {
  const styleId = typeof it?.styleId === "string" ? it.styleId.slice(0, 80) : "";
  if (!it || typeof it !== "object") return failed(styleId, "รูปแบบรายการไม่ถูกต้อง");
  if (!STYLE_ID_RE.test(styleId) || styleId !== it.styleId) return failed(styleId, "style_id ไม่ถูกต้อง");
  const decoded = decodeImage(it.dataBase64);
  if ("error" in decoded) return failed(styleId, decoded.error);
  const mime = detectImageMime(decoded.bytes);
  if (!mime) return failed(styleId, "รองรับเฉพาะรูป PNG, JPEG, WebP, GIF");

  const row = await prisma.wbDesignLibrary.findFirst({
    where: { organizationId: orgId, source: "refero", externalId: styleId },
    select: { id: true, thumbnailAssetId: true },
  });
  if (!row) return failed(styleId, "ไม่พบรายการที่ตรงกับ style_id นี้");

  const asset = await createAsset(orgId, userId, {
    bytes: decoded.bytes,
    name: `${THUMB_NAME_PREFIX}${styleId}.webp`,
    mimeType: mime,
    kind: "IMAGE",
    libraryId: row.id,
  });
  if (row.thumbnailAssetId === asset.id) return { styleId, outcome: "unchanged" };

  await prisma.wbDesignLibrary.updateMany({
    where: { id: row.id, organizationId: orgId },
    data: { thumbnailAssetId: asset.id },
  });
  if (row.thumbnailAssetId) await dropOldThumbnail(orgId, row.thumbnailAssetId);
  return { styleId, outcome: "set" };
}

/** Sets the thumbnail of each refero row named by `styleId`. One failed item never fails the batch. */
export async function importDesignThumbnails(orgId: string, userId: string, items: DesignThumbnailItem[]): Promise<DesignThumbnailResult> {
  if (!Array.isArray(items)) throw new WbError("รูปแบบข้อมูลไม่ถูกต้อง", 400);
  const result: DesignThumbnailResult = { set: 0, unchanged: 0, failed: 0, results: [] };
  for (const raw of items) {
    const styleId = typeof raw?.styleId === "string" ? raw.styleId.slice(0, 80) : "";
    let out: DesignThumbnailItemResult;
    try {
      out = await setOne(orgId, userId, raw);
    } catch (e) {
      // WbError messages are fixed Thai texts (quota, invalid file); anything else is reduced to its code.
      if (e instanceof WbError) {
        out = failed(styleId, e.message);
      } else {
        console.error("[website-builder] design thumbnail item failed:", (e as { code?: unknown } | null)?.code ?? "error");
        out = failed(styleId, "บันทึกรูปนี้ไม่สำเร็จ");
      }
    }
    result[out.outcome]++;
    result.results.push(out);
  }
  return result;
}
