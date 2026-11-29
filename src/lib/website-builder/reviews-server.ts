/**
 * Client review for Website Builder projects: preview links (immutable snapshots), comments, approval and unlock.
 * Every query filters by organizationId, except the token lookup, which finds the row by its hash and then uses the
 * row's organizationId. No import from @/lib/auth, so tests can call it directly and a public page can use it.
 */
import { randomBytes } from "crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { WbError, readJson } from "./util";
import { syncProjectStage } from "./project-stage";
import { canonicalJson, computeTreeHashes, sha256Hex } from "./tree/canonical";
import type { WbDocument } from "./tree/types";
import { deriveNavigation, orderPages } from "./site-nav";
import { getProjectDesign } from "./project-ds-server";
import { customerNames } from "./projects-server";
import {
  APPROVAL_DECISIONS, CLIENT_REVIEW_LIMITS,
  type ApprovalDecision, type ApprovalDto, type ClientCommentInput, type CommentAnchor, type CommentDto,
  type CommentStatus, type CommentStatusFilter, type CreatePreviewInput, type CreatePreviewOutput, type PreviewDto,
  type PreviewState, type ReviewOverviewRow, type ReviewSnapshot, type SnapshotPage, type StaffCommentInput,
  type SubmitApprovalInput, type UnlockInput,
} from "./reviews-types";

export { CLIENT_REVIEW_LIMITS } from "./reviews-types";

type Tx = Prisma.TransactionClient;
type PreviewRow = Awaited<ReturnType<typeof prisma.wbPreview.findFirstOrThrow>>;
type CommentRow = Awaited<ReturnType<typeof prisma.wbComment.findFirstOrThrow>>;
type ApprovalRow = Awaited<ReturnType<typeof prisma.wbApproval.findFirstOrThrow>>;
type ProjectRow = Awaited<ReturnType<typeof prisma.wbProject.findFirstOrThrow>>;

const L = CLIENT_REVIEW_LIMITS;
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
const NODE_ID_RE = /^[0-9a-f]{7}$/;
const ASSET_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const EMAIL_RE = /^[^\s@<>]{1,100}@[^\s@<>]{1,100}\.[^\s@<>]{2,100}$/;
const HASH_RE = /^[0-9a-f]{64}$/;
// Control characters (newline and tab survive in multi-line text) and bidi overrides.
const CTRL_KEEP_NL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f‪-‮⁦-⁩]/g;
const CTRL_ALL = /[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/g;
const DAY_MS = 24 * 60 * 60 * 1000;

const MSG_LOCKED = "โปรเจกต์นี้ลูกค้าอนุมัติและล็อกไว้แล้ว";
const MSG_LINK_DEAD = "ลิงก์นี้หมดอายุหรือถูกยกเลิกแล้ว";
const MSG_VERSION_CLASH = "กำลังบันทึกเวอร์ชันซ้อนกัน กรุณาลองใหม่อีกครั้ง";

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isUniqueViolation = (e: unknown) => (e as { code?: unknown } | null)?.code === "P2002";

// ---------- small helpers ----------

/** Reads a JSON body of at most 64 KB. An empty body is {} only with allowEmpty. */
export async function readReviewBody(req: Request, opts: { allowEmpty?: boolean } = {}): Promise<Record<string, unknown>> {
  const tooBig = () => new WbError("ข้อมูลที่ส่งมาใหญ่เกิน 64 KB", 413);
  const declared = Number(req.headers.get("content-length") || "0");
  if (declared > L.bodyMaxBytes) throw tooBig();
  const text = await req.text();
  if (Buffer.byteLength(text, "utf8") > L.bodyMaxBytes) throw tooBig();
  if (opts.allowEmpty && !text.trim()) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new WbError("รูปแบบข้อมูลไม่ถูกต้อง", 400);
  }
  if (!isRecord(parsed)) throw new WbError("รูปแบบข้อมูลไม่ถูกต้อง", 400);
  return parsed;
}

async function lockKey(tx: Tx, key: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
}

/** NFC, control characters stripped, trimmed. Multi-line keeps newlines (CRLF becomes LF). */
function cleanText(raw: unknown, multiline: boolean): string {
  if (typeof raw !== "string") return "";
  const s = raw.normalize("NFC").replace(/\r\n?/g, "\n");
  return (multiline ? s.replace(CTRL_KEEP_NL, "") : s.replace(CTRL_ALL, " ").replace(/\s+/g, " ")).trim();
}

function requireText(raw: unknown, max: number, multiline: boolean, emptyMsg: string, longMsg: string): string {
  const s = cleanText(raw, multiline);
  if (!s) throw new WbError(emptyMsg, 400);
  if (s.length > max) throw new WbError(longMsg, 400);
  return s;
}

function optionalText(raw: unknown, max: number, multiline: boolean, longMsg: string): string | null {
  if (raw === undefined || raw === null) return null;
  const s = cleanText(raw, multiline);
  if (!s) return null;
  if (s.length > max) throw new WbError(longMsg, 400);
  return s;
}

const nameOf = (raw: unknown, label: string) =>
  requireText(raw, L.nameMax, false, `กรุณาระบุ${label}`, `${label}ต้องไม่เกิน ${L.nameMax} ตัวอักษร`);

function expired(row: { expiresAt: Date | null }, now = new Date()): boolean {
  return !row.expiresAt || row.expiresAt.getTime() <= now.getTime();
}

function previewState(row: Pick<PreviewRow, "revokedAt" | "expiresAt">): PreviewState {
  if (row.revokedAt) return "REVOKED";
  return expired(row) ? "EXPIRED" : "ACTIVE";
}

// ---------- snapshot ----------

function snapshotHashOf(body: Record<string, unknown>): string {
  const copy: Record<string, unknown> = {};
  for (const k of Object.keys(body)) if (k !== "snapshotHash") copy[k] = body[k];
  return sha256Hex(canonicalJson(copy));
}

