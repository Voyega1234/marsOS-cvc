/**
 * Seeding: reading and writing projects, searches and posts for the API routes.
 * Every query filters by organizationId; a project of another organisation or an archived one is 404.
 */
import { prisma } from "@/lib/prisma";
import { hasDfsCreds } from "@/lib/dfsClient";
import { failStaleSearches } from "./runner";
import {
  DEPTHS,
  LANGUAGES,
  MAX_COMPETITORS,
  MAX_KEYWORDS_PER_REQUEST,
  MAX_KEYWORD_LENGTH,
  WORK_STATUSES,
  type Competitor,
  type Depth,
  type PostDTO,
  type PostRank,
  type ProjectDetail,
  type ProjectDTO,
  type ProjectListItem,
  type SearchDTO,
  type SearchLanguage,
  type SearchStatus,
  type WorkStatus,
} from "./types";
import type { SdCtx } from "./server";
import { SdError } from "./util";

const MAX_NAME = 120;
const MAX_COMPETITOR_NAME = 100;
const MAX_ALIASES = 10;
const MAX_ALIAS = 100;
const MAX_ASSIGNEE = 100;
const MAX_NOTE = 2000;
const MAX_POST_IDS = 500;

// ─── pure helpers ────────────────────────────────────────────────────────────

/** Competitors from user input or from the database: trimmed, no empty names, no duplicates (case-insensitive), capped. */
export function cleanCompetitors(v: unknown): Competitor[] {
  if (!Array.isArray(v)) return [];
  const out: Competitor[] = [];
  const seen = new Set<string>();
  for (const raw of v) {
    if (out.length >= MAX_COMPETITORS) break;
    const o = (typeof raw === "string" ? { name: raw } : raw) as { name?: unknown; aliases?: unknown } | null;
    if (!o || typeof o !== "object") continue;
    const name = typeof o.name === "string" ? o.name.trim().slice(0, MAX_COMPETITOR_NAME) : "";
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    const aliases: string[] = [];
    const aliasSeen = new Set<string>([name.toLowerCase()]);
    if (Array.isArray(o.aliases)) {
      for (const a of o.aliases) {
        if (aliases.length >= MAX_ALIASES) break;
        const t = typeof a === "string" ? a.trim().slice(0, MAX_ALIAS) : "";
        if (!t || aliasSeen.has(t.toLowerCase())) continue;
        aliasSeen.add(t.toLowerCase());
        aliases.push(t);
      }
    }
    out.push({ name, aliases });
  }
  return out;
}

/** Trim, collapse spaces, drop empty and duplicate (case-insensitive) keywords; keeps the first spelling. */
export function cleanKeywords(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of v) {
    if (typeof raw !== "string") continue;
    const k = raw.replace(/\s+/g, " ").trim();
    if (!k || seen.has(k.toLowerCase())) continue;
    seen.add(k.toLowerCase());
    out.push(k);
  }
  return out;
}

export interface SearchLite {
  id: string;
  keyword: string;
  language: string;
  status: string;
  createdAt: Date;
}

/** Only the newest finished search per keyword + language counts for ranks; older pulls are history. */
export function newestDoneSearchIds(searches: SearchLite[]): Set<string> {
  const best = new Map<string, SearchLite>();
  for (const s of searches) {
    if (s.status !== "done") continue;
    const k = `${s.language}\u0000${s.keyword.toLowerCase()}`;
    const cur = best.get(k);
    const newer = !cur || s.createdAt.getTime() > cur.createdAt.getTime() || (s.createdAt.getTime() === cur.createdAt.getTime() && s.id > cur.id);
    if (newer) best.set(k, s);
  }
  return new Set(Array.from(best.values()).map((s) => s.id));
}

/** Answerable first, then best rank, then posts with no rank. Stable for equal keys. */
export function sortPosts(posts: PostDTO[]): PostDTO[] {
  const best = (p: PostDTO) => (p.ranks.length ? p.ranks[0].rank : Number.POSITIVE_INFINITY);
  return posts
    .map((p, i) => ({ p, i }))
    .sort((a, b) => {
      if (a.p.answerable !== b.p.answerable) return a.p.answerable ? -1 : 1;
      const d = best(a.p) - best(b.p);
      if (d !== 0 && !Number.isNaN(d)) return d;
      return a.i - b.i;
    })
    .map((x) => x.p);
}

