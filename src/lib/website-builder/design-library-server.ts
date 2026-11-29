/**
 * Design Library: DB functions (list, detail, create, update, import, verify).
 * Imports nothing from @/lib/auth, so tests and scripts need no session. Every query filters by organizationId.
 *
 * The Markdown of an item is untrusted reference data: stored byte for byte, never rendered as HTML, never followed,
 * never logged.
 */
import { prisma } from "@/lib/prisma";
import { buildPreview, parseDesignMd, tokenStatusOf } from "./design-md";
import {
  DESIGN_IMPORT_LIMITS,
  type DesignImportItem,
  type DesignImportItemResult,
  type DesignImportResult,
  type DesignLibraryCard,
  type DesignLibraryDetail,
  type DesignLibraryListQuery,
  type DesignLibraryListResult,
  type DesignLibrarySource,
  type DesignPreview,
  type DesignTheme,
  type DesignTokenStatus,
  type DesignTokens,
  type DesignVerifyResult,
  type DesignVerifyRow,
} from "./design-library-types";
import { WbError, readJson, str, strOrNull } from "./util";
import { sha256Hex } from "./zip-read";

export const REFERO_USAGE_NOTES = "นำเข้าจาก Refero Styles ใช้เป็นข้อมูลอ้างอิงภายในเท่านั้น ห้ามเผยแพร่ต่อ";
export const USAGE_RIGHTS = ["unknown", "own", "licensed", "reference-only"] as const;
const THEMES = ["light", "dark", "mixed"] as const;
const SORTS = ["trending", "popular", "newest"] as const;
const STOP_WORDS = new Set(["like", "style", "styles", "a", "the", "and", "&", "with", "for"]);
const MAX_SEARCH_WORDS = 6;
const SHA_RE = /^[0-9a-f]{64}$/;
export const STYLE_ID_RE = /^[A-Za-z0-9_-]{1,80}$/;

const encoder = new TextEncoder();

// ───────────────────────────── row mapping ─────────────────────────────

const CARD_SELECT = {
  id: true, name: true, description: true, category: true, theme: true, source: true, sourceUrl: true,
  thumbnailAssetId: true, logoAssetId: true, preview: true, useCount: true, viewCount: true, createdAt: true,
} as const;

interface CardRow {
  id: string;
  name: string;
  description: string | null;
  category: string;
  theme: string | null;
  source: string;
  sourceUrl: string | null;
  thumbnailAssetId: string | null;
  logoAssetId: string | null;
  preview: string;
  useCount: number;
  viewCount: number;
  createdAt: Date;
}

function asTheme(v: string | null | undefined): DesignTheme | null {
  return (THEMES as readonly string[]).includes(v ?? "") ? (v as DesignTheme) : null;
}

function asSource(v: string): DesignLibrarySource {
  return v === "refero" ? "refero" : "manual";
}

export function readPreview(raw: string | null | undefined): DesignPreview {
  const stored = readJson<Partial<DesignPreview>>(raw, {});
  if (stored && typeof stored === "object" && typeof stored.background === "string" && Array.isArray(stored.palette)) return stored as DesignPreview;
  return buildPreview(parseDesignMd(""));
}

export function readTokens(raw: string | null | undefined): DesignTokens {
  const stored = readJson<Partial<DesignTokens>>(raw, {});
  return { ...parseDesignMd(""), ...(stored && typeof stored === "object" ? stored : {}) };
}

function toCard(r: CardRow): DesignLibraryCard {
  return {
    id: r.id,
    name: r.name,
    description: r.description ?? "",
    category: r.category,
    theme: asTheme(r.theme),
    source: asSource(r.source),
    sourceUrl: r.sourceUrl,
    thumbnailAssetId: r.thumbnailAssetId,
    logoAssetId: r.logoAssetId,
    preview: readPreview(r.preview),
    useCount: r.useCount,
    viewCount: r.viewCount,
    createdAt: r.createdAt.toISOString(),
  };
}

interface DetailRow extends CardRow {
  externalId: string | null;
  referenceUrl: string | null;
  usageRights: string;
  usageNotes: string | null;
  tags: string;
  designMd: string;
  tokens: string;
  tokenStatus: string;
  contentSha256: string | null;
  updatedAt: Date;
}