function isSnapshotPage(p: unknown): p is SnapshotPage {
  return isRecord(p)
    && typeof p.pageId === "string" && typeof p.versionId === "string" && typeof p.versionNo === "number"
    && typeof p.title === "string" && typeof p.slug === "string" && typeof p.isHome === "boolean"
    && typeof p.sortOrder === "number" && typeof p.treeHash === "string" && typeof p.seoTitle === "string";
}

/** Parses and shape-checks a stored snapshot; null when it is damaged or its hash does not match its content. */
export function parseSnapshot(text: string): ReviewSnapshot | null {
  const raw = readJson<unknown>(text, null);
  if (!isRecord(raw) || raw.format !== 1) return null;
  if (!isRecord(raw.project) || typeof raw.project.id !== "string" || typeof raw.project.name !== "string" || typeof raw.project.language !== "string") return null;
  if (!Array.isArray(raw.pages) || raw.pages.length < 1 || !raw.pages.every(isSnapshotPage)) return null;
  if (!isRecord(raw.designSystem) || typeof raw.designSystem.revision !== "number") return null;
  if (!Array.isArray(raw.navigation)) return null;
  if (!Array.isArray(raw.assetIds) || !raw.assetIds.every((a) => typeof a === "string")) return null;
  if (typeof raw.snapshotHash !== "string") return null;
  try {
    if (snapshotHashOf(raw) !== raw.snapshotHash) return null;
  } catch {
    return null;
  }
  return raw as unknown as ReviewSnapshot;
}

/** Hash of a stored page tree, recomputed from its nodes (never trusted from the stored field). Null when unusable. */
function recomputeTreeHash(raw: unknown): string | null {
  if (!isRecord(raw) || !isRecord(raw.nodes) || !Array.isArray(raw.roots) || !isRecord(raw.settings)) return null;
  try {
    return computeTreeHashes(raw as unknown as Parameters<typeof computeTreeHashes>[0]).treeHash;
  } catch {
    return null;
  }
}

function collectAssetIds(doc: Record<string, unknown>, seoText: string, into: Record<string, true>): void {
  const nodes = isRecord(doc.nodes) ? doc.nodes : {};
  for (const key of Object.keys(nodes)) {
    const node = nodes[key];
    if (!isRecord(node) || !isRecord(node.assets)) continue;
    for (const path of Object.keys(node.assets)) {
      const ref = node.assets[path];
      if (isRecord(ref) && typeof ref.assetId === "string" && ASSET_ID_RE.test(ref.assetId)) into[ref.assetId] = true;
    }
  }
  const seo = readJson<Record<string, unknown>>(seoText, {});
  if (typeof seo.ogImageAssetId === "string" && ASSET_ID_RE.test(seo.ogImageAssetId)) into[seo.ogImageAssetId] = true;
}

// ---------- DTOs ----------

function toPreviewDto(r: PreviewRow): PreviewDto {
  const snap = readJson<{ pages?: unknown[]; snapshotHash?: unknown }>(r.snapshot, {});
  return {
    id: r.id,
    projectId: r.projectId,
    label: r.label,
    state: previewState(r),
    allowComments: r.allowComments,
    expiresAt: (r.expiresAt ?? r.createdAt).toISOString(),
    revokedAt: r.revokedAt ? r.revokedAt.toISOString() : null,
    viewCount: r.viewCount,
    lastViewedAt: r.lastViewedAt ? r.lastViewedAt.toISOString() : null,
    pageCount: Array.isArray(snap.pages) ? snap.pages.length : 0,
    snapshotHash: typeof snap.snapshotHash === "string" ? snap.snapshotHash : "",
    createdById: r.createdById,
    createdAt: r.createdAt.toISOString(),
  };
}

function toCommentDto(r: CommentRow): CommentDto {
  const a = readJson<Record<string, unknown>>(r.anchor, {});
  const s = (v: unknown) => (typeof v === "string" ? v : null);
  return {
    id: r.id,
    projectId: r.projectId,
    previewId: r.previewId,
    pageId: r.pageId,
    pageVersionId: r.pageVersionId,
    componentId: r.componentId,
    parentId: r.parentId,
    authorType: r.authorType === "CLIENT" ? "CLIENT" : "STAFF",
    authorName: r.authorName,
    authorUserId: r.authorUserId,
    body: r.body,
    status: r.status === "RESOLVED" ? "RESOLVED" : "OPEN",
    anchor: { pageId: s(a.pageId), versionId: s(a.versionId), componentId: s(a.componentId), nodeType: s(a.nodeType), textPreview: s(a.textPreview) },
    resolvedAt: r.resolvedAt ? r.resolvedAt.toISOString() : null,
    resolvedById: r.resolvedById,
    createdAt: r.createdAt.toISOString(),
  };
}

function toApprovalDto(r: ApprovalRow): ApprovalDto {
  return {
    id: r.id,
    projectId: r.projectId,
    previewId: r.previewId,
    decision: (r.decision === "APPROVED" || r.decision === "CHANGES_REQUESTED" || r.decision === "UNLOCKED" ? r.decision : "CHANGES_REQUESTED") as ApprovalDecision,
    approverName: r.approverName,
    approverEmail: r.approverEmail,
    note: r.note,
    snapshotHash: r.snapshotHash,
    createdAt: r.createdAt.toISOString(),
  };
}

async function loadProject(orgId: string, projectId: string): Promise<ProjectRow> {
  const p = await prisma.wbProject.findFirst({ where: { id: projectId, organizationId: orgId } });
  if (!p) throw new WbError("ไม่พบโปรเจกต์", 404);
  return p;
}

// ---------- preview links ----------