function textField(v: unknown, label: string, max: number, required: boolean): string | null {
  if (v === undefined || v === null) {
    if (required) throw new SdError(`กรุณากรอก${label}`, 400);
    return null;
  }
  if (typeof v !== "string") throw new SdError(`${label}ไม่ถูกต้อง`, 400);
  const t = v.trim();
  if (!t) {
    if (required) throw new SdError(`กรุณากรอก${label}`, 400);
    return null;
  }
  if (t.length > max) throw new SdError(`${label}ยาวเกิน ${max} ตัวอักษร`, 400);
  return t;
}

// ─── mappers ─────────────────────────────────────────────────────────────────

interface ProjectRow {
  id: string;
  name: string;
  brandName: string | null;
  competitors: unknown;
  createdAt: Date;
  updatedAt: Date;
}

export function toProjectDTO(r: ProjectRow): ProjectDTO {
  return {
    id: r.id,
    name: r.name,
    brandName: r.brandName,
    competitors: cleanCompetitors(r.competitors),
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

interface SearchRow {
  id: string;
  keyword: string;
  language: string;
  depth: number;
  status: string;
  error: string | null;
  organicCount: number;
  answerableCount: number;
  costUsd: number;
  createdAt: Date;
  finishedAt: Date | null;
}

export function toSearchDTO(r: SearchRow): SearchDTO {
  return {
    id: r.id,
    keyword: r.keyword,
    language: r.language as SearchLanguage,
    depth: r.depth as Depth,
    status: r.status as SearchStatus,
    error: r.error,
    organicCount: r.organicCount,
    answerableCount: r.answerableCount,
    costUsd: r.costUsd,
    createdAt: r.createdAt.toISOString(),
    finishedAt: r.finishedAt ? r.finishedAt.toISOString() : null,
  };
}

async function requireProject(orgId: string, id: string) {
  const p = await prisma.sdProject.findFirst({ where: { id, organizationId: orgId, archived: false } });
  if (!p) throw new SdError("ไม่พบโปรเจกต์นี้", 404);
  return p;
}

// ─── projects ────────────────────────────────────────────────────────────────

export async function listProjects(orgId: string): Promise<ProjectListItem[]> {
  const rows = await prisma.sdProject.findMany({
    where: { organizationId: orgId, archived: false },
    orderBy: { updatedAt: "desc" },
  });
  if (!rows.length) return [];
  const projectIds = rows.map((r) => r.id);
  const base = { organizationId: orgId, projectId: { in: projectIds } };
  const [searches, answerable, selected, done] = await Promise.all([
    prisma.sdSearch.groupBy({ by: ["projectId"], where: base, _count: { _all: true } }),
    prisma.sdPost.groupBy({ by: ["projectId"], where: { ...base, answerable: true }, _count: { _all: true } }),
    prisma.sdPost.groupBy({ by: ["projectId"], where: { ...base, selected: true }, _count: { _all: true } }),
    prisma.sdPost.groupBy({ by: ["projectId"], where: { ...base, answerable: true, workStatus: "done" }, _count: { _all: true } }),
  ]);
  const toMap = (g: Array<{ projectId: string; _count: { _all: number } }>) => new Map(g.map((x) => [x.projectId, x._count._all]));
  const sm = toMap(searches);
  const am = toMap(answerable);
  const tm = toMap(selected);
  const dm = toMap(done);
  return rows.map((r) => ({
    ...toProjectDTO(r),
    searchCount: sm.get(r.id) ?? 0,
    answerableCount: am.get(r.id) ?? 0,
    selectedCount: tm.get(r.id) ?? 0,
    doneCount: dm.get(r.id) ?? 0,
  }));
}

export async function createProject(ctx: SdCtx, body: Record<string, unknown>): Promise<ProjectDTO> {
  const name = textField(body.name, "ชื่อโปรเจกต์", MAX_NAME, true) as string;
  const brandName = textField(body.brandName, "ชื่อแบรนด์", MAX_NAME, false);
  const row = await prisma.sdProject.create({
    data: {
      organizationId: ctx.orgId,
      name,
      brandName,
      competitors: cleanCompetitors(body.competitors) as unknown as object,
      createdById: ctx.userId,
    },
  });
  return toProjectDTO(row);
}

export async function updateProject(ctx: SdCtx, id: string, body: Record<string, unknown>): Promise<ProjectDTO> {
  await requireProject(ctx.orgId, id);
  const data: { name?: string; brandName?: string | null; competitors?: object } = {};
  if ("name" in body) data.name = textField(body.name, "ชื่อโปรเจกต์", MAX_NAME, true) as string;
  if ("brandName" in body) data.brandName = textField(body.brandName, "ชื่อแบรนด์", MAX_NAME, false);
  if ("competitors" in body) data.competitors = cleanCompetitors(body.competitors) as unknown as object;
  if (!Object.keys(data).length) throw new SdError("ไม่มีข้อมูลที่จะแก้ไข", 400);
  const res = await prisma.sdProject.updateMany({ where: { id, organizationId: ctx.orgId, archived: false }, data });
  if (res.count === 0) throw new SdError("ไม่พบโปรเจกต์นี้", 404);
  return toProjectDTO(await requireProject(ctx.orgId, id));
}

/** Archive only: no row is deleted. */
export async function archiveProject(orgId: string, id: string): Promise<void> {
  const res = await prisma.sdProject.updateMany({ where: { id, organizationId: orgId, archived: false }, data: { archived: true } });
  if (res.count === 0) throw new SdError("ไม่พบโปรเจกต์นี้", 404);
}

// ─── posts ───────────────────────────────────────────────────────────────────

async function loadPosts(orgId: string, projectId: string, only?: { selected?: boolean; answerable?: boolean }, searches?: SearchLite[]): Promise<PostDTO[]> {
  const list =
    searches ??
    (await prisma.sdSearch.findMany({
      where: { organizationId: orgId, projectId },
      select: { id: true, keyword: true, language: true, status: true, createdAt: true },
    }));
  const keep = newestDoneSearchIds(list);
  const keywordOf = new Map(list.map((s) => [s.id, s.keyword]));
  const [posts, ranks] = await Promise.all([
    prisma.sdPost.findMany({ where: { organizationId: orgId, projectId, ...(only ?? {}) } }),
    keep.size
      ? prisma.sdRank.findMany({ where: { projectId, searchId: { in: Array.from(keep) } }, select: { searchId: true, postId: true, rank: true } })
      : Promise.resolve([] as Array<{ searchId: string; postId: string; rank: number }>),
  ]);
  const byPost = new Map<string, PostRank[]>();
  for (const r of ranks) {
    const arr = byPost.get(r.postId) ?? [];
    arr.push({ searchId: r.searchId, keyword: keywordOf.get(r.searchId) ?? "", rank: r.rank });
    byPost.set(r.postId, arr);
  }
  const dtos: PostDTO[] = posts.map((p) => ({
    id: p.id,
    url: p.url,
    platform: p.platform as PostDTO["platform"],
    kind: p.kind as PostDTO["kind"],
    answerable: p.answerable,
    title: p.title,
    description: p.description,
    domain: p.domain,
    commentHint: p.commentHint,
    selected: p.selected,
    workStatus: p.workStatus as WorkStatus,
    assignee: p.assignee,
    note: p.note,
    ranks: (byPost.get(p.id) ?? []).sort((a, b) => a.rank - b.rank),
  }));
  return sortPosts(dtos);
}

export async function loadProjectDetail(orgId: string, id: string): Promise<ProjectDetail> {
  const project = await requireProject(orgId, id);
  await failStaleSearches(orgId, id);
  const rows = await prisma.sdSearch.findMany({ where: { organizationId: orgId, projectId: id }, orderBy: { createdAt: "desc" } });
  const posts = await loadPosts(orgId, id, undefined, rows);
  return { project: toProjectDTO(project), searches: rows.map(toSearchDTO), posts, providerReady: hasDfsCreds() };
}

export async function loadPostsForExport(orgId: string, id: string, scope: string): Promise<PostDTO[]> {
  await requireProject(orgId, id);
  const only = scope === "all" ? undefined : scope === "answerable" ? { answerable: true } : { selected: true };
  return loadPosts(orgId, id, only);
}

export async function updatePosts(ctx: SdCtx, id: string, body: Record<string, unknown>): Promise<{ updated: number }> {
  await requireProject(ctx.orgId, id);
  const ids = body.ids;
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > MAX_POST_IDS || ids.some((x) => typeof x !== "string" || !x)) {
    throw new SdError(`เลือกโพสต์ได้ 1 ถึง ${MAX_POST_IDS} รายการต่อครั้ง`, 400);
  }
  const where = { id: { in: ids as string[] }, projectId: id, organizationId: ctx.orgId };

  const data: { workStatus?: string; assignee?: string | null; note?: string | null } = {};
  if ("workStatus" in body) {
    if (typeof body.workStatus !== "string" || !(WORK_STATUSES as readonly string[]).includes(body.workStatus)) throw new SdError("สถานะไม่ถูกต้อง", 400);
    data.workStatus = body.workStatus;
  }
  if ("assignee" in body) data.assignee = textField(body.assignee, "ผู้รับผิดชอบ", MAX_ASSIGNEE, false);
  if ("note" in body) data.note = textField(body.note, "หมายเหตุ", MAX_NOTE, false);
  let selected: boolean | undefined;
  if ("selected" in body) {
    if (typeof body.selected !== "boolean") throw new SdError("ค่าการติ๊กไม่ถูกต้อง", 400);
    selected = body.selected;
  }
  const hasData = Object.keys(data).length > 0;
  if (!hasData && selected === undefined) throw new SdError("ไม่มีข้อมูลที่จะแก้ไข", 400);

  const ops = [];
  if (hasData) ops.push(prisma.sdPost.updateMany({ where, data }));
  // Only a post that can be answered may be ticked; un-ticking is always allowed.
  if (selected !== undefined) {
    ops.push(prisma.sdPost.updateMany({ where: selected ? { ...where, answerable: true } : where, data: { selected } }));
  }
  const results = await prisma.$transaction(ops);
  return { updated: results[0].count };
}

// ─── searches ────────────────────────────────────────────────────────────────

export async function createSearches(ctx: SdCtx, projectId: string, body: Record<string, unknown>): Promise<{ searches: SearchDTO[]; skipped: string[] }> {
  await requireProject(ctx.orgId, projectId);
  if (!Array.isArray(body.keywords)) throw new SdError("กรุณาใส่ keyword", 400);
  const language = body.language as SearchLanguage;
  if (!(LANGUAGES as readonly string[]).includes(language)) throw new SdError("ภาษาไม่ถูกต้อง", 400);
  const depth = body.depth as Depth;
  if (!(DEPTHS as readonly number[]).includes(depth)) throw new SdError("จำนวนอันดับต้องเป็น 50 หรือ 100", 400);

  const keywords = cleanKeywords(body.keywords);
  if (!keywords.length) throw new SdError("กรุณาใส่ keyword อย่างน้อย 1 คำ", 400);
  if (keywords.length > MAX_KEYWORDS_PER_REQUEST) throw new SdError(`ใส่ keyword ได้ไม่เกิน ${MAX_KEYWORDS_PER_REQUEST} คำต่อครั้ง`, 400);
  if (keywords.some((k) => k.length > MAX_KEYWORD_LENGTH)) throw new SdError(`keyword ยาวเกิน ${MAX_KEYWORD_LENGTH} ตัวอักษร`, 400);

  const active = await prisma.sdSearch.findMany({
    where: { organizationId: ctx.orgId, projectId, language, status: { in: ["queued", "running"] } },
    select: { keyword: true },
  });
  const activeSet = new Set(active.map((a) => a.keyword.toLowerCase()));
  const skipped = keywords.filter((k) => activeSet.has(k.toLowerCase()));
  const fresh = keywords.filter((k) => !activeSet.has(k.toLowerCase()));

  const rows = fresh.length
    ? await prisma.$transaction(
        fresh.map((keyword) =>
          prisma.sdSearch.create({
            data: { organizationId: ctx.orgId, projectId, keyword, language, depth, status: "queued", createdById: ctx.userId },
          }),
        ),
      )
    : [];
  return { searches: rows.map(toSearchDTO), skipped };
}

/** Only a queued or failed search can be removed; its ranks go with it. Posts stay. */
export async function deleteSearch(orgId: string, searchId: string): Promise<void> {
  const s = await prisma.sdSearch.findFirst({ where: { id: searchId, organizationId: orgId } });
  if (!s) throw new SdError("ไม่พบการค้นหานี้", 404);
  if (s.status !== "queued" && s.status !== "failed") throw new SdError("ลบได้เฉพาะรายการที่รอคิวหรือไม่สำเร็จ", 409, "not_deletable");
  await prisma.$transaction([
    prisma.sdRank.deleteMany({ where: { searchId: s.id } }),
    prisma.sdSearch.deleteMany({ where: { id: s.id, organizationId: orgId, status: { in: ["queued", "failed"] } } }),
  ]);
}
