/**
 * The data side of a push: which page versions go out, which assets they need, the compiled site package and
 * where it is kept between two `advance` calls. No WordPress call happens here (that is deploy-server.ts).
 * Every query filters by organizationId. Imports nothing from @/lib/auth.
 */
import { gunzipSync, gzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import { prisma } from "@/lib/prisma";
import type { PackageForPush } from "./bridge/client-types";
import { computeTreeHashes } from "./tree/canonical";
import type { WbDocument } from "./tree/types";
import { compileSite } from "./elementor/site";
import { makeFile } from "./elementor/package";
import type { SeoInput, SiteAssetInput } from "./elementor/site-types";
import type { AssetMap, BridgeCapabilities, LinkMap } from "./elementor/types";
import { getProjectDesign } from "./project-ds-server";
import { deriveNavigation, orderPages, type NavPage } from "./site-nav";
import { parseSnapshot } from "./reviews-server";
import type { WbCtx } from "./server";
import { WbError, readJson } from "./util";
import {
  capDesignMd, collectAssetIds, packageBlobId, packageIdFor, parseRemoteMap, permalinkFor, remoteFor, seoFromStored, sha256HexOf,
} from "./deploy-build-logic";

/** Written to manifest.generator.compilerVersion. */
export const PUSH_COMPILER_VERSION = "wb-site-1";

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isUniqueViolation = (e: unknown) => (e as { code?: unknown } | null)?.code === "P2002";
const MSG_NOT_APPROVED = "ต้องให้ลูกค้าอนุมัติก่อนจึงจะ push ขึ้นเว็บจริงได้";
const MSG_VERSION_CLASH = "กำลังบันทึกเวอร์ชันซ้อนกัน กรุณาลองใหม่อีกครั้ง";
const MSG_PINNED_MISSING = "เวอร์ชันของหน้าที่ล็อกไว้สำหรับการ push หายไปหรือไม่ตรงกัน กรุณาเริ่ม push ใหม่";

/** Hash of a stored page tree, recomputed from its nodes (never trusted from the stored field). Null when unusable. */
function recomputeTreeHash(raw: unknown): string | null {
  if (!isRecord(raw) || !isRecord(raw.nodes) || !Array.isArray(raw.roots) || !isRecord(raw.settings)) return null;
  try {
    return computeTreeHashes(raw as unknown as Parameters<typeof computeTreeHashes>[0]).treeHash;
  } catch {
    return null;
  }
}

/** What a deployment is pinned to. Stored in WbDeployment.result and never changed after `freeze`. */
export interface PushPinned {
  /** One immutable WbPageVersion per page that goes out. */
  pages: Array<{ pageId: string; versionId: string }>;
  /** The client approval a FINAL push is based on; null for a PREVIEW push. */
  approvalId: string | null;
  /** Revision of the project design system at freeze time. */
  dsRevision: number;
}

/**
 * PREVIEW: writes one immutable WbPageVersion (reason "PUSH") for every page of the project, now.
 * FINAL: takes the versions listed in the approval snapshot; the project must be locked with an approved approval.
 * Throws WbError (404 project, 409 not approved / no pages / snapshot versions missing).
 */
export async function freezeForPush(ctx: WbCtx, projectId: string, kind: "PREVIEW" | "FINAL"): Promise<PushPinned> {
  const orgId = ctx.orgId;
  const project = await prisma.wbProject.findFirst({ where: { id: projectId, organizationId: orgId } });
  if (!project) throw new WbError("ไม่พบโปรเจกต์", 404);

  if (kind === "FINAL") {
    if (!project.lockedAt || !project.approvedApprovalId) throw new WbError(MSG_NOT_APPROVED, 409);
    const approval = await prisma.wbApproval.findFirst({ where: { id: project.approvedApprovalId, organizationId: orgId, projectId } });
    if (!approval) throw new WbError(MSG_NOT_APPROVED, 409);
    const snap = parseSnapshot(approval.snapshot);
    if (!snap) throw new WbError("ข้อมูลที่ลูกค้าอนุมัติเสียหาย จึง push ขึ้นเว็บจริงไม่ได้", 409);
    const pages: PushPinned["pages"] = [];
    for (const entry of snap.pages) {
      const v = await prisma.wbPageVersion.findFirst({
        where: { id: entry.versionId, pageId: entry.pageId, organizationId: orgId, projectId },
      });
      if (!v || !v.immutable || v.treeHash !== entry.treeHash || recomputeTreeHash(readJson<unknown>(v.tree, null)) !== entry.treeHash) {
        throw new WbError(MSG_PINNED_MISSING, 409);
      }
      pages.push({ pageId: entry.pageId, versionId: v.id });
    }
    return { pages, approvalId: approval.id, dsRevision: snap.designSystem.revision };
  }

  const design = await getProjectDesign(orgId, projectId);
  try {
    const pages = await prisma.$transaction(async (tx) => {
      // Same lock key as the client-review snapshot, so a preview link and a push never number versions at the same time.
      const lockKey = `wb-approval:${projectId}`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;
      const rows = await tx.wbPage.findMany({ where: { organizationId: orgId, projectId } });
      if (rows.length < 1) throw new WbError("โปรเจกต์ยังไม่มีหน้า จึง push ไม่ได้", 409);
      const ordered = orderPages(rows.map((p) => ({
        id: p.id, title: p.title, pageType: p.pageType, sortOrder: p.sortOrder, isHome: p.isHome,
        settings: readJson<Record<string, unknown>>(p.settings, {}), row: p,
      })));
      const out: PushPinned["pages"] = [];
      for (const item of ordered) {
        const p = item.row;
        const treeHash = recomputeTreeHash(readJson<unknown>(p.tree, null));
        if (!treeHash) throw new WbError(`หน้า "${p.title}" มีโครงสร้างที่ไม่ถูกต้อง จึง push ไม่ได้`, 422);
        const newest = await tx.wbPageVersion.findFirst({ where: { organizationId: orgId, pageId: p.id }, orderBy: { versionNo: "desc" } });
        if (
          newest && newest.immutable && newest.treeHash === treeHash && newest.seo === p.seo && newest.settings === p.settings
          && recomputeTreeHash(readJson<unknown>(newest.tree, null)) === treeHash
        ) {
          out.push({ pageId: p.id, versionId: newest.id });
          continue;
        }
        const created = await tx.wbPageVersion.create({
          data: {
            organizationId: orgId, projectId, pageId: p.id, versionNo: (newest?.versionNo ?? 0) + 1,
            label: null, reason: "PUSH", tree: p.tree, seo: p.seo, settings: p.settings, treeHash,
            immutable: true, createdById: ctx.userId,
          },
        });
        out.push({ pageId: p.id, versionId: created.id });
      }
      return out;
    }, { timeout: 30_000, maxWait: 10_000 });
    return { pages, approvalId: null, dsRevision: design.system.revision };
  } catch (e) {
    if (isUniqueViolation(e)) throw new WbError(MSG_VERSION_CLASH, 409);
    throw e;
  }
}

type VersionRow = Awaited<ReturnType<typeof prisma.wbPageVersion.findFirstOrThrow>>;

/** The pinned versions, in pinned order. Every one must exist for this organization and project and belong to its page. */
async function loadPinnedVersions(orgId: string, projectId: string, pinned: PushPinned): Promise<VersionRow[]> {
  const ids = pinned.pages.map((p) => p.versionId);
  const rows = await prisma.wbPageVersion.findMany({ where: { id: { in: ids }, organizationId: orgId, projectId } });
  const byId: Record<string, VersionRow> = {};
  for (const r of rows) byId[r.id] = r;
  const out: VersionRow[] = [];
  for (const p of pinned.pages) {
    const v = byId[p.versionId];
    if (!v || v.pageId !== p.pageId) throw new WbError(MSG_PINNED_MISSING, 409);
    out.push(v);
  }
  return out;
}

function assetIdsOf(versions: readonly VersionRow[]): string[] {
  const into: Record<string, true> = {};
  for (const v of versions) collectAssetIds(readJson<unknown>(v.tree, null), readJson<unknown>(v.seo, {}), into);
  return Object.keys(into).sort();
}

export interface PushAsset {
  assetId: string;
  /** "sha256:<64 hex>" of the stored file. */
  sha256: string;
  mimeType: string;
  /** File name to upload under. */
  name: string;
  alt: string;
  bytes: number;
  /** The attachment on this connection when the file was uploaded before, else null. */
  remote: { attachmentId: number; url: string } | null;
}

async function loadAssetRows(orgId: string, ids: string[]) {
  if (ids.length === 0) return [];
  const rows = await prisma.wbAsset.findMany({ where: { id: { in: ids }, organizationId: orgId } });
  return rows.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Every asset the pinned page versions reference (images, SEO share images), in a stable order (by assetId). */
export async function listPushAssets(orgId: string, projectId: string, pinned: PushPinned, connectionId: string): Promise<PushAsset[]> {
  const versions = await loadPinnedVersions(orgId, projectId, pinned);
  const rows = await loadAssetRows(orgId, assetIdsOf(versions));
  return rows.map((a) => {
    const remote = remoteFor(parseRemoteMap(a.remoteMap), connectionId);
    const hex = sha256HexOf(a.sha256);
    return {
      assetId: a.id,
      sha256: `sha256:${hex ?? a.sha256}`,
      mimeType: a.mimeType,
      name: a.name,
      alt: a.alt ?? "",
      bytes: a.sizeBytes,
      remote: remote ? { attachmentId: remote.attachmentId, url: remote.url } : null,
    };
  });
}

/** The stored bytes of one asset, after checking them against the recorded sha256. Null when the blob is gone or does not match. */
export async function readPushAssetBytes(orgId: string, assetId: string): Promise<{ bytes: Uint8Array; mimeType: string; name: string; alt: string } | null> {
  const meta = await prisma.wbAsset.findFirst({ where: { id: assetId, organizationId: orgId }, select: { sha256: true, alt: true } });
  if (!meta) return null;
  const expected = sha256HexOf(meta.sha256);
  if (!expected) return null;
  const blob = await prisma.wbAssetBlob.findFirst({ where: { id: assetId, organizationId: orgId }, select: { data: true } });
  const file = await prisma.wbAsset.findFirst({ where: { id: assetId, organizationId: orgId }, select: { name: true, mimeType: true } });
  if (!blob || !file) return null;
  const data = Buffer.from(blob.data);
  if (createHash("sha256").update(data).digest("hex") !== expected) return null;
  return { bytes: new Uint8Array(data), mimeType: file.mimeType, name: file.name, alt: meta.alt ?? "" };
}

/** Records the attachment in WbAsset.remoteMap[connectionId] (transaction + advisory lock per asset). */
export async function saveRemoteAsset(
  orgId: string,
  assetId: string,
  connectionId: string,
  remote: { attachmentId: number; url: string; sha256: string },
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const lockKey = `wb-asset-remote:${assetId}`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;
    const row = await tx.wbAsset.findFirst({ where: { id: assetId, organizationId: orgId }, select: { remoteMap: true } });
    if (!row) throw new WbError("ไม่พบไฟล์รูป", 404);
    const map = parseRemoteMap(row.remoteMap);
    map[connectionId] = { attachmentId: remote.attachmentId, url: remote.url, sha256: remote.sha256 };
    await tx.wbAsset.updateMany({ where: { id: assetId, organizationId: orgId }, data: { remoteMap: JSON.stringify(map) } });
  }, { timeout: 15_000, maxWait: 5_000 });
}