function normalizeCreateInput(input: CreatePreviewInput): { label: string | null; days: number; allowComments: boolean; replaceEarlier: boolean } {
  if (!isRecord(input)) throw new WbError("ข้อมูลไม่ถูกต้อง", 400);
  const label = optionalText(input.label, L.labelMax, false, `ชื่อลิงก์ต้องไม่เกิน ${L.labelMax} ตัวอักษร`);
  let days: number = L.expiresInDaysDefault;
  if (input.expiresInDays !== undefined && input.expiresInDays !== null) {
    const d = input.expiresInDays;
    if (typeof d !== "number" || !Number.isInteger(d) || d < L.expiresInDaysMin || d > L.expiresInDaysMax) {
      throw new WbError(`อายุลิงก์ต้องอยู่ระหว่าง ${L.expiresInDaysMin}-${L.expiresInDaysMax} วัน`, 400);
    }
    days = d;
  }
  const flag = (v: unknown, name: string): boolean => {
    if (v === undefined || v === null) return true;
    if (typeof v !== "boolean") throw new WbError(`${name} ต้องเป็นจริงหรือเท็จ`, 400);
    return v;
  };
  return { label, days, allowComments: flag(input.allowComments, "allowComments"), replaceEarlier: flag(input.replaceEarlier, "replaceEarlier") };
}

function assertPreviewable(p: ProjectRow): void {
  if (p.status === "ARCHIVED") throw new WbError("โปรเจกต์ถูกเก็บเข้าคลังแล้ว จึงสร้างลิงก์ให้ลูกค้าไม่ได้", 409);
  if (p.lockedAt !== null) throw new WbError(`${MSG_LOCKED} ปลดล็อกก่อนจึงจะสร้างลิงก์ใหม่ได้`, 409);
}

/**
 * Freezes every page into an immutable version, builds the snapshot and stores a new preview link.
 * The plain token is returned here and nowhere else; only its sha256 is stored.
 */
export async function createPreview(orgId: string, userId: string, projectId: string, input: CreatePreviewInput = {}): Promise<CreatePreviewOutput> {
  const opts = normalizeCreateInput(input);
  assertPreviewable(await loadProject(orgId, projectId));
  const design = await getProjectDesign(orgId, projectId);
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + opts.days * DAY_MS);

  let row: PreviewRow;
  try {
    row = await prisma.$transaction(async (tx) => {
      await lockKey(tx, "wb-approval:" + projectId);
      const project = await tx.wbProject.findFirst({ where: { id: projectId, organizationId: orgId } });
      if (!project) throw new WbError("ไม่พบโปรเจกต์", 404);
      assertPreviewable(project);
      const pageRows = await tx.wbPage.findMany({ where: { organizationId: orgId, projectId } });
      if (pageRows.length < 1) throw new WbError("โปรเจกต์ยังไม่มีหน้า จึงสร้างลิงก์ให้ลูกค้าไม่ได้", 400);

      const withNav = pageRows.map((p) => ({
        id: p.id, title: p.title, pageType: p.pageType, sortOrder: p.sortOrder, isHome: p.isHome,
        settings: readJson<Record<string, unknown>>(p.settings, {}), row: p,
      }));
      const ordered = orderPages(withNav);
      const pages: SnapshotPage[] = [];
      const assets: Record<string, true> = {};
      for (const item of ordered) {
        const p = item.row;
        const doc = readJson<unknown>(p.tree, null);
        const treeHash = recomputeTreeHash(doc);
        if (!treeHash || !isRecord(doc)) throw new WbError(`หน้า "${p.title}" มีโครงสร้างที่ไม่ถูกต้อง จึงสร้างลิงก์ให้ลูกค้าไม่ได้`, 422);
        const newest = await tx.wbPageVersion.findFirst({ where: { organizationId: orgId, pageId: p.id }, orderBy: { versionNo: "desc" } });
        let version;
        if (
          newest && newest.treeHash === treeHash && newest.seo === p.seo && newest.settings === p.settings
          && recomputeTreeHash(readJson<unknown>(newest.tree, null)) === treeHash
        ) {
          version = newest.immutable ? newest : await tx.wbPageVersion.update({ where: { id: newest.id }, data: { immutable: true } });
        } else {
          version = await tx.wbPageVersion.create({
            data: {
              organizationId: orgId, projectId, pageId: p.id, versionNo: (newest?.versionNo ?? 0) + 1,
              label: opts.label, reason: "PREVIEW", tree: p.tree, seo: p.seo, settings: p.settings, treeHash,
              immutable: true, createdById: userId,
            },
          });
        }
        collectAssetIds(doc, p.seo, assets);
        const seoTitle = readJson<Record<string, unknown>>(p.seo, {}).title;
        pages.push({
          pageId: p.id, versionId: version.id, versionNo: version.versionNo, title: p.title, slug: p.slug, isHome: p.isHome,
          sortOrder: p.sortOrder, treeHash, seoTitle: typeof seoTitle === "string" ? seoTitle.slice(0, 200) : "",
        });
      }

      const body = {
        format: 1,
        project: { id: project.id, name: project.name, language: project.language },
        pages,
        designSystem: { tokens: design.system.tokens, overrides: design.system.overrides, revision: design.system.revision },
        navigation: deriveNavigation(withNav),
        assetIds: Object.keys(assets).sort(),
      };
      // Round-trip through JSON so the hash covers exactly what is stored.
      const plain = JSON.parse(JSON.stringify(body)) as Record<string, unknown>;
      const snapshot = { ...plain, snapshotHash: snapshotHashOf(plain) };

      if (opts.replaceEarlier) {
        await tx.wbPreview.updateMany({ where: { organizationId: orgId, projectId, revokedAt: null }, data: { revokedAt: new Date() } });
      }
      return tx.wbPreview.create({
        data: {
          organizationId: orgId, projectId, tokenHash: sha256Hex(token), label: opts.label, snapshot: JSON.stringify(snapshot),
          expiresAt, allowComments: opts.allowComments, createdById: userId,
        },
      });
    }, { timeout: 30_000, maxWait: 10_000 });
  } catch (e) {
    if (isUniqueViolation(e)) throw new WbError(MSG_VERSION_CLASH, 409);
    throw e;
  }
  await syncProjectStage(orgId, projectId);
  return { preview: toPreviewDto(row), token, path: `/share/wb/${token}` };
}