function toDetail(r: DetailRow): DesignLibraryDetail {
  const status: DesignTokenStatus = r.tokenStatus === "PARSED" || r.tokenStatus === "PARTIAL" ? r.tokenStatus : "PENDING";
  const tags = readJson<unknown>(r.tags, []);
  return {
    ...toCard(r),
    externalId: r.externalId,
    referenceUrl: r.referenceUrl,
    usageRights: r.usageRights,
    usageNotes: r.usageNotes,
    tags: Array.isArray(tags) ? tags.filter((t): t is string => typeof t === "string") : [],
    designMd: r.designMd,
    tokens: readTokens(r.tokens),
    tokenStatus: status,
    contentSha256: r.contentSha256,
    updatedAt: r.updatedAt.toISOString(),
  };
}

// ───────────────────────────── list ─────────────────────────────

/** Search words: lower-cased, split on whitespace, stop words dropped, at most 6. */
export function searchWords(q: string | undefined): string[] {
  return (q ?? "")
    .toLowerCase()
    // Hyphens split too, so "Linear-style SaaS" is searched as "linear" + "saas" ("style" is a stop word).
    .split(/[\s\-–—]+/)
    .filter((w) => w && !STOP_WORDS.has(w))
    .slice(0, MAX_SEARCH_WORDS);
}

/**
 * Order of one gallery tab. An order imported with the items (the catalogue's own Trending / Popular /
 * Newest) comes first; items without one follow, ordered by what happened in this library.
 */
function listOrder(sort: string) {
  const asc = "asc" as const;
  const desc = "desc" as const;
  const last = "last" as const;
  const tail = [{ name: asc }, { id: asc }];
  if (sort === "newest") return [{ sourceCreatedAt: { sort: desc, nulls: last } }, { createdAt: desc }, ...tail];
  const trendingRank = { sourceTrendingRank: { sort: asc, nulls: last } };
  const published = { sourceCreatedAt: { sort: desc, nulls: last } };
  if (sort === "popular") {
    return [{ sourcePopularRank: { sort: asc, nulls: last } }, { useCount: desc }, { viewCount: desc }, trendingRank, published, ...tail];
  }
  return [trendingRank, { viewCount: desc }, { useCount: desc }, published, ...tail];
}

/**
 * Active items only. Never selects designMd or tokens. Every remaining search word must match somewhere.
 *
 * A search is answered in three groups, best first: every word is in the name; every word is in the
 * name, description, tags or category; the rest (a word only appears in the document body). The chosen
 * sort applies inside each group. Without this a word that most documents mention in passing (a font
 * stack, for example) buries the items that are actually named after it.
 */
export async function listDesigns(orgId: string, query: DesignLibraryListQuery): Promise<DesignLibraryListResult> {
  const pageSize = DESIGN_IMPORT_LIMITS.pageSize;
  const page = Math.max(1, Math.floor(Number(query.page) || 1));
  const sort = (SORTS as readonly string[]).includes(query.sort ?? "") ? query.sort! : "trending";
  const words = searchWords(query.q);
  const category = str(query.category, 60);
  const theme = asTheme(query.theme);

  const base = {
    organizationId: orgId,
    status: "ACTIVE",
    ...(category ? { category: { equals: category, mode: "insensitive" as const } } : {}),
    ...(theme ? { theme } : {}),
  };
  const orderBy = listOrder(sort);
  const skip = (page - 1) * pageSize;

  if (!words.length) {
    const [total, rows] = await Promise.all([
      prisma.wbDesignLibrary.count({ where: base }),
      prisma.wbDesignLibrary.findMany({ where: base, orderBy, skip, take: pageSize, select: CARD_SELECT }),
    ]);
    return { items: rows.map(toCard), total, page, pageSize, hasMore: page * pageSize < total };
  }

  const has = (w: string) => ({ contains: w, mode: "insensitive" as const });
  const inName = words.map((w) => ({ name: has(w) }));
  const inMeta = words.map((w) => ({ OR: [{ name: has(w) }, { description: has(w) }, { tags: has(w) }, { category: has(w) }] }));
  const inAny = words.map((w) => ({
    OR: [{ name: has(w) }, { description: has(w) }, { tags: has(w) }, { category: has(w) }, { designMd: has(w) }],
  }));
  // "Some word is in none of the short fields", written out per field: description can be NULL, and a
  // plain NOT over the whole group would silently drop those rows.
  const outsideMeta = {
    OR: words.map((w) => ({
      AND: [
        { NOT: { name: has(w) } },
        { OR: [{ description: null }, { NOT: { description: has(w) } }] },
        { NOT: { tags: has(w) } },
        { NOT: { category: has(w) } },
      ],
    })),
  };
  const groups = [
    { ...base, AND: inName },
    { ...base, AND: [...inMeta, { NOT: { AND: inName } }] },
    { ...base, AND: [...inAny, outsideMeta] },
  ];

  const sizes = await Promise.all(groups.map((where) => prisma.wbDesignLibrary.count({ where })));
  const total = sizes[0] + sizes[1] + sizes[2];
  const rows: CardRow[] = [];
  let offset = skip;
  for (let i = 0; i < groups.length && rows.length < pageSize; i++) {
    if (offset >= sizes[i]) {
      offset -= sizes[i];
      continue;
    }
    rows.push(
      ...(await prisma.wbDesignLibrary.findMany({
        where: groups[i], orderBy, skip: offset, take: pageSize - rows.length, select: CARD_SELECT,
      })),
    );
    offset = 0;
  }
  return { items: rows.map(toCard), total, page, pageSize, hasMore: page * pageSize < total };
}