/** Forgets the attachments of these assets on this connection (the bridge reported them missing). */
export async function dropRemoteAssets(orgId: string, assetIds: string[], connectionId: string): Promise<void> {
  // Sorted, so two callers dropping overlapping sets take the locks in the same order.
  const ids = Array.from(new Set(assetIds)).sort();
  if (ids.length === 0) return;
  await prisma.$transaction(async (tx) => {
    for (const id of ids) {
      const lockKey = `wb-asset-remote:${id}`;
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;
      const row = await tx.wbAsset.findFirst({ where: { id, organizationId: orgId }, select: { remoteMap: true } });
      if (!row) continue;
      const map = parseRemoteMap(row.remoteMap);
      if (!remoteFor(map, connectionId)) continue;
      delete map[connectionId];
      await tx.wbAsset.updateMany({ where: { id, organizationId: orgId }, data: { remoteMap: JSON.stringify(map) } });
    }
  }, { timeout: 30_000, maxWait: 5_000 });
}

export interface BuildPackageArgs {
  projectId: string;
  deploymentId: string;
  connectionId: string;
  /** Site address of the connection: becomes manifest.target.siteUrl. */
  siteUrl: string;
  mode: "preview" | "final";
  pinned: PushPinned;
  caps: BridgeCapabilities;
}