export async function listPreviews(orgId: string, projectId: string): Promise<PreviewDto[]> {
  await loadProject(orgId, projectId);
  const rows = await prisma.wbPreview.findMany({ where: { organizationId: orgId, projectId }, orderBy: [{ createdAt: "desc" }], take: 50 });
  return rows.map(toPreviewDto);
}

export async function revokePreview(orgId: string, previewId: string): Promise<PreviewDto> {
  const row = await prisma.wbPreview.findFirst({ where: { id: previewId, organizationId: orgId } });
  if (!row) throw new WbError("ไม่พบลิงก์ตรวจงาน", 404);
  if (!row.revokedAt) {
    await prisma.wbPreview.updateMany({ where: { id: row.id, organizationId: orgId, revokedAt: null }, data: { revokedAt: new Date() } });
    await syncProjectStage(orgId, row.projectId);
  }
  const fresh = await prisma.wbPreview.findFirstOrThrow({ where: { id: row.id, organizationId: orgId } });
  return toPreviewDto(fresh);
}

// ---------- public side: token, snapshot, pages ----------

export interface ResolvedPreview {
  preview: {
    id: string;
    organizationId: string;
    projectId: string;
    label: string | null;
    allowComments: boolean;
    expiresAt: Date;
    snapshotHash: string;
  };
  snapshot: ReviewSnapshot;
  /** The project is approved and locked. */
  locked: boolean;
  /** The latest client decision recorded on this preview, if any. */
  decision: { decision: ApprovalDecision; approverName: string; createdAt: string } | null;
}

/** Null for a malformed, unknown, revoked or expired token or a damaged snapshot. Never throws for a bad token. */
export async function resolvePreviewToken(token: unknown): Promise<ResolvedPreview | null> {
  if (typeof token !== "string" || !TOKEN_RE.test(token)) return null;
  const row = await prisma.wbPreview.findUnique({ where: { tokenHash: sha256Hex(token) } });
  if (!row || row.revokedAt || expired(row) || !row.expiresAt) return null;
  const project = await prisma.wbProject.findFirst({
    where: { id: row.projectId, organizationId: row.organizationId }, select: { id: true, lockedAt: true },
  });
  if (!project) return null;
  const snapshot = parseSnapshot(row.snapshot);
  if (!snapshot) return null;
  const last = await prisma.wbApproval.findFirst({
    where: { organizationId: row.organizationId, previewId: row.id, decision: { in: Array.from(APPROVAL_DECISIONS) } },
    orderBy: [{ createdAt: "desc" }],
    select: { decision: true, approverName: true, createdAt: true },
  });
  return {
    preview: {
      id: row.id, organizationId: row.organizationId, projectId: row.projectId, label: row.label,
      allowComments: row.allowComments, expiresAt: row.expiresAt, snapshotHash: snapshot.snapshotHash,
    },
    snapshot,
    locked: project.lockedAt !== null,
    decision: last ? { decision: last.decision as ApprovalDecision, approverName: last.approverName, createdAt: last.createdAt.toISOString() } : null,
  };
}

/** Best effort: a failure here never reaches the client. */
export async function recordPreviewView(previewId: string): Promise<void> {
  try {
    await prisma.wbPreview.updateMany({ where: { id: previewId }, data: { viewCount: { increment: 1 }, lastViewedAt: new Date() } });
  } catch {
    // ignored on purpose
  }
}

export interface PreviewPageContent {
  doc: WbDocument;
  title: string;
  slug: string;
  seoTitle: string;
}

/** The frozen page exactly as it was snapshotted. Null when the page is not in the snapshot or its stored tree no longer matches. */
export async function loadPreviewPage(resolved: ResolvedPreview, pageId: string): Promise<PreviewPageContent | null> {
  const entry = resolved.snapshot.pages.find((p) => p.pageId === pageId);
  if (!entry) return null;
  const v = await prisma.wbPageVersion.findFirst({
    where: { id: entry.versionId, pageId: entry.pageId, organizationId: resolved.preview.organizationId, projectId: resolved.preview.projectId },
  });
  if (!v || v.treeHash !== entry.treeHash) return null;
  const raw = readJson<unknown>(v.tree, null);
  if (!isRecord(raw) || recomputeTreeHash(raw) !== entry.treeHash) return null;
  return {
    doc: { ...(raw as unknown as WbDocument), pageId: entry.pageId },
    title: entry.title,
    slug: entry.slug,
    seoTitle: entry.seoTitle,
  };
}

export function previewAllowsAsset(resolved: ResolvedPreview, assetId: string): boolean {
  return typeof assetId === "string" && resolved.snapshot.assetIds.indexOf(assetId) >= 0;
}

// ---------- comments ----------

function previewOfNode(node: unknown): string {
  if (!isRecord(node) || !isRecord(node.content)) return "";
  const c = node.content;
  const keys = ["text", "title", "heading", "label", "description", "content"];
  let found = "";
  for (const k of keys) {
    if (typeof c[k] === "string" && (c[k] as string).trim()) {
      found = c[k] as string;
      break;
    }
  }
  if (!found) {
    for (const k of Object.keys(c)) {
      if (typeof c[k] === "string" && (c[k] as string).trim()) {
        found = c[k] as string;
        break;
      }
    }
  }
  return found.replace(/<[^>]*>/g, " ").replace(CTRL_ALL, " ").replace(/\s+/g, " ").trim().slice(0, L.textPreviewMax);
}