// ───────────────────────────── detail / view ─────────────────────────────

export async function getDesign(orgId: string, id: string): Promise<DesignLibraryDetail> {
  const row = await prisma.wbDesignLibrary.findFirst({ where: { id, organizationId: orgId } });
  if (!row) throw new WbError("ไม่พบดีไซน์นี้ในคลัง", 404);
  return toDetail(row);
}

export async function recordDesignView(orgId: string, id: string): Promise<void> {
  const r = await prisma.wbDesignLibrary.updateMany({
    where: { id, organizationId: orgId, status: "ACTIVE" },
    data: { viewCount: { increment: 1 } },
  });
  if (r.count === 0) throw new WbError("ไม่พบดีไซน์นี้ในคลัง", 404);
}

// ───────────────────────────── create / update ─────────────────────────────

/** null when the document is acceptable, otherwise a short Thai message (never the content). */
function checkDocument(md: unknown): string | null {
  if (typeof md !== "string" || md.trim() === "") return "ไม่มีเนื้อหา DESIGN.md";
  if (md.includes("\u0000")) return "เนื้อหา DESIGN.md มีอักขระ NUL";
  if (encoder.encode(md).length > DESIGN_IMPORT_LIMITS.maxDocumentBytes) return "DESIGN.md ใหญ่เกิน 400,000 ไบต์";
  return null;
}

function isHttpsUrl(v: unknown): v is string {
  if (typeof v !== "string" || v.length > 2000) return false;
  try {
    const u = new URL(v);
    return u.protocol === "https:" && !u.username && !u.password && u.hostname.includes(".");
  } catch {
    return false;
  }
}

/** Everything that is derived from the document. */
function derive(designMd: string) {
  const tokens = parseDesignMd(designMd);
  return {
    tokens: JSON.stringify(tokens),
    tokenStatus: tokenStatusOf(tokens),
    preview: JSON.stringify(buildPreview(tokens)),
    theme: tokens.theme,
    tagline: tokens.tagline,
  };
}

export interface ManualDesignInput {
  name: string;
  category: string;
  description?: string | null;
  sourceUrl?: string | null;
  usageRights: string;
  usageNotes?: string | null;
  designMd: string;
}

function checkRights(v: unknown): string {
  if (typeof v !== "string" || !(USAGE_RIGHTS as readonly string[]).includes(v)) {
    throw new WbError(`สิทธิ์การใช้งานต้องเป็นหนึ่งใน ${USAGE_RIGHTS.join(", ")}`, 400);
  }
  return v;
}

export async function createManualDesign(orgId: string, userId: string, input: ManualDesignInput): Promise<DesignLibraryDetail> {
  const name = str(input?.name, 200);
  if (!name) throw new WbError("กรุณาระบุชื่อ", 400);
  const category = str(input.category, 60) || "general";
  const usageRights = checkRights(input.usageRights);
  const docError = checkDocument(input.designMd);
  if (docError) throw new WbError(docError, 400);
  const sourceUrl = strOrNull(input.sourceUrl, 2000);
  if (sourceUrl && !isHttpsUrl(sourceUrl)) throw new WbError("ลิงก์ต้นทางต้องเป็น https ที่ถูกต้อง", 400);
  const d = derive(input.designMd);
  const row = await prisma.wbDesignLibrary.create({
    data: {
      organizationId: orgId,
      name,
      category,
      description: strOrNull(input.description, 2000) ?? (d.tagline || null),
      sourceUrl,
      usageRights,
      usageNotes: strOrNull(input.usageNotes, 2000),
      designMd: input.designMd,
      contentSha256: await sha256Hex(encoder.encode(input.designMd)),
      tokens: d.tokens,
      tokenStatus: d.tokenStatus,
      preview: d.preview,
      theme: d.theme,
      source: "manual",
      createdById: userId,
    },
  });
  return toDetail(row);
}

