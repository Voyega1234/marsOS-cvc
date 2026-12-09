/**
 * Uploaded images. Metadata lives in wb_assets, the bytes in wb_asset_blobs (same id); readAsset is
 * the only function that loads bytes. Every function takes the organization id first.
 * No import from @/lib/auth, so tests can call it directly.
 */
import { createHash } from "crypto";
import { prisma } from "@/lib/prisma";
import { ORG_ASSET_QUOTA_BYTES, checkImageUpload, imageSize, safeAssetName } from "./assets";
import { UPLOAD_ASSET_KINDS, type AssetDto } from "./types";
import { WbError } from "./util";

/** The build screen lists at most this many images of one project. */
export const PROJECT_ASSET_LIST_MAX = 200;

type AssetRow = Awaited<ReturnType<typeof prisma.wbAsset.findFirstOrThrow>>;

export function toAssetDto(r: AssetRow): AssetDto {
  return {
    id: r.id,
    kind: r.kind,
    name: r.name,
    mimeType: r.mimeType,
    sizeBytes: r.sizeBytes,
    sha256: r.sha256,
    projectId: r.projectId,
    customerId: r.customerId,
    libraryId: r.libraryId,
    createdAt: r.createdAt.toISOString(),
    url: `/api/website-builder/assets/${r.id}`,
  };
}

export interface CreateAssetInput {
  bytes: Uint8Array;
  name: string;
  mimeType: string;
  kind: string;
  projectId?: string | null;
  customerId?: string | null;
  libraryId?: string | null;
  /** Short description of the picture (used as alt text and shown to the AI). Control characters removed, capped. */
  alt?: string | null;
}

export const ASSET_ALT_MAX = 200;

export function cleanAssetAlt(v: string | null | undefined): string | null {
  const t = (v ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, ASSET_ALT_MAX);
  return t || null;
}

/** Validates (size, type, magic bytes), de-duplicates by sha256 and enforces the 300 MB organization quota. */
export async function createAsset(orgId: string, userId: string, input: CreateAssetInput): Promise<AssetDto> {
  if (!(UPLOAD_ASSET_KINDS as readonly string[]).includes(input.kind)) throw new WbError("ชนิดไฟล์ไม่ถูกต้อง", 400);
  const check = checkImageUpload(input.bytes, input.mimeType);
  if (!check.ok) throw new WbError(check.error, check.status);

  if (input.projectId) {
    const p = await prisma.wbProject.findFirst({ where: { id: input.projectId, organizationId: orgId }, select: { id: true } });
    if (!p) throw new WbError("ไม่พบโปรเจกต์", 404);
  }
  if (input.customerId) {
    const c = await prisma.wbCustomer.findFirst({ where: { id: input.customerId, organizationId: orgId }, select: { id: true } });
    if (!c) throw new WbError("ไม่พบลูกค้า", 404);
  }
  if (input.libraryId) {
    const l = await prisma.wbDesignLibrary.findFirst({ where: { id: input.libraryId, organizationId: orgId }, select: { id: true } });
    if (!l) throw new WbError("ไม่พบรายการในคลังดีไซน์", 404);
  }

  const size = input.bytes.length;
  const sha256 = createHash("sha256").update(input.bytes).digest("hex");
  const dims = imageSize(input.bytes, check.mime);
  const name = safeAssetName(input.name, check.mime);

  return prisma.$transaction(async (tx) => {
    const lockKey = `wb-asset:${orgId}`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;
    const same = await tx.wbAsset.findFirst({ where: { organizationId: orgId, sha256 } });
    if (same) return toAssetDto(same);
    const used = await tx.wbAsset.aggregate({ where: { organizationId: orgId }, _sum: { sizeBytes: true } });
    if ((used._sum.sizeBytes ?? 0) + size > ORG_ASSET_QUOTA_BYTES) {
      throw new WbError("พื้นที่ไฟล์เต็ม (300 MB) — ลบไฟล์เก่าก่อน", 409);
    }
    const meta = await tx.wbAsset.create({
      data: {
        organizationId: orgId,
        projectId: input.projectId || null,
        customerId: input.customerId || null,
        libraryId: input.libraryId || null,
        kind: input.kind,
        name,
        mimeType: check.mime,
        sizeBytes: size,
        sha256,
        width: dims?.width ?? null,
        height: dims?.height ?? null,
        alt: cleanAssetAlt(input.alt),
        source: "UPLOAD",
        createdById: userId,
      },
    });
    await tx.wbAssetBlob.create({ data: { id: meta.id, organizationId: orgId, data: Buffer.from(input.bytes) } });
    return toAssetDto(meta);
  }, { timeout: 20_000, maxWait: 5_000 });
}