/** Server-built anchor: a component id that is not in the frozen page becomes null. */
function buildAnchor(entry: SnapshotPage | null, doc: Record<string, unknown> | null, componentId: string | null): { anchor: CommentAnchor; componentId: string | null } {
  let nodeType: string | null = null;
  let textPreview: string | null = null;
  let cid: string | null = null;
  if (componentId && NODE_ID_RE.test(componentId) && doc && isRecord(doc.nodes) && isRecord(doc.nodes[componentId])) {
    const node = doc.nodes[componentId] as Record<string, unknown>;
    cid = componentId;
    nodeType = typeof node.type === "string" ? node.type : null;
    textPreview = previewOfNode(node) || null;
  }
  return {
    anchor: { pageId: entry ? entry.pageId : null, versionId: entry ? entry.versionId : null, componentId: cid, nodeType, textPreview },
    componentId: cid,
  };
}

async function assertCommentRoom(tx: Tx, orgId: string, projectId: string, previewId: string | null): Promise<void> {
  if (previewId) {
    const [total, recent] = await Promise.all([
      tx.wbComment.count({ where: { organizationId: orgId, previewId } }),
      tx.wbComment.count({ where: { organizationId: orgId, previewId, createdAt: { gt: new Date(Date.now() - L.commentWindowMinutes * 60 * 1000) } } }),
    ]);
    if (total >= L.commentsPerPreview) throw new WbError("ลิงก์นี้มีความเห็นครบจำนวนสูงสุดแล้ว", 429);
    if (recent >= L.commentsPerWindow) throw new WbError("ส่งความเห็นถี่เกินไป กรุณารอสักครู่แล้วลองใหม่", 429);
  }
  const open = await tx.wbComment.count({ where: { organizationId: orgId, projectId, status: "OPEN" } });
  if (open >= L.openCommentsPerProject) throw new WbError("มีความเห็นที่ยังเปิดอยู่มากเกินไป", 429);
}

/** A reply always hangs under the top-level comment. */
async function resolveParent(tx: Tx | typeof prisma, orgId: string, where: Prisma.WbCommentWhereInput, parentId: unknown): Promise<string | null> {
  if (parentId === undefined || parentId === null || parentId === "") return null;
  if (typeof parentId !== "string") throw new WbError("ความเห็นที่ตอบกลับไม่ถูกต้อง", 400);
  const parent = await tx.wbComment.findFirst({ where: { ...where, id: parentId, organizationId: orgId }, select: { id: true, parentId: true } });
  if (!parent) throw new WbError("ไม่พบความเห็นที่ตอบกลับ", 400);
  return parent.parentId ?? parent.id;
}

/** A comment from the client's public page. Needs allowComments and an unlocked project. */
export async function addClientComment(resolved: ResolvedPreview, input: ClientCommentInput): Promise<CommentDto> {
  if (!isRecord(input)) throw new WbError("ข้อมูลไม่ถูกต้อง", 400);
  if (!resolved.preview.allowComments) throw new WbError("ลิงก์นี้ปิดการแสดงความคิดเห็น", 403);
  if (resolved.locked) throw new WbError(`${MSG_LOCKED} จึงส่งความเห็นเพิ่มไม่ได้`, 409);
  const body = requireText(input.body, L.commentBodyMax, true, "กรุณาพิมพ์ความเห็น", `ความเห็นต้องไม่เกิน ${L.commentBodyMax} ตัวอักษร`);
  const authorName = nameOf(input.authorName, "ชื่อผู้ส่ง");
  const pageId = typeof input.pageId === "string" ? input.pageId : "";
  const entry = resolved.snapshot.pages.find((p) => p.pageId === pageId);
  if (!entry) throw new WbError("ไม่พบหน้าที่ต้องการแสดงความเห็น", 400);
  const content = await loadPreviewPage(resolved, pageId);
  const componentId = typeof input.componentId === "string" ? input.componentId : null;
  const built = buildAnchor(entry, content ? (content.doc as unknown as Record<string, unknown>) : null, componentId);
  const { orgId, projectId, previewId } = { orgId: resolved.preview.organizationId, projectId: resolved.preview.projectId, previewId: resolved.preview.id };

  const row = await prisma.$transaction(async (tx) => {
    await lockKey(tx, "wb-comment:" + previewId);
    const live = await tx.wbPreview.findFirst({ where: { id: previewId, organizationId: orgId } });
    if (!live || live.revokedAt || expired(live)) throw new WbError(MSG_LINK_DEAD, 410);
    if (!live.allowComments) throw new WbError("ลิงก์นี้ปิดการแสดงความคิดเห็น", 403);
    const project = await tx.wbProject.findFirst({ where: { id: projectId, organizationId: orgId }, select: { lockedAt: true } });
    if (!project) throw new WbError("ไม่พบโปรเจกต์", 404);
    if (project.lockedAt !== null) throw new WbError(`${MSG_LOCKED} จึงส่งความเห็นเพิ่มไม่ได้`, 409);
    const parentId = await resolveParent(tx, orgId, { previewId }, input.parentId);
    await assertCommentRoom(tx, orgId, projectId, previewId);
    return tx.wbComment.create({
      data: {
        organizationId: orgId, projectId, previewId, pageId: entry.pageId, pageVersionId: entry.versionId,
        componentId: built.componentId, parentId, authorType: "CLIENT", authorName, authorUserId: null, body,
        anchor: JSON.stringify(built.anchor),
      },
    });
  });
  return toCommentDto(row);
}

export interface StaffActor {
  userId: string;
  userName: string;
}