export type BuiltPackage =
  | { ok: true; pkg: PackageForPush; packageHash: string; warnings: Array<{ code: string; message: string }> }
  | { ok: false; issues: Array<{ code: string; message: string }> };

/**
 * Compiles the pinned versions into the site package (compileSite). Deterministic: no AI, no network, no clock.
 * Every asset must already have its attachment on this connection (run the upload first); a missing one is an issue.
 */
export async function buildPushPackage(orgId: string, args: BuildPackageArgs): Promise<BuiltPackage> {
  const project = await prisma.wbProject.findFirst({ where: { id: args.projectId, organizationId: orgId }, select: { id: true, name: true } });
  if (!project) throw new WbError("ไม่พบโปรเจกต์", 404);
  const versions = await loadPinnedVersions(orgId, args.projectId, args.pinned);
  const pageRows = await prisma.wbPage.findMany({
    where: { id: { in: args.pinned.pages.map((p) => p.pageId) }, organizationId: orgId, projectId: args.projectId },
  });
  const pageById: Record<string, (typeof pageRows)[number]> = {};
  for (const r of pageRows) pageById[r.id] = r;

  const issues: Array<{ code: string; message: string }> = [];
  const docs: WbDocument[] = [];
  const navPages: NavPage[] = [];
  const slugOf: Record<string, string> = {};
  for (const v of versions) {
    const page = pageById[v.pageId];
    const raw = readJson<unknown>(v.tree, null);
    if (!page || !isRecord(raw) || !isRecord(raw.nodes) || !isRecord(raw.settings)) {
      issues.push({ code: "E_PAGE_INVALID", message: `หน้า ${page ? `"${page.title}"` : v.pageId} มีโครงสร้างที่ไม่ถูกต้อง จึงสร้างแพ็กเกจไม่ได้` });
      continue;
    }
    docs.push({ ...(raw as unknown as WbDocument), pageId: v.pageId });
    const docSlug = (raw.settings as Record<string, unknown>).slug;
    slugOf[v.pageId] = typeof docSlug === "string" && docSlug !== "" ? docSlug : page.slug;
    navPages.push({
      id: v.pageId, title: page.title, pageType: page.pageType, sortOrder: page.sortOrder, isHome: page.isHome,
      settings: readJson<Record<string, unknown>>(v.settings, {}),
    });
  }
  if (issues.length > 0) return { ok: false, issues };

  // Assets: every one must already be an attachment on this connection.
  const assetRows = await loadAssetRows(orgId, assetIdsOf(versions));
  const assets: Record<string, { attachmentId: number; url: string }> = {};
  const assetFiles: SiteAssetInput[] = [];
  const known = new Set<string>();
  for (const a of assetRows) {
    known.add(a.id);
    const remote = remoteFor(parseRemoteMap(a.remoteMap), args.connectionId);
    if (!remote) {
      issues.push({ code: "E_ASSET_NOT_UPLOADED", message: `รูป "${a.name}" ยังไม่ได้อัปโหลดขึ้นเว็บนี้` });
      continue;
    }
    const alt = a.alt ?? "";
    // No alt on the map entry: the compiler would compare it with every usage alt (a decorative use has ""), and the
    // alt of the file itself travels in assets/index.json.
    assets[a.id] = { attachmentId: remote.attachmentId, url: remote.url };
    assetFiles.push({ assetId: a.id, sha256: `sha256:${sha256HexOf(a.sha256) ?? a.sha256}`, alt });
  }
  if (issues.length > 0) return { ok: false, issues };

  const links: Record<string, string> = {};
  const seo: Record<string, SeoInput> = {};
  for (const v of versions) {
    links[v.pageId] = permalinkFor(args.siteUrl, slugOf[v.pageId], pageById[v.pageId].isHome);
    seo[v.pageId] = seoFromStored(readJson<unknown>(v.seo, {}), args.mode, known);
  }
  const home = orderPages(navPages).find((p) => p.isHome);

  const design = await getProjectDesign(orgId, args.projectId);
  // The pages were frozen against one design system revision: never ship them with a newer one.
  if (design.system.revision !== args.pinned.dsRevision) {
    return { ok: false, issues: [{ code: "E_DESIGN_CHANGED", message: "ดีไซน์ของโปรเจกต์ถูกเปลี่ยนหลังเริ่ม push กรุณาเริ่ม push ใหม่" }] };
  }
  const result = compileSite({
    projectId: args.projectId,
    packageId: packageIdFor(args.deploymentId),
    deploymentId: args.deploymentId,
    compilerVersion: PUSH_COMPILER_VERSION,
    target: { siteUrl: args.siteUrl, mode: args.mode },
    pages: docs.map((doc) => ({ doc })),
    designSystem: design.ds,
    hello: null,
    assets: assets as AssetMap,
    assetFiles,
    links: links as LinkMap,
    caps: args.caps,
    designMd: capDesignMd(design.system.designMd),
    frontPage: home ? home.id : null,
    identity: { name: project.name },
    seo,
    navigation: deriveNavigation(navPages),
  });
  const mapIssue = (i: { code: string; path: string }) => ({ code: i.code, message: i.path ? `${i.code} ที่ ${i.path}` : i.code });
  if (!result.ok) return { ok: false, issues: result.issues.map(mapIssue) };
  return {
    ok: true,
    pkg: { manifest: result.manifest, files: result.files },
    packageHash: result.packageHash,
    warnings: result.issues.map(mapIssue),
  };
}