export interface UpdateDesignInput {
  name?: string;
  category?: string;
  description?: string | null;
  tags?: string[];
  usageRights?: string;
  usageNotes?: string | null;
  status?: "ACTIVE" | "ARCHIVED";
}

/** Metadata only: the document itself is never edited. No hard delete: archive instead. */
export async function updateDesign(orgId: string, id: string, patch: UpdateDesignInput): Promise<DesignLibraryDetail> {
  const data: Record<string, unknown> = {};
  if (patch.name !== undefined) {
    const name = str(patch.name, 200);
    if (!name) throw new WbError("ชื่อต้องไม่ว่าง", 400);
    data.name = name;
  }
  if (patch.category !== undefined) data.category = str(patch.category, 60) || "general";
  if (patch.description !== undefined) data.description = strOrNull(patch.description, 2000);
  if (patch.usageNotes !== undefined) data.usageNotes = strOrNull(patch.usageNotes, 2000);
  if (patch.usageRights !== undefined) data.usageRights = checkRights(patch.usageRights);
  if (patch.tags !== undefined) {
    if (!Array.isArray(patch.tags)) throw new WbError("tags ต้องเป็นรายการ", 400);
    const tags = Array.from(new Set(patch.tags.map((t) => str(t, 40)).filter(Boolean))).slice(0, 20);
    data.tags = JSON.stringify(tags);
  }
  if (patch.status !== undefined) {
    if (patch.status !== "ACTIVE" && patch.status !== "ARCHIVED") throw new WbError("สถานะไม่ถูกต้อง", 400);
    data.status = patch.status;
  }
  if (Object.keys(data).length > 0) {
    const r = await prisma.wbDesignLibrary.updateMany({ where: { id, organizationId: orgId }, data });
    if (r.count === 0) throw new WbError("ไม่พบดีไซน์นี้ในคลัง", 404);
  }
  return getDesign(orgId, id);
}

// ───────────────────────────── import ─────────────────────────────

interface ExistingRef {
  id: string;
  contentSha256: string | null;
  name: string;
  sourceUrl: string | null;
  referenceUrl: string | null;
}

function failed(styleId: string, error: string): DesignImportItemResult {
  return { styleId, outcome: "failed", error };
}

/** First problem with one import item, or null. Short Thai text, never document content. */
function validateItem(it: DesignImportItem): string | null {
  if (!it || typeof it !== "object") return "รูปแบบรายการไม่ถูกต้อง";
  if (typeof it.styleId !== "string" || !STYLE_ID_RE.test(it.styleId)) return "style_id ไม่ถูกต้อง";
  if (typeof it.name !== "string" || it.name.trim().length < 1 || it.name.length > 200) return "ชื่อต้องยาว 1-200 ตัวอักษร";
  if (!isHttpsUrl(it.websiteUrl)) return "website_url ต้องเป็น https ที่ถูกต้อง";
  if (!isHttpsUrl(it.referoUrl)) return "refero_url ต้องเป็น https ที่ถูกต้อง";
  if (typeof it.sha256 !== "string" || !SHA_RE.test(it.sha256.trim().toLowerCase())) return "sha256 ไม่ถูกต้อง";
  return checkDocument(it.designMd);
}

function isUniqueViolation(e: unknown): boolean {
  return (e as { code?: unknown } | null)?.code === "P2002";
}

/**
 * Imports Refero style documents. Each item is handled on its own: a bad item is reported and never fails the batch.
 * An existing row is found by (organizationId, source "refero", externalId = styleId) and nothing else, so two styles
 * with the same name stay two rows.
 */
export async function importDesigns(orgId: string, userId: string, items: DesignImportItem[]): Promise<DesignImportResult> {
  if (!Array.isArray(items)) throw new WbError("รูปแบบข้อมูลไม่ถูกต้อง", 400);
  const result: DesignImportResult = { added: 0, updated: 0, unchanged: 0, failed: 0, results: [] };
  const ids = items.map((i) => (i && typeof i.styleId === "string" && STYLE_ID_RE.test(i.styleId) ? i.styleId : null)).filter((x): x is string => x !== null);
  const existingRows = ids.length
    ? await prisma.wbDesignLibrary.findMany({
        where: { organizationId: orgId, source: "refero", externalId: { in: ids } },
        select: { id: true, externalId: true, contentSha256: true, name: true, sourceUrl: true, referenceUrl: true },
      })
    : [];
  const existing = new Map<string, ExistingRef>();
  for (const r of existingRows) if (r.externalId) existing.set(r.externalId, r);

  for (const raw of items) {
    const styleId = typeof raw?.styleId === "string" ? raw.styleId.slice(0, 80) : "";
    let out: DesignImportItemResult;
    try {
      out = await importOne(orgId, userId, raw, existing);
    } catch (e) {
      console.error("[website-builder] design import item failed:", (e as { code?: unknown } | null)?.code ?? "error");
      out = failed(styleId, "บันทึกรายการนี้ไม่สำเร็จ");
    }
    result[out.outcome]++;
    result.results.push(out);
  }
  return result;
}