/** A staff comment, or with onBehalfOf a client's words typed in by staff (authorType CLIENT, authorUserId = the staff user). */
export async function addStaffComment(orgId: string, actor: StaffActor, projectId: string, input: StaffCommentInput): Promise<CommentDto> {
  if (!isRecord(input)) throw new WbError("ข้อมูลไม่ถูกต้อง", 400);
  await loadProject(orgId, projectId);
  const body = requireText(input.body, L.commentBodyMax, true, "กรุณาพิมพ์ความเห็น", `ความเห็นต้องไม่เกิน ${L.commentBodyMax} ตัวอักษร`);
  const onBehalf = input.onBehalfOf === undefined || input.onBehalfOf === null || input.onBehalfOf === ""
    ? null
    : nameOf(input.onBehalfOf, "ชื่อลูกค้า");

  let pageId: string | null = null;
  if (input.pageId !== undefined && input.pageId !== null && input.pageId !== "") {
    if (typeof input.pageId !== "string") throw new WbError("รหัสหน้าไม่ถูกต้อง", 400);
    const page = await prisma.wbPage.findFirst({ where: { id: input.pageId, organizationId: orgId, projectId }, select: { id: true } });
    if (!page) throw new WbError("ไม่พบหน้านี้ในโปรเจกต์", 404);
    pageId = page.id;
  }

  let preview: PreviewRow | null = null;
  if (input.previewId !== undefined && input.previewId !== null && input.previewId !== "") {
    if (typeof input.previewId !== "string") throw new WbError("รหัสลิงก์ไม่ถูกต้อง", 400);
    preview = await prisma.wbPreview.findFirst({ where: { id: input.previewId, organizationId: orgId, projectId } });
    if (!preview) throw new WbError("ไม่พบลิงก์ตรวจงาน", 404);
  }

  // With a preview and a page, anchor to the frozen version the client saw.
  let entry: SnapshotPage | null = null;
  let doc: Record<string, unknown> | null = null;
  if (preview && pageId) {
    const snap = parseSnapshot(preview.snapshot);
    entry = snap ? snap.pages.find((p) => p.pageId === pageId) ?? null : null;
    if (snap && entry) {
      const resolved: ResolvedPreview = {
        preview: {
          id: preview.id, organizationId: orgId, projectId, label: preview.label, allowComments: preview.allowComments,
          expiresAt: preview.expiresAt ?? preview.createdAt, snapshotHash: snap.snapshotHash,
        },
        snapshot: snap, locked: false, decision: null,
      };
      const content = await loadPreviewPage(resolved, pageId);
      doc = content ? (content.doc as unknown as Record<string, unknown>) : null;
    }
  }
  const componentId = typeof input.componentId === "string" ? input.componentId : null;
  const built = entry
    ? buildAnchor(entry, doc, componentId)
    : {
      anchor: { pageId, versionId: null, componentId: componentId && NODE_ID_RE.test(componentId) ? componentId : null, nodeType: null, textPreview: null } as CommentAnchor,
      componentId: componentId && NODE_ID_RE.test(componentId) ? componentId : null,
    };

  const row = await prisma.$transaction(async (tx) => {
    await lockKey(tx, "wb-comment:" + (preview ? preview.id : projectId));
    const parentId = await resolveParent(tx, orgId, { projectId }, input.parentId);
    await assertCommentRoom(tx, orgId, projectId, preview ? preview.id : null);
    return tx.wbComment.create({
      data: {
        organizationId: orgId, projectId, previewId: preview ? preview.id : null, pageId, pageVersionId: entry ? entry.versionId : null,
        componentId: built.componentId, parentId, authorType: onBehalf ? "CLIENT" : "STAFF",
        authorName: onBehalf ?? (cleanText(actor.userName, false).slice(0, L.nameMax) || "ทีมงาน"),
        authorUserId: actor.userId, body, anchor: JSON.stringify(built.anchor),
      },
    });
  });
  return toCommentDto(row);
}

export async function listComments(orgId: string, projectId: string, status: CommentStatusFilter = "ALL"): Promise<CommentDto[]> {
  await loadProject(orgId, projectId);
  if (status !== "OPEN" && status !== "RESOLVED" && status !== "ALL") throw new WbError("สถานะความเห็นไม่ถูกต้อง", 400);
  const rows = await prisma.wbComment.findMany({
    where: { organizationId: orgId, projectId, ...(status === "ALL" ? {} : { status }) },
    orderBy: [{ createdAt: "asc" }],
    take: 2000,
  });
  return rows.map(toCommentDto);
}

export async function setCommentStatus(orgId: string, userId: string, commentId: string, status: CommentStatus): Promise<CommentDto> {
  if (status !== "OPEN" && status !== "RESOLVED") throw new WbError("สถานะความเห็นไม่ถูกต้อง", 400);
  const res = await prisma.wbComment.updateMany({
    where: { id: commentId, organizationId: orgId },
    data: status === "RESOLVED"
      ? { status, resolvedAt: new Date(), resolvedById: userId }
      : { status, resolvedAt: null, resolvedById: null },
  });
  if (res.count === 0) throw new WbError("ไม่พบความเห็น", 404);
  const fresh = await prisma.wbComment.findFirstOrThrow({ where: { id: commentId, organizationId: orgId } });
  return toCommentDto(fresh);
}

// ---------- approval ----------

export type ApprovalSource =
  | { kind: "client"; resolved: ResolvedPreview }
  | { kind: "staff"; orgId: string; userId: string; userName?: string; previewId: string; projectId?: string };

