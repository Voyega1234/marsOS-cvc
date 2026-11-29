/**
 * Website pages: storage of the component tree, its revision, SEO fields and version history.
 * Every function takes the organization id first and filters by it.
 * No import from @/lib/auth, so tests can call it directly.
 */
import { randomBytes } from "crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { WbError, readJson } from "./util";
import { syncProjectStage } from "./project-stage";
import {
  MAX_BODY_BYTES, PAGE_STATUSES, PAGE_TITLE_MAX, PAGE_TYPES, SEO_LIMITS, SLUG_MAX, VERSION_REASONS,
  type ApplyPatchInput, type ApplyPatchOutput, type CreatePageInput, type PageDto, type PageStatus,
  type PageType, type PageVersionDto, type PageVersionWithDoc, type PageWithDoc, type ReplaceTreeInput,
  type ReplaceTreeOutput, type SaveVersionInput, type SeoInput, type UpdatePageMetaInput, type VersionReason,
} from "./pages-types";
import { applyPatch } from "./tree/patch";
import type { PatchActor } from "./tree/patch-types";
import { collectDocumentIds } from "./tree/ids";
import { validateDocument } from "./tree/validate-tree";
import { TREE_LIMITS, type TreeIssue, type WbDocument } from "./tree/types";

/** A WbError that carries extra fields the route returns next to the message (issues, revision, ...). */
export class PageError extends WbError {
  extra: Record<string, unknown>;
  constructor(message: string, status: number, extra: Record<string, unknown> = {}) {
    super(message, status);
    this.extra = extra;
  }
}

/** Status and JSON body for a PageError; null for any other error (the route falls back to serverError). */
export function pageErrorBody(e: unknown): { status: number; body: Record<string, unknown> } | null {
  if (!(e instanceof PageError)) return null;
  return { status: e.status, body: { error: e.message, ...e.extra } };
}