async function importOne(orgId: string, userId: string, it: DesignImportItem, existing: Map<string, ExistingRef>): Promise<DesignImportItemResult> {
  const problem = validateItem(it);
  const styleId = typeof it?.styleId === "string" ? it.styleId.slice(0, 80) : "";
  if (problem) return failed(styleId, problem);
  const sha = await sha256Hex(encoder.encode(it.designMd));
  if (sha !== it.sha256.trim().toLowerCase()) return failed(styleId, "ไฟล์ไม่ตรงกับ manifest (SHA-256)");

  const name = it.name.trim();
  // Reading tokens out of a document is the slow step, so it runs only when a row is about to be written.
  const buildFields = () => {
    const d = derive(it.designMd);
    return {
      name,
      description: d.tagline || null,
      theme: d.theme,
      sourceUrl: it.websiteUrl,
      referenceUrl: it.referoUrl,
      designMd: it.designMd,
      contentSha256: sha,
      tokens: d.tokens,
      tokenStatus: d.tokenStatus,
      preview: d.preview,
    };
  };

  const update = async (found: ExistingRef): Promise<DesignImportItemResult> => {
    if (found.contentSha256 === sha && found.name === name && found.sourceUrl === it.websiteUrl && found.referenceUrl === it.referoUrl) {
      return { styleId, outcome: "unchanged" };
    }
    await prisma.wbDesignLibrary.updateMany({ where: { id: found.id, organizationId: orgId }, data: buildFields() });
    existing.set(styleId, { id: found.id, contentSha256: sha, name, sourceUrl: it.websiteUrl, referenceUrl: it.referoUrl });
    return { styleId, outcome: "updated" };
  };

  const found = existing.get(styleId);
  if (found) return update(found);

  try {
    const row = await prisma.wbDesignLibrary.create({
      data: {
        organizationId: orgId,
        ...buildFields(),
        category: "general",
        source: "refero",
        externalId: styleId,
        usageRights: "reference-only",
        usageNotes: REFERO_USAGE_NOTES,
        createdById: userId,
      },
      select: { id: true },
    });
    existing.set(styleId, { id: row.id, contentSha256: sha, name, sourceUrl: it.websiteUrl, referenceUrl: it.referoUrl });
    return { styleId, outcome: "added" };
  } catch (e) {
    if (!isUniqueViolation(e)) throw e;
    // Another request created the same style a moment ago: treat this one as an update.
    const again = await prisma.wbDesignLibrary.findFirst({
      where: { organizationId: orgId, source: "refero", externalId: styleId },
      select: { id: true, contentSha256: true, name: true, sourceUrl: true, referenceUrl: true },
    });
    if (!again) throw e;
    return update(again);
  }
}

// ───────────────────────────── verify ─────────────────────────────

/**
 * A real read-back: reads the stored Markdown of every row of one source, 100 rows at a time, and recomputes
 * SHA-256 and byte length from what was read (the contentSha256 column is not used).
 */
export async function verifyDesigns(orgId: string, source: DesignLibrarySource): Promise<DesignVerifyResult> {
  const rows: DesignVerifyRow[] = [];
  let cursor: string | undefined;
  for (;;) {
    const page = await prisma.wbDesignLibrary.findMany({
      where: { organizationId: orgId, source },
      orderBy: { id: "asc" },
      take: 100,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: { id: true, externalId: true, name: true, sourceUrl: true, referenceUrl: true, designMd: true },
    });
    if (page.length === 0) break;
    for (const r of page) {
      const bytes = encoder.encode(r.designMd);
      rows.push({
        styleId: r.externalId ?? r.id,
        sha256: await sha256Hex(bytes),
        bytes: bytes.length,
        name: r.name,
        websiteUrl: r.sourceUrl,
        referoUrl: r.referenceUrl,
      });
    }
    cursor = page[page.length - 1].id;
    if (page.length < 100) break;
  }
  return { source, count: rows.length, rows };
}