function normalizeApprovalInput(input: SubmitApprovalInput): { decision: "APPROVED" | "CHANGES_REQUESTED"; name: string; email: string | null; note: string | null; hash: string } {
  if (!isRecord(input)) throw new WbError("ข้อมูลไม่ถูกต้อง", 400);
  if (input.decision !== "APPROVED" && input.decision !== "CHANGES_REQUESTED") throw new WbError("การตัดสินใจไม่ถูกต้อง", 400);
  const name = nameOf(input.approverName, "ชื่อผู้อนุมัติ");
  let email: string | null = null;
  if (input.approverEmail !== undefined && input.approverEmail !== null && input.approverEmail !== "") {
    const e = cleanText(input.approverEmail, false);
    if (e.length > L.emailMax || !EMAIL_RE.test(e)) throw new WbError("อีเมลไม่ถูกต้อง", 400);
    email = e;
  }
  const note = optionalText(input.note, L.noteMax, true, `หมายเหตุต้องไม่เกิน ${L.noteMax} ตัวอักษร`);
  if (typeof input.snapshotHash !== "string" || !HASH_RE.test(input.snapshotHash)) throw new WbError("รหัสเวอร์ชันที่ตรวจไม่ถูกต้อง", 400);
  return { decision: input.decision, name, email, note, hash: input.snapshotHash };
}

/**
 * Records the client's decision on the newest active preview. APPROVED locks the project in the same transaction.
 * One transaction under an advisory lock per project, so two concurrent approvals produce exactly one lock.
 */