/** Reads a JSON request body (an empty body is {} only with allowEmpty). More than 2 MB is 413, anything that is not a JSON object is 400. */
export async function readPageBody(req: Request, opts: { allowEmpty?: boolean } = {}): Promise<Record<string, unknown>> {
  const tooBig = () => new WbError("ข้อมูลที่ส่งมาใหญ่เกิน 2 MB", 413);
  const declared = Number(req.headers.get("content-length") || "0");
  if (declared > MAX_BODY_BYTES) throw tooBig();
  const text = await req.text();
  if (Buffer.byteLength(text, "utf8") > MAX_BODY_BYTES) throw tooBig();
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

type PageRow = Awaited<ReturnType<typeof prisma.wbPage.findFirstOrThrow>>;
type VersionRow = Awaited<ReturnType<typeof prisma.wbPageVersion.findFirstOrThrow>>;
type ProjectRow = Awaited<ReturnType<typeof prisma.wbProject.findFirstOrThrow>>;
type Tx = Prisma.TransactionClient;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isUniqueViolation = (e: unknown) => (e as { code?: unknown } | null)?.code === "P2002";
const SLUG_CHARS = new RegExp("^[\\p{L}\\p{N}\\p{M}-]+$", "u");
const ASSET_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const LOCKED_MESSAGE = "โปรเจกต์ถูกล็อกหลังลูกค้าอนุมัติแล้ว จึงแก้ไขหน้าไม่ได้";
const SLUG_TAKEN_MESSAGE = "มีหน้าที่ใช้ slug นี้อยู่แล้วในโปรเจกต์นี้ กรุณาใช้ slug อื่น";
const MAX_BULK_PAGES = 100;
const MAX_SETTINGS_BYTES = 64 * 1024;

function newPageId(): string {
  return "c" + randomBytes(12).toString("hex");
}

// ---------- normalisation ----------

export function normalizeSlug(raw: unknown): string {
  if (typeof raw !== "string") throw new WbError("กรุณาระบุ slug ของหน้า", 400);
  const s = raw.normalize("NFC").trim().toLowerCase().replace(/\s+/g, "-");
  if (s.length < 1 || s.length > SLUG_MAX) throw new WbError(`slug ต้องยาว 1-${SLUG_MAX} ตัวอักษร`, 400);
  if (!SLUG_CHARS.test(s)) throw new WbError("slug ใช้ได้เฉพาะตัวอักษร ตัวเลข และเครื่องหมาย - เท่านั้น", 400);
  return s;
}

function normalizeTitle(raw: unknown): string {
  const t = typeof raw === "string" ? raw.normalize("NFC").trim() : "";
  if (!t) throw new WbError("กรุณาระบุชื่อหน้า", 400);
  if (t.length > PAGE_TITLE_MAX) throw new WbError(`ชื่อหน้ายาวเกิน ${PAGE_TITLE_MAX} ตัวอักษร`, 400);
  return t;
}

function normalizePageType(raw: unknown): PageType {
  if (raw === undefined || raw === null) return "PAGE";
  if ((PAGE_TYPES as readonly unknown[]).includes(raw)) return raw as PageType;
  throw new WbError("ประเภทหน้าไม่ถูกต้อง", 400);
}

const EMPTY_SEO: SeoInput = { title: "", metadesc: "", focuskw: "" };

/** Strict: throws a Thai 400 on any bad field. `base` is merged under the input. */
function normalizeSeo(raw: unknown, base: SeoInput = EMPTY_SEO): SeoInput {
  if (raw === undefined || raw === null) return { ...base };
  if (!isRecord(raw)) throw new WbError("ข้อมูล SEO ไม่ถูกต้อง", 400);
  const out: SeoInput = { ...base };
  const text = (key: "title" | "metadesc" | "focuskw", label: string) => {
    const v = raw[key];
    if (v === undefined) return;
    if (typeof v !== "string") throw new WbError(`${label} ต้องเป็นข้อความ`, 400);
    if (v.length > SEO_LIMITS[key]) throw new WbError(`${label} ยาวเกิน ${SEO_LIMITS[key]} ตัวอักษร`, 400);
    out[key] = v;
  };
  text("title", "SEO title");
  text("metadesc", "Meta description");
  text("focuskw", "Focus keyword");
  if (raw.noindex !== undefined) {
    if (typeof raw.noindex !== "boolean") throw new WbError("noindex ต้องเป็นจริงหรือเท็จ", 400);
    out.noindex = raw.noindex;
  }
  if (raw.canonical !== undefined) {
    if (raw.canonical === "" || raw.canonical === null) delete out.canonical;
    else {
      let ok = false;
      if (typeof raw.canonical === "string" && raw.canonical.length <= 2000) {
        try {
          const u = new URL(raw.canonical);
          ok = u.protocol === "http:" || u.protocol === "https:";
        } catch {
          ok = false;
        }
      }
      if (!ok) throw new WbError("Canonical ต้องเป็น URL เต็มที่ขึ้นต้นด้วย http:// หรือ https://", 400);
      out.canonical = raw.canonical as string;
    }
  }
  if (raw.ogImageAssetId !== undefined) {
    if (raw.ogImageAssetId === "" || raw.ogImageAssetId === null) delete out.ogImageAssetId;
    else if (typeof raw.ogImageAssetId !== "string" || !ASSET_ID_RE.test(raw.ogImageAssetId)) {
      throw new WbError("รหัสรูป Open Graph ไม่ถูกต้อง", 400);
    } else out.ogImageAssetId = raw.ogImageAssetId;
  }
  return out;
}

/** Lenient read of a stored seo column. */
function readSeo(rawText: string): SeoInput {
  const v = readJson<unknown>(rawText, {});
  try {
    return normalizeSeo(v);
  } catch {
    return { ...EMPTY_SEO };
  }
}

function normalizeSettings(raw: unknown): Record<string, unknown> {
  if (!isRecord(raw)) throw new WbError("การตั้งค่าหน้าไม่ถูกต้อง", 400);
  if (Buffer.byteLength(JSON.stringify(raw), "utf8") > MAX_SETTINGS_BYTES) throw new WbError("การตั้งค่าหน้ามีขนาดใหญ่เกินไป", 413);
  return raw;
}

// ---------- documents ----------

function documentSlug(slug: string): string {
  return slug.replace(/[^a-z0-9-]/g, "").slice(0, 80) || "page";
}

function buildEmptyDoc(pageId: string, title: string, slug: string): WbDocument {
  const v = validateDocument({
    schemaVersion: 1, pageId, kind: "page", revision: 0, roots: [], nodes: {},
    settings: { title, slug: documentSlug(slug), template: "elementor_canvas", hideTitle: true },
  });
  if (!v.doc || !v.ok) throw new Error("empty document failed to validate");
  return v.doc;
}

function issuesError(issues: TreeIssue[], message = "โครงสร้างหน้าไม่ถูกต้อง"): PageError {
  return new PageError(message, 422, { issues });
}

/** Validates an incoming document and pins pageId and revision to the row. Warnings are returned. */
function checkDocument(input: unknown, pageId: string, revision: number, requireSamePageId: boolean): { doc: WbDocument; issues: TreeIssue[] } {
  if (!isRecord(input)) throw issuesError([{ code: "E-001", path: "$", severity: "error" }]);
  if (requireSamePageId && input.pageId !== pageId) {
    throw issuesError([{ code: "E-001", path: "pageId", severity: "error" }], "pageId ในโครงสร้างต้องตรงกับหน้านี้");
  }
  const v = validateDocument({ ...input, pageId, revision });
  if (!v.doc || !v.ok) throw issuesError(v.issues);
  return { doc: { ...v.doc, pageId, revision }, issues: v.issues.filter((i) => i.severity === "warning") };
}

/** Serialises a tree and refuses one over the size limit. */
function serializeTree(doc: WbDocument): string {
  const text = JSON.stringify(doc);
  if (Buffer.byteLength(text, "utf8") > TREE_LIMITS.maxDocumentBytes) throw new WbError("โครงสร้างหน้าใหญ่เกินกำหนด", 413);
  return text;
}

/** Stored tree as a document; pageId and revision always follow the row. An unusable value gives an empty page. */
function readDoc(row: Pick<PageRow, "id" | "title" | "slug" | "tree" | "revision">): WbDocument {
  const raw = readJson<unknown>(row.tree, null);
  if (isRecord(raw) && isRecord(raw.nodes) && Array.isArray(raw.roots)) {
    return { ...(raw as unknown as WbDocument), pageId: row.id, revision: row.revision };
  }
  return { ...buildEmptyDoc(row.id, row.title.slice(0, PAGE_TITLE_MAX), row.slug), revision: row.revision };
}

// ---------- DTO ----------

function toPageDto(r: PageRow): PageDto {
  return {
    id: r.id,
    projectId: r.projectId,
    title: r.title,
    slug: r.slug,
    pageType: (PAGE_TYPES as readonly string[]).includes(r.pageType) ? (r.pageType as PageType) : "PAGE",
    sortOrder: r.sortOrder,
    isHome: r.isHome,
    status: (PAGE_STATUSES as readonly string[]).includes(r.status) ? (r.status as PageStatus) : "DRAFT",
    seo: readSeo(r.seo),
    settings: readJson<Record<string, unknown>>(r.settings, {}),
    revision: r.revision,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

function toVersionDto(r: VersionRow): PageVersionDto {
  return {
    id: r.id,
    pageId: r.pageId,
    versionNo: r.versionNo,
    label: r.label,
    reason: r.reason,
    treeHash: r.treeHash,
    immutable: r.immutable,
    createdById: r.createdById,
    createdAt: r.createdAt.toISOString(),
  };
}

// ---------- loading and guards ----------

async function loadProject(orgId: string, projectId: string): Promise<ProjectRow> {
  const p = await prisma.wbProject.findFirst({ where: { id: projectId, organizationId: orgId } });
  if (!p) throw new WbError("ไม่พบโปรเจกต์", 404);
  return p;
}

function assertEditable(p: ProjectRow): void {
  if (p.lockedAt !== null || p.status === "ARCHIVED") throw new WbError(LOCKED_MESSAGE, 409);
}

async function loadPage(orgId: string, pageId: string): Promise<PageRow> {
  const r = await prisma.wbPage.findFirst({ where: { id: pageId, organizationId: orgId } });
  if (!r) throw new WbError("ไม่พบหน้า", 404);
  return r;
}

async function loadEditable(orgId: string, pageId: string): Promise<PageRow> {
  const row = await loadPage(orgId, pageId);
  assertEditable(await loadProject(orgId, row.projectId));
  return row;
}

function assertBaseRevision(base: unknown, row: PageRow): number {
  if (typeof base !== "number" || !Number.isInteger(base) || base < 0) throw new WbError("baseRevision ไม่ถูกต้อง", 400);
  if (base !== row.revision) {
    throw new PageError("หน้านี้ถูกแก้ไขไปแล้ว กรุณาโหลดใหม่ก่อนบันทึก", 409, { code: "E-CONFLICT", revision: row.revision });
  }
  return base;
}

async function slugInUse(db: Tx | typeof prisma, orgId: string, projectId: string, pageType: string, slug: string, exceptId?: string): Promise<boolean> {
  const hit = await db.wbPage.findFirst({
    where: { organizationId: orgId, projectId, pageType, slug, ...(exceptId ? { id: { not: exceptId } } : {}) },
    select: { id: true },
  });
  return hit !== null;
}

async function clearHome(tx: Tx, orgId: string, projectId: string, exceptIds: string[]): Promise<void> {
  await tx.wbPage.updateMany({
    where: { organizationId: orgId, projectId, isHome: true, ...(exceptIds.length ? { id: { notIn: exceptIds } } : {}) },
    data: { isHome: false },
  });
}

// ---------- reads ----------

export async function listPages(orgId: string, projectId: string): Promise<PageDto[]> {
  await loadProject(orgId, projectId);
  const rows = await prisma.wbPage.findMany({
    where: { organizationId: orgId, projectId },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
  });
  return rows.map(toPageDto);
}

export async function getPage(orgId: string, pageId: string): Promise<PageWithDoc | null> {
  const row = await prisma.wbPage.findFirst({ where: { id: pageId, organizationId: orgId } });
  if (!row) return null;
  const page = toPageDto(row);
  return { page, doc: readDoc(row), seo: page.seo };
}

// ---------- create ----------

interface PreparedPage {
  id: string;
  title: string;
  slug: string;
  pageType: PageType;
  isHome: boolean;
  tree: string;
  seo: string;
}

function preparePage(input: CreatePageInput): PreparedPage {
  if (!isRecord(input)) throw new WbError("ข้อมูลหน้าไม่ถูกต้อง", 400);
  const id = newPageId();
  const title = normalizeTitle(input.title);
  const slug = normalizeSlug(input.slug);
  const pageType = normalizePageType(input.pageType);
  if (input.isHome !== undefined && typeof input.isHome !== "boolean") throw new WbError("isHome ต้องเป็นจริงหรือเท็จ", 400);
  const seo = normalizeSeo(input.seo);
  const doc = input.doc === undefined || input.doc === null
    ? buildEmptyDoc(id, title, slug)
    : checkDocument(input.doc, id, 0, false).doc;
  return { id, title, slug, pageType, isHome: input.isHome === true, tree: serializeTree(doc), seo: JSON.stringify(seo) };
}

export async function createPage(orgId: string, userId: string, projectId: string, input: CreatePageInput): Promise<PageDto> {
  assertEditable(await loadProject(orgId, projectId));
  const p = preparePage(input);
  if (await slugInUse(prisma, orgId, projectId, p.pageType, p.slug)) throw new WbError(SLUG_TAKEN_MESSAGE, 409);
  try {
    const row = await prisma.$transaction(async (tx) => {
      if (p.isHome) await clearHome(tx, orgId, projectId, []);
      const max = await tx.wbPage.aggregate({ where: { organizationId: orgId, projectId }, _max: { sortOrder: true } });
      return tx.wbPage.create({
        data: {
          id: p.id, organizationId: orgId, projectId, title: p.title, slug: p.slug, pageType: p.pageType,
          sortOrder: (max._max.sortOrder ?? -1) + 1, isHome: p.isHome, tree: p.tree, seo: p.seo, revision: 0, updatedById: userId,
        },
      });
    });
    await syncProjectStage(orgId, projectId);
    return toPageDto(row);
  } catch (e) {
    if (isUniqueViolation(e)) throw new WbError(SLUG_TAKEN_MESSAGE, 409);
    throw e;
  }
}

export async function createPagesBulk(
  orgId: string, userId: string, projectId: string, pages: CreatePageInput[], opts: { mode: "append" | "replace" },
): Promise<PageDto[]> {
  assertEditable(await loadProject(orgId, projectId));
  if (!Array.isArray(pages) || pages.length < 1) throw new WbError("ไม่มีหน้าให้สร้าง", 400);
  if (pages.length > MAX_BULK_PAGES) throw new WbError(`สร้างได้ครั้งละไม่เกิน ${MAX_BULK_PAGES} หน้า`, 400);
  if (opts.mode !== "append" && opts.mode !== "replace") throw new WbError("โหมดการสร้างหน้าไม่ถูกต้อง", 400);
  const prepared = pages.map(preparePage);
  const keys = new Set<string>();
  for (const p of prepared) {
    const key = p.pageType + "/" + p.slug;
    if (keys.has(key)) throw new WbError(`slug "${p.slug}" ซ้ำกันในรายการที่ส่งมา`, 409);
    keys.add(key);
  }
  if (prepared.filter((p) => p.isHome).length > 1) throw new WbError("กำหนดหน้าแรกได้เพียงหน้าเดียว", 400);
  try {
    const rows = await prisma.$transaction(async (tx) => {
      let base = 0;
      if (opts.mode === "replace") {
        const old = await tx.wbPage.findMany({ where: { organizationId: orgId, projectId }, select: { id: true } });
        const oldIds = old.map((o) => o.id);
        if (oldIds.length) {
          await tx.wbPageVersion.deleteMany({ where: { organizationId: orgId, pageId: { in: oldIds } } });
          await tx.wbPage.deleteMany({ where: { organizationId: orgId, id: { in: oldIds } } });
        }
      } else {
        const existing = await tx.wbPage.findMany({ where: { organizationId: orgId, projectId }, select: { slug: true, pageType: true } });
        const taken = new Set(existing.map((x) => x.pageType + "/" + x.slug));
        const clash = prepared.find((p) => taken.has(p.pageType + "/" + p.slug));
        if (clash) throw new WbError(`มีหน้าที่ใช้ slug "${clash.slug}" อยู่แล้วในโปรเจกต์นี้`, 409);
        const max = await tx.wbPage.aggregate({ where: { organizationId: orgId, projectId }, _max: { sortOrder: true } });
        base = (max._max.sortOrder ?? -1) + 1;
        if (prepared.some((p) => p.isHome)) await clearHome(tx, orgId, projectId, []);
      }
      await tx.wbPage.createMany({
        data: prepared.map((p, i) => ({
          id: p.id, organizationId: orgId, projectId, title: p.title, slug: p.slug, pageType: p.pageType,
          sortOrder: base + i, isHome: p.isHome, tree: p.tree, seo: p.seo, revision: 0, updatedById: userId,
        })),
      });
      return tx.wbPage.findMany({
        where: { organizationId: orgId, projectId, id: { in: prepared.map((p) => p.id) } },
        orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
      });
    });
    await syncProjectStage(orgId, projectId);
    return rows.map(toPageDto);
  } catch (e) {
    if (isUniqueViolation(e)) throw new WbError(SLUG_TAKEN_MESSAGE, 409);
    throw e;
  }
}

// ---------- meta, delete ----------

export async function updatePageMeta(orgId: string, pageId: string, input: UpdatePageMetaInput): Promise<PageDto> {
  const row = await loadEditable(orgId, pageId);
  if (!isRecord(input)) throw new WbError("ข้อมูลหน้าไม่ถูกต้อง", 400);
  const data: Prisma.WbPageUpdateManyMutationInput = {};
  if (input.title !== undefined) data.title = normalizeTitle(input.title);
  let slug = row.slug;
  if (input.slug !== undefined) {
    slug = normalizeSlug(input.slug);
    data.slug = slug;
    if (slug !== row.slug && (await slugInUse(prisma, orgId, row.projectId, row.pageType, slug, row.id))) {
      throw new WbError(SLUG_TAKEN_MESSAGE, 409);
    }
  }
  if (input.isHome !== undefined) {
    if (typeof input.isHome !== "boolean") throw new WbError("isHome ต้องเป็นจริงหรือเท็จ", 400);
    data.isHome = input.isHome;
  }
  if (input.sortOrder !== undefined) {
    if (typeof input.sortOrder !== "number" || !Number.isInteger(input.sortOrder) || input.sortOrder < 0 || input.sortOrder > 100000) {
      throw new WbError("ลำดับหน้าไม่ถูกต้อง", 400);
    }
    data.sortOrder = input.sortOrder;
  }
  if (input.status !== undefined) {
    if (!(PAGE_STATUSES as readonly unknown[]).includes(input.status)) throw new WbError("สถานะหน้าไม่ถูกต้อง", 400);
    data.status = input.status as PageStatus;
  }
  if (input.seo !== undefined) data.seo = JSON.stringify(normalizeSeo(input.seo, readSeo(row.seo)));
  if (input.settings !== undefined) data.settings = JSON.stringify(normalizeSettings(input.settings));
  try {
    const updated = await prisma.$transaction(async (tx) => {
      if (input.isHome === true) await clearHome(tx, orgId, row.projectId, [row.id]);
      await tx.wbPage.updateMany({ where: { id: row.id, organizationId: orgId }, data });
      return tx.wbPage.findFirstOrThrow({ where: { id: row.id, organizationId: orgId } });
    });
    return toPageDto(updated);
  } catch (e) {
    if (isUniqueViolation(e)) throw new WbError(SLUG_TAKEN_MESSAGE, 409);
    throw e;
  }
}

export async function deletePage(orgId: string, pageId: string): Promise<void> {
  const row = await loadEditable(orgId, pageId);
  await prisma.$transaction(async (tx) => {
    await tx.wbPageVersion.deleteMany({ where: { organizationId: orgId, pageId: row.id } });
    await tx.wbPage.deleteMany({ where: { organizationId: orgId, id: row.id } });
  });
  await syncProjectStage(orgId, row.projectId);
}

// ---------- tree writes ----------

/** Writes a new tree if the row is still at `row.revision`; otherwise 409. */
async function writeTree(orgId: string, userId: string, row: PageRow, doc: WbDocument, extra: { seo?: string; settings?: string } = {}): Promise<void> {
  const res = await prisma.wbPage.updateMany({
    where: { id: row.id, organizationId: orgId, revision: row.revision },
    data: { tree: serializeTree(doc), revision: row.revision + 1, updatedById: userId, ...extra },
  });
  if (res.count === 0) {
    const now = await prisma.wbPage.findFirst({ where: { id: row.id, organizationId: orgId }, select: { revision: true } });
    throw new PageError("หน้านี้ถูกแก้ไขไปแล้ว กรุณาโหลดใหม่ก่อนบันทึก", 409, { code: "E-CONFLICT", revision: now ? now.revision : null });
  }
}

export async function applyPagePatch(orgId: string, userId: string, pageId: string, input: ApplyPatchInput): Promise<ApplyPatchOutput> {
  const row = await loadEditable(orgId, pageId);
  if (!isRecord(input) || !isRecord(input.patch)) throw new WbError("รูปแบบ patch ไม่ถูกต้อง", 400);
  assertBaseRevision(input.baseRevision, row);
  const origin = input.patch.origin;
  if (origin !== "editor" && origin !== "ai" && origin !== "import") throw new WbError("แหล่งที่มาของ patch ไม่ถูกต้อง", 400);
  const current = readDoc(row);
  const result = applyPatch(
    current,
    { ...input.patch, baseRevision: input.baseRevision },
    { actor: origin as PatchActor, takenIds: collectDocumentIds(current.nodes) },
  );
  if (!result.ok) {
    throw new PageError(
      result.status === 409 ? "patch ขัดแย้งกับเวอร์ชันปัจจุบันของหน้า" : "patch ไม่ผ่านการตรวจสอบ",
      result.status,
      { code: result.code, revision: result.revision, issues: result.issues, hashes: result.hashes, missing: result.missing },
    );
  }
  const doc: WbDocument = { ...result.doc, pageId: row.id, revision: row.revision + 1 };
  await writeTree(orgId, userId, row, doc);
  return { doc, revision: row.revision + 1, idMap: result.idMap, changed: result.changed, removed: result.removed, hashes: result.hashes, issues: result.issues };
}

export async function replacePageTree(orgId: string, userId: string, pageId: string, input: ReplaceTreeInput): Promise<ReplaceTreeOutput> {
  const row = await loadEditable(orgId, pageId);
  if (!isRecord(input)) throw new WbError("ข้อมูลไม่ถูกต้อง", 400);
  assertBaseRevision(input.baseRevision, row);
  const { doc, issues } = checkDocument(input.doc, row.id, row.revision + 1, true);
  await writeTree(orgId, userId, row, doc);
  return { doc, revision: row.revision + 1, issues };
}

// ---------- versions ----------

function treeHashOf(row: Pick<PageRow, "id" | "title" | "slug" | "tree" | "revision">): string {
  return readDoc(row).treeHash;
}

async function createVersion(
  tx: Tx, orgId: string, userId: string, row: PageRow, label: string | null, reason: VersionReason,
): Promise<VersionRow> {
  const last = await tx.wbPageVersion.aggregate({ where: { organizationId: orgId, pageId: row.id }, _max: { versionNo: true } });
  return tx.wbPageVersion.create({
    data: {
      organizationId: orgId, projectId: row.projectId, pageId: row.id, versionNo: (last._max.versionNo ?? 0) + 1,
      label, reason, tree: row.tree, seo: row.seo, settings: row.settings, treeHash: treeHashOf(row), createdById: userId,
    },
  });
}

export async function saveVersion(orgId: string, userId: string, pageId: string, input: SaveVersionInput = {}): Promise<PageVersionDto> {
  const row = await loadEditable(orgId, pageId);
  const label = typeof input.label === "string" && input.label.trim() ? input.label.trim().slice(0, 120) : null;
  const reason: VersionReason = (VERSION_REASONS as readonly unknown[]).includes(input.reason) ? (input.reason as VersionReason) : "MANUAL";
  try {
    const v = await prisma.$transaction((tx) => createVersion(tx, orgId, userId, row, label, reason));
    return toVersionDto(v);
  } catch (e) {
    if (isUniqueViolation(e)) throw new WbError("กำลังบันทึกเวอร์ชันซ้อนกัน กรุณาลองใหม่อีกครั้ง", 409);
    throw e;
  }
}

export async function listVersions(orgId: string, pageId: string): Promise<PageVersionDto[]> {
  await loadPage(orgId, pageId);
  const rows = await prisma.wbPageVersion.findMany({
    where: { organizationId: orgId, pageId },
    orderBy: [{ versionNo: "desc" }],
    take: 500,
    select: {
      id: true, organizationId: true, projectId: true, pageId: true, versionNo: true, label: true, reason: true,
      seo: true, settings: true, treeHash: true, immutable: true, createdById: true, createdAt: true,
    },
  });
  return rows.map((r) => toVersionDto({ ...r, tree: "" }));
}

export async function getVersion(orgId: string, pageId: string, versionId: string): Promise<PageVersionWithDoc | null> {
  const page = await prisma.wbPage.findFirst({ where: { id: pageId, organizationId: orgId } });
  if (!page) return null;
  const v = await prisma.wbPageVersion.findFirst({ where: { id: versionId, pageId, organizationId: orgId } });
  if (!v) return null;
  return {
    version: toVersionDto(v),
    doc: readDoc({ id: page.id, title: page.title, slug: page.slug, tree: v.tree, revision: page.revision }),
    seo: readSeo(v.seo),
    settings: readJson<Record<string, unknown>>(v.settings, {}),
  };
}

/** Saves the current state as a version, then replaces tree, seo and settings with the chosen version. */
export async function restoreVersion(orgId: string, userId: string, pageId: string, versionId: string): Promise<PageWithDoc> {
  const row = await loadEditable(orgId, pageId);
  const v = await prisma.wbPageVersion.findFirst({ where: { id: versionId, pageId: row.id, organizationId: orgId } });
  if (!v) throw new WbError("ไม่พบเวอร์ชัน", 404);
  const nextRevision = row.revision + 1;
  const restored: WbDocument = {
    ...readDoc({ id: row.id, title: row.title, slug: row.slug, tree: v.tree, revision: nextRevision }),
    pageId: row.id, revision: nextRevision,
  };
  const treeText = serializeTree(restored);
  try {
    await prisma.$transaction(async (tx) => {
      await createVersion(tx, orgId, userId, row, `ก่อนกู้คืนเวอร์ชัน ${v.versionNo}`, "RESTORE");
      const res = await tx.wbPage.updateMany({
        where: { id: row.id, organizationId: orgId, revision: row.revision },
        data: { tree: treeText, seo: v.seo, settings: v.settings, revision: nextRevision, updatedById: userId },
      });
      if (res.count === 0) throw new PageError("หน้านี้ถูกแก้ไขไปแล้ว กรุณาโหลดใหม่ก่อนบันทึก", 409, { code: "E-CONFLICT" });
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new WbError("กำลังบันทึกเวอร์ชันซ้อนกัน กรุณาลองใหม่อีกครั้ง", 409);
    throw e;
  }
  const fresh = await getPage(orgId, row.id);
  if (!fresh) throw new WbError("ไม่พบหน้า", 404);
  return fresh;
}