export async function getAsset(orgId: string, id: string): Promise<AssetDto | null> {
  const r = await prisma.wbAsset.findFirst({ where: { id, organizationId: orgId } });
  return r ? toAssetDto(r) : null;
}

/** Images and logos saved for one project, newest first. Design Library images are left out. */
export async function listProjectAssets(orgId: string, projectId: string): Promise<AssetDto[]> {
  const rows = await prisma.wbAsset.findMany({
    where: { organizationId: orgId, projectId, libraryId: null, kind: { in: ["IMAGE", "LOGO"] } },
    orderBy: { createdAt: "desc" },
    take: PROJECT_ASSET_LIST_MAX,
  });
  return rows.map(toAssetDto);
}

/** The only function that loads bytes. */
export async function readAsset(orgId: string, id: string): Promise<{ name: string; mimeType: string; data: Buffer } | null> {
  const meta = await prisma.wbAsset.findFirst({
    where: { id, organizationId: orgId },
    select: { id: true, name: true, mimeType: true },
  });
  if (!meta) return null;
  const blob = await prisma.wbAssetBlob.findFirst({ where: { id: meta.id, organizationId: orgId }, select: { data: true } });
  if (!blob) return null;
  return { name: meta.name, mimeType: meta.mimeType, data: Buffer.from(blob.data) };
}

/** True when a client-review snapshot (preview or approval) lists the asset, or a page of a locked project uses it. */
async function isAssetFrozen(orgId: string, id: string): Promise<boolean> {
  const needle = JSON.stringify(id);
  const [preview, approval, locked] = await Promise.all([
    prisma.wbPreview.findFirst({ where: { organizationId: orgId, snapshot: { contains: needle } }, select: { id: true } }),
    prisma.wbApproval.findFirst({ where: { organizationId: orgId, snapshot: { contains: needle } }, select: { id: true } }),
    prisma.wbProject.findMany({ where: { organizationId: orgId, lockedAt: { not: null } }, select: { id: true } }),
  ]);
  if (preview || approval) return true;
  if (locked.length === 0) return false;
  const page = await prisma.wbPage.findFirst({
    where: { organizationId: orgId, projectId: { in: locked.map((p) => p.id) }, tree: { contains: needle } },
    select: { id: true },
  });
  return page !== null;
}

/** Removes bytes and metadata, and clears any company-profile logo that pointed at it. */
export async function deleteAsset(orgId: string, id: string): Promise<boolean> {
  const meta = await prisma.wbAsset.findFirst({ where: { id, organizationId: orgId }, select: { id: true } });
  if (!meta) return false;
  if (await isAssetFrozen(orgId, id)) {
    throw new WbError("ไฟล์นี้ถูกใช้ในเวอร์ชันที่ส่งให้ลูกค้าตรวจหรืออนุมัติแล้ว หรืออยู่ในโปรเจกต์ที่ล็อกอยู่ จึงลบไม่ได้", 409);
  }
  await prisma.$transaction([
    prisma.wbCompanyProfile.updateMany({ where: { organizationId: orgId, logoAssetId: id }, data: { logoAssetId: null } }),
    prisma.wbAssetBlob.deleteMany({ where: { id, organizationId: orgId } }),
    prisma.wbAsset.deleteMany({ where: { id, organizationId: orgId } }),
  ]);
  return true;
}