export async function submitApproval(
  source: ApprovalSource, input: SubmitApprovalInput, meta: { userAgent?: string | null } = {},
): Promise<{ approval: ApprovalDto; locked: boolean }> {
  const v = normalizeApprovalInput(input);
  const orgId = source.kind === "client" ? source.resolved.preview.organizationId : source.orgId;
  const previewId = source.kind === "client" ? source.resolved.preview.id : source.previewId;
  const pre = await prisma.wbPreview.findFirst({ where: { id: previewId, organizationId: orgId }, select: { projectId: true } });
  if (!pre || (source.kind === "staff" && source.projectId !== undefined && source.projectId !== pre.projectId)) {
    throw new WbError("ไม่พบลิงก์ตรวจงาน", 404);
  }
  const projectId = pre.projectId;

  let note = v.note;
  if (source.kind === "staff") {
    const who = cleanText(source.userName, false).slice(0, L.nameMax) || "ทีมงาน";
    note = `บันทึกแทนลูกค้าโดย ${who}${v.note ? ": " + v.note : ""}`;
  }
  const userAgent = typeof meta.userAgent === "string" && meta.userAgent ? meta.userAgent.replace(CTRL_ALL, " ").slice(0, L.userAgentMax) : null;

  const created = await prisma.$transaction(async (tx) => {
    await lockKey(tx, "wb-approval:" + projectId);
    const preview = await tx.wbPreview.findFirst({ where: { id: previewId, organizationId: orgId, projectId } });
    if (!preview || preview.revokedAt || expired(preview)) throw new WbError(MSG_LINK_DEAD, 409);
    const project = await tx.wbProject.findFirst({ where: { id: projectId, organizationId: orgId } });
    if (!project) throw new WbError("ไม่พบโปรเจกต์", 404);
    if (project.status === "ARCHIVED") throw new WbError("โปรเจกต์ถูกเก็บเข้าคลังแล้ว", 409);
    if (project.lockedAt !== null) throw new WbError(`${MSG_LOCKED} จึงบันทึกผลซ้ำไม่ได้`, 409);

    const newest = await tx.wbPreview.findFirst({
      where: { organizationId: orgId, projectId, revokedAt: null, expiresAt: { gt: new Date() } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: { id: true },
    });
    if (!newest || newest.id !== preview.id) throw new WbError("มีลิงก์ที่ใหม่กว่านี้แล้ว กรุณาเปิดลิงก์ล่าสุดเพื่อตรวจและอนุมัติ", 409);

    const snap = parseSnapshot(preview.snapshot);
    if (!snap) throw new WbError("ข้อมูลที่ส่งให้ลูกค้าตรวจเสียหาย กรุณาสร้างลิงก์ใหม่", 409);
    if (snap.snapshotHash !== v.hash) throw new WbError("เนื้อหาที่ตรวจไม่ตรงกับเวอร์ชันล่าสุด กรุณาเปิดลิงก์ใหม่อีกครั้ง", 409);

    const approval = await tx.wbApproval.create({
      data: {
        organizationId: orgId, projectId, previewId: preview.id, decision: v.decision, approverName: v.name,
        approverEmail: v.email, note, snapshot: preview.snapshot, snapshotHash: snap.snapshotHash, userAgent,
      },
    });
    if (v.decision === "APPROVED") {
      const res = await tx.wbProject.updateMany({
        where: { id: projectId, organizationId: orgId, lockedAt: null },
        data: { lockedAt: new Date(), approvedApprovalId: approval.id, status: "APPROVED", revision: { increment: 1 } },
      });
      if (res.count === 0) throw new WbError(`${MSG_LOCKED} จึงบันทึกผลซ้ำไม่ได้`, 409);
    }
    return approval;
  });
  return { approval: toApprovalDto(created), locked: v.decision === "APPROVED" };
}

export interface UnlockActor {
  userId: string;
  userName: string;
  isAdmin: boolean;
}

/** Admin or the project's creator only. Versions stay immutable; every active preview is revoked. */
export async function unlockProject(orgId: string, actor: UnlockActor, projectId: string, input: UnlockInput): Promise<ApprovalDto> {
  if (!isRecord(input)) throw new WbError("ข้อมูลไม่ถูกต้อง", 400);
  const project = await loadProject(orgId, projectId);
  if (!actor.isAdmin && project.createdById !== actor.userId) {
    throw new WbError("เฉพาะผู้ดูแลระบบหรือผู้สร้างโปรเจกต์เท่านั้นที่ปลดล็อกได้", 403);
  }
  if (typeof input.confirm !== "string" || input.confirm !== project.name) {
    throw new WbError("ชื่อโปรเจกต์ที่พิมพ์ยืนยันไม่ตรงกับชื่อจริง", 400);
  }
  const reason = requireText(input.reason, L.reasonMax, true, "กรุณาระบุเหตุผลในการปลดล็อก", `เหตุผลต้องไม่เกิน ${L.reasonMax} ตัวอักษร`);

  const row = await prisma.$transaction(async (tx) => {
    await lockKey(tx, "wb-approval:" + projectId);
    const fresh = await tx.wbProject.findFirst({ where: { id: projectId, organizationId: orgId } });
    if (!fresh) throw new WbError("ไม่พบโปรเจกต์", 404);
    if (fresh.lockedAt === null) throw new WbError("โปรเจกต์นี้ยังไม่ได้ล็อก", 409);
    const old = fresh.approvedApprovalId
      ? await tx.wbApproval.findFirst({ where: { id: fresh.approvedApprovalId, organizationId: orgId } })
      : null;
    const res = await tx.wbProject.updateMany({
      where: { id: projectId, organizationId: orgId, lockedAt: { not: null } },
      data: { lockedAt: null, approvedApprovalId: null, status: "IN_REVIEW", revision: { increment: 1 } },
    });
    if (res.count === 0) throw new WbError("โปรเจกต์นี้ยังไม่ได้ล็อก", 409);
    await tx.wbPreview.updateMany({ where: { organizationId: orgId, projectId, revokedAt: null }, data: { revokedAt: new Date() } });
    return tx.wbApproval.create({
      data: {
        organizationId: orgId, projectId, previewId: null, decision: "UNLOCKED",
        approverName: cleanText(actor.userName, false).slice(0, L.nameMax) || "ทีมงาน",
        note: reason, snapshot: old ? old.snapshot : "{}", snapshotHash: old ? old.snapshotHash : "",
      },
    });
  });
  return toApprovalDto(row);
}

export async function listApprovals(orgId: string, projectId: string): Promise<ApprovalDto[]> {
  await loadProject(orgId, projectId);
  const rows = await prisma.wbApproval.findMany({
    where: { organizationId: orgId, projectId },
    orderBy: [{ createdAt: "desc" }],
    take: 200,
    select: { id: true, organizationId: true, projectId: true, previewId: true, decision: true, approverName: true, approverEmail: true, note: true, snapshotHash: true, userAgent: true, createdAt: true },
  });
  return rows.map((r) => toApprovalDto({ ...r, snapshot: "" }));
}

// ---------- overview ----------

/** Projects that have a preview, a comment or an approval, newest activity first. Five queries however many projects there are. */
export async function listReviewOverview(orgId: string): Promise<ReviewOverviewRow[]> {
  const [previews, groups, approvals] = await Promise.all([
    prisma.wbPreview.findMany({
      where: { organizationId: orgId }, orderBy: [{ createdAt: "desc" }], take: 3000,
      select: { id: true, projectId: true, label: true, expiresAt: true, revokedAt: true, viewCount: true, lastViewedAt: true, createdAt: true },
    }),
    prisma.wbComment.groupBy({ by: ["projectId", "status"], where: { organizationId: orgId }, _count: { _all: true }, _max: { createdAt: true } }),
    prisma.wbApproval.findMany({
      where: { organizationId: orgId }, orderBy: [{ createdAt: "desc" }], take: 3000,
      select: { projectId: true, decision: true, approverName: true, createdAt: true },
    }),
  ]);

  interface Acc {
    activity: number;
    activePreview: ReviewOverviewRow["activePreview"];
    open: number;
    lastDecision: ReviewOverviewRow["lastDecision"];
  }
  const byProject: Record<string, Acc> = {};
  const touch = (projectId: string, at: Date): Acc => {
    const a = byProject[projectId] || (byProject[projectId] = { activity: 0, activePreview: null, open: 0, lastDecision: null });
    if (at.getTime() > a.activity) a.activity = at.getTime();
    return a;
  };
  const now = Date.now();
  for (const p of previews) {
    const a = touch(p.projectId, p.createdAt);
    if (!a.activePreview && !p.revokedAt && p.expiresAt && p.expiresAt.getTime() > now) {
      a.activePreview = {
        id: p.id, label: p.label, expiresAt: p.expiresAt.toISOString(), viewCount: p.viewCount,
        lastViewedAt: p.lastViewedAt ? p.lastViewedAt.toISOString() : null,
      };
    }
  }
  for (const g of groups) {
    const a = touch(g.projectId, g._max.createdAt ?? new Date(0));
    if (g.status === "OPEN") a.open += g._count._all;
  }
  for (const r of approvals) {
    const a = touch(r.projectId, r.createdAt);
    if (!a.lastDecision) a.lastDecision = { decision: r.decision as ApprovalDecision, approverName: r.approverName, createdAt: r.createdAt.toISOString() };
  }

  const top = Object.keys(byProject)
    .sort((x, y) => byProject[y].activity - byProject[x].activity)
    .slice(0, L.overviewMax);
  if (top.length === 0) return [];
  const projects = await prisma.wbProject.findMany({ where: { organizationId: orgId, id: { in: top } } });
  const names = await customerNames(orgId, projects.map((p) => p.customerId));
  const byId: Record<string, ProjectRow> = {};
  for (const p of projects) byId[p.id] = p;

  const out: ReviewOverviewRow[] = [];
  for (const id of top) {
    const p = byId[id];
    if (!p) continue;
    const a = byProject[id];
    out.push({
      projectId: p.id, projectName: p.name, customerName: names.get(p.customerId) ?? "", status: p.status,
      locked: p.lockedAt !== null, activePreview: a.activePreview, openComments: a.open, lastDecision: a.lastDecision,
      lastActivityAt: new Date(a.activity).toISOString(),
    });
  }
  return out;
}