/** Stores the package gzip-compressed in WbAssetBlob under the id `wbpkg_<deploymentId>` and returns that id. */
export async function storePackage(orgId: string, deploymentId: string, pkg: PackageForPush): Promise<string> {
  const id = packageBlobId(deploymentId);
  const existing = await prisma.wbAssetBlob.findUnique({ where: { id }, select: { organizationId: true } });
  if (existing && existing.organizationId !== orgId) throw new WbError("ไม่พบการ push นี้", 404);
  const json = JSON.stringify({ manifest: pkg.manifest, files: pkg.files.map((f) => ({ path: f.path, text: f.text })) });
  const data = gzipSync(Buffer.from(json, "utf8"));
  await prisma.wbAssetBlob.upsert({
    where: { id },
    create: { id, organizationId: orgId, data },
    update: { data },
  });
  return id;
}

/** Reads the stored package back, byte-identical. Null when it is not there. */
export async function loadPackage(orgId: string, deploymentId: string): Promise<PackageForPush | null> {
  const row = await prisma.wbAssetBlob.findFirst({ where: { id: packageBlobId(deploymentId), organizationId: orgId }, select: { data: true } });
  if (!row) return null;
  try {
    const parsed = JSON.parse(gunzipSync(Buffer.from(row.data), { maxOutputLength: 512 * 1024 * 1024 }).toString("utf8")) as unknown;
    if (!isRecord(parsed) || !isRecord(parsed.manifest) || !Array.isArray(parsed.files)) return null;
    const manifest = parsed.manifest as unknown as PackageForPush["manifest"];
    if (!Array.isArray(manifest.files) || manifest.files.length !== parsed.files.length) return null;
    const files: PackageForPush["files"][number][] = [];
    for (let i = 0; i < parsed.files.length; i++) {
      const f = parsed.files[i] as unknown;
      if (!isRecord(f) || typeof f.path !== "string" || typeof f.text !== "string") return null;
      const entry = manifest.files[i];
      const file = makeFile(f.path, f.text);
      if (!entry || entry.path !== file.path || entry.sha256 !== file.sha256) return null;
      files.push(file);
    }
    return { manifest, files };
  } catch {
    return null;
  }
}

/** Deletes the stored package (after the deployment reached a final status). Never throws. */
export async function deletePackage(orgId: string, deploymentId: string): Promise<void> {
  try {
    await prisma.wbAssetBlob.deleteMany({ where: { id: packageBlobId(deploymentId), organizationId: orgId } });
  } catch {
    // Best effort: a leftover blob is harmless.
  }
}

/** Title and slug of the pinned pages by page id, for the report shown to the user. */
export async function pinnedPageIndex(orgId: string, pinned: PushPinned): Promise<Record<string, { title: string; slug: string; versionId: string }>> {
  const out: Record<string, { title: string; slug: string; versionId: string }> = {};
  if (pinned.pages.length === 0) return out;
  const rows = await prisma.wbPage.findMany({
    where: { id: { in: pinned.pages.map((p) => p.pageId) }, organizationId: orgId },
    select: { id: true, title: true, slug: true },
  });
  const byId: Record<string, { title: string; slug: string }> = {};
  for (const r of rows) byId[r.id] = { title: r.title, slug: r.slug };
  for (const p of pinned.pages) {
    const r = byId[p.pageId];
    if (r) out[p.pageId] = { title: r.title, slug: r.slug, versionId: p.versionId };
  }
  return out;
}
