/**
 * Seeding: reading and writing projects, searches and posts for the API routes.
 * Every query filters by organizationId; a project of another organisation or an archived one is 404.
 */
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { hasDfsCreds } from "@/lib/dfsClient";
import { hasApify } from "./apify";
import { cleanAliases, cleanCompetitors } from "./clean";
import { failStalePostJobs, recomputeMentions } from "./comments";
import { cleanLinks, linkInText, linksOf, linkUrl, MAX_LINKS } from "./links";
import { analyseMentions, buildTargets, hasPromo, namesIn, parseMentions, type MentionTarget } from "./mentions";
import { parseAdvice, suggestedOf } from "./reply";
import { failStaleSearches } from "./runner";
import { logoIdOf } from "./logo-id";
import { parseWeights, scorePost, weightsOf } from "./score";
import {
  DEPTHS,
  LANGUAGES,
  MAX_BRAND_INFO,
  MAX_FINAL_REPLY,
  MAX_KEYWORDS_PER_REQUEST,
  MAX_KEYWORD_LENGTH,
  WORK_STATUSES,
  type Depth,
  type JobStatus,
  type PostDTO,
  type PostDetail,
  type PostRank,
  type ProjectDetail,
  type ProjectDTO,
  type ProjectLink,
  type ProjectListItem,
  type SearchDTO,
  type SearchLanguage,
  type ScoreWeights,
  type SearchStatus,
  type WorkStatus,
} from "./types";
import type { SdCtx } from "./server";
import { SdError } from "./util";

const MAX_NAME = 120;
const MAX_ASSIGNEE = 100;
const MAX_NOTE = 2000;
const MAX_POST_IDS = 500;

/** Rows saved before the links were resolved: every one points at google.com/goto and names no real page. */
const GOTO_ROWS = { domain: "google.com", url: { contains: "google.com/goto?" } };

export { cleanCompetitors } from "./clean";

// ─── pure helpers ────────────────────────────────────────────────────────────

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

/** Answerable first, then the highest score, then best rank, then posts with no rank. Stable for equal keys. */
export function sortPosts(posts: PostDTO[]): PostDTO[] {
  const best = (p: PostDTO) => (p.ranks.length ? p.ranks[0].rank : Number.POSITIVE_INFINITY);
  return posts
    .map((p, i) => ({ p, i }))
    .sort((a, b) => {
      if (a.p.answerable !== b.p.answerable) return a.p.answerable ? -1 : 1;
      if (a.p.answerable && a.p.score !== b.p.score) return b.p.score - a.p.score;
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

export interface ProjectRow {
  id: string;
  name: string;
  brandName: string | null;
  brandAliases: unknown;
  brandInfo: string | null;
  competitors: unknown;
  scoreWeights: unknown;
  createdAt: Date;
  updatedAt: Date;
}

export function toProjectDTO(r: ProjectRow): ProjectDTO {
  return {
    id: r.id,
    name: r.name,
    brandName: r.brandName,
    brandAliases: cleanAliases(r.brandAliases),
    brandInfo: r.brandInfo,
    competitors: cleanCompetitors(r.competitors),
    weights: weightsOf(r.scoreWeights),
    links: linksOf(r.scoreWeights),
    logoId: logoIdOf(r.scoreWeights),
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

export function toSearchDTO(r: SearchRow, needsRepull = false): SearchDTO {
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
    needsRepull,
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
  const posts = { ...base, NOT: GOTO_ROWS };
  const [searches, platforms, todo, ready, done] = await Promise.all([
    prisma.sdSearch.groupBy({ by: ["projectId"], where: base, _count: { _all: true } }),
    prisma.sdPost.groupBy({ by: ["projectId", "platform"], where: { ...posts, answerable: true }, _count: { _all: true } }),
    prisma.sdPost.groupBy({ by: ["projectId"], where: { ...posts, answerable: true, workStatus: { in: ["todo", "doing"] } }, _count: { _all: true } }),
    prisma.sdPost.groupBy({ by: ["projectId"], where: { ...posts, answerable: true, workStatus: "ready" }, _count: { _all: true } }),
    prisma.sdPost.groupBy({ by: ["projectId"], where: { ...posts, answerable: true, workStatus: "done" }, _count: { _all: true } }),
  ]);
  const toMap = (g: Array<{ projectId: string; _count: { _all: number } }>) => new Map(g.map((x) => [x.projectId, x._count._all]));
  const sm = toMap(searches);
  const tm = toMap(todo);
  const rm = toMap(ready);
  const dm = toMap(done);
  const pm = new Map<string, ProjectListItem["platforms"]>();
  for (const g of platforms) {
    const arr = pm.get(g.projectId) ?? [];
    arr.push({ platform: g.platform as ProjectListItem["platforms"][number]["platform"], count: g._count._all });
    pm.set(g.projectId, arr);
  }
  return rows.map((r) => {
    const list = (pm.get(r.id) ?? []).sort((a, b) => b.count - a.count);
    return {
      ...toProjectDTO(r),
      searchCount: sm.get(r.id) ?? 0,
      answerableCount: list.reduce((n, p) => n + p.count, 0),
      todoCount: tm.get(r.id) ?? 0,
      readyCount: rm.get(r.id) ?? 0,
      doneCount: dm.get(r.id) ?? 0,
      platforms: list,
    };
  });
}

function weightsField(v: unknown): ScoreWeights {
  const w = parseWeights(v);
  if (!w) throw new SdError("น้ำหนักคะแนนต้องเป็น 0 ถึง 100 และต้องมีอย่างน้อย 1 ข้อที่มากกว่า 0", 400);
  return w;
}

function linksField(v: unknown): ProjectLink[] {
  if (!Array.isArray(v)) throw new SdError("ลิงก์เว็บของเราไม่ถูกต้อง", 400);
  if (v.length > MAX_LINKS) throw new SdError(`ใส่ลิงก์เว็บของเราได้ไม่เกิน ${MAX_LINKS} ลิงก์`, 400);
  if (v.some((l) => !linkUrl((l as { url?: unknown } | null)?.url))) throw new SdError("ลิงก์เว็บของเราต้องเริ่มด้วย https:// หรือ http://", 400);
  return cleanLinks(v);
}

/** Weights, links and the logo id share one JSON column; changing one keeps the others. What was never set stays unset. */
export function mergeSettings(stored: unknown, change: { weights?: ScoreWeights; links?: ProjectLink[]; logoId?: string | null }): object {
  const logoId = change.logoId === undefined ? logoIdOf(stored) : change.logoId;
  return { ...(change.weights ?? parseWeights(stored) ?? {}), links: change.links ?? linksOf(stored), ...(logoId ? { logoId } : {}) };
}

export async function createProject(ctx: SdCtx, body: Record<string, unknown>): Promise<ProjectDTO> {
  const name = textField(body.name, "ชื่อโปรเจกต์", MAX_NAME, true) as string;
  const brandName = textField(body.brandName, "ชื่อแบรนด์", MAX_NAME, false);
  const brandInfo = textField(body.brandInfo, "ข้อมูลแบรนด์", MAX_BRAND_INFO, false);
  const settings = {
    ...(body.weights === undefined ? {} : { weights: weightsField(body.weights) }),
    ...(body.links === undefined ? {} : { links: linksField(body.links) }),
  };
  const row = await prisma.sdProject.create({
    data: {
      organizationId: ctx.orgId,
      name,
      brandName,
      brandAliases: cleanAliases(body.brandAliases),
      brandInfo,
      competitors: cleanCompetitors(body.competitors) as unknown as object,
      ...(Object.keys(settings).length ? { scoreWeights: mergeSettings(null, settings) } : {}),
      createdById: ctx.userId,
    },
  });
  return toProjectDTO(row);
}

export async function updateProject(ctx: SdCtx, id: string, body: Record<string, unknown>): Promise<ProjectDTO> {
  const current = await requireProject(ctx.orgId, id);
  const data: { name?: string; brandName?: string | null; brandAliases?: string[]; brandInfo?: string | null; competitors?: object; scoreWeights?: object } = {};
  if ("name" in body) data.name = textField(body.name, "ชื่อโปรเจกต์", MAX_NAME, true) as string;
  if ("brandName" in body) data.brandName = textField(body.brandName, "ชื่อแบรนด์", MAX_NAME, false);
  if ("brandAliases" in body) data.brandAliases = cleanAliases(body.brandAliases);
  if ("brandInfo" in body) data.brandInfo = textField(body.brandInfo, "ข้อมูลแบรนด์", MAX_BRAND_INFO, false);
  if ("competitors" in body) data.competitors = cleanCompetitors(body.competitors) as unknown as object;
  if ("weights" in body || "links" in body) {
    data.scoreWeights = mergeSettings(current.scoreWeights, {
      ...("weights" in body ? { weights: weightsField(body.weights) } : {}),
      ...("links" in body ? { links: linksField(body.links) } : {}),
    });
  }
  if (!Object.keys(data).length) throw new SdError("ไม่มีข้อมูลที่จะแก้ไข", 400);
  const res = await prisma.sdProject.updateMany({ where: { id, organizationId: ctx.orgId, archived: false }, data });
  if (res.count === 0) throw new SdError("ไม่พบโปรเจกต์นี้", 404);
  if ("brandName" in data || "brandAliases" in data || "competitors" in data) await recomputeMentions(ctx.orgId, id);
  return toProjectDTO(await requireProject(ctx.orgId, id));
}

/** Archive only: no row is deleted. */
export async function archiveProject(orgId: string, id: string): Promise<void> {
  const res = await prisma.sdProject.updateMany({ where: { id, organizationId: orgId, archived: false }, data: { archived: true } });
  if (res.count === 0) throw new SdError("ไม่พบโปรเจกต์นี้", 404);
}

// ─── posts ───────────────────────────────────────────────────────────────────

/** Everything a post row shows. The text of the post itself is read only for one post at a time. */
const POST_SELECT = {
  id: true,
  url: true,
  platform: true,
  kind: true,
  answerable: true,
  title: true,
  description: true,
  domain: true,
  commentHint: true,
  selected: true,
  workStatus: true,
  assignee: true,
  note: true,
  commentStatus: true,
  commentError: true,
  commentReadAt: true,
  commentReadCount: true,
  commentTotal: true,
  commenters: true,
  mentions: true,
  replyStatus: true,
  replyError: true,
  reply: true,
  finalReply: true,
  imageStatus: true,
  imageError: true,
  imageId: true,
} as const;

interface ProjectRules {
  targets: MentionTarget[];
  weights: ScoreWeights;
  links: ProjectLink[];
}

function rulesOf(p: ProjectRow): ProjectRules {
  const d = toProjectDTO(p);
  return { targets: buildTargets(d), weights: d.weights, links: d.links };
}

async function loadPosts(
  orgId: string,
  projectId: string,
  rules: ProjectRules,
  only?: { id?: string | { in: string[] }; selected?: boolean; answerable?: boolean },
  searches?: SearchLite[],
): Promise<PostDTO[]> {
  const list =
    searches ??
    (await prisma.sdSearch.findMany({
      where: { organizationId: orgId, projectId },
      select: { id: true, keyword: true, language: true, status: true, createdAt: true },
    }));
  const keep = newestDoneSearchIds(list);
  const keywordOf = new Map(list.map((s) => [s.id, s.keyword]));
  const [posts, ranks] = await Promise.all([
    prisma.sdPost.findMany({ where: { organizationId: orgId, projectId, NOT: GOTO_ROWS, ...(only ?? {}) }, select: POST_SELECT }),
    keep.size
      ? prisma.sdRank.findMany({
          where: { projectId, searchId: { in: Array.from(keep) }, ...(only?.id ? { postId: only.id } : {}) },
          select: { searchId: true, postId: true, rank: true },
        })
      : Promise.resolve([] as Array<{ searchId: string; postId: string; rank: number }>),
  ]);
  const byPost = new Map<string, PostRank[]>();
  for (const r of ranks) {
    const arr = byPost.get(r.postId) ?? [];
    arr.push({ searchId: r.searchId, keyword: keywordOf.get(r.searchId) ?? "", rank: r.rank });
    byPost.set(r.postId, arr);
  }
  const dtos: PostDTO[] = posts.map((p) => {
    const best = (byPost.get(p.id) ?? []).sort((a, b) => a.rank - b.rank);
    const read = p.commentReadAt !== null;
    const mentions =
      (read ? parseMentions(p.mentions) : null) ??
      analyseMentions({ postText: [p.title, p.description].filter(Boolean).join("\n"), comments: [], targets: rules.targets });
    const suggestedReply = suggestedOf(parseAdvice(p.reply));
    return {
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
      ranks: best,
      commentStatus: p.commentStatus as JobStatus,
      commentError: p.commentError,
      commentReadAt: p.commentReadAt ? p.commentReadAt.toISOString() : null,
      commentReadCount: p.commentReadCount,
      commentTotal: p.commentTotal,
      commenters: p.commenters,
      mentions,
      score: p.answerable
        ? scorePost({ rank: best.length ? best[0].rank : null, people: read ? p.commenters : p.commentHint, mentions, weights: rules.weights })
        : 0,
      scoreProvisional: !read,
      replyStatus: p.replyStatus as JobStatus,
      replyError: p.replyError,
      suggestedReply,
      finalReply: p.finalReply,
      replyLink: linkInText(p.finalReply?.trim() ? p.finalReply : suggestedReply, rules.links),
      imageStatus: p.imageStatus as JobStatus,
      imageError: p.imageError,
      imageId: p.imageId,
    };
  });
  return sortPosts(dtos);
}

/** Finished pulls, newest of their keyword, that kept nothing but hidden Google links. */
async function searchesToRepull(orgId: string, projectId: string, rows: SearchLite[]): Promise<Set<string>> {
  // A newer pull of the same keyword that waits, runs or failed already has its own button.
  const latest = new Map<string, SearchLite>();
  for (const r of rows) {
    const k = `${r.language}\u0000${r.keyword.toLowerCase()}`;
    const cur = latest.get(k);
    if (!cur || r.createdAt > cur.createdAt) latest.set(k, r);
  }
  const ids = Array.from(latest.values()).filter((r) => r.status === "done").map((r) => r.id);
  if (!ids.length) return new Set();
  const junk = await prisma.sdPost.findMany({ where: { organizationId: orgId, projectId, ...GOTO_ROWS }, select: { id: true } });
  if (!junk.length) return new Set();
  const hit = await prisma.sdRank.findMany({
    where: { projectId, searchId: { in: ids }, postId: { in: junk.map((j) => j.id) } },
    distinct: ["searchId"],
    select: { searchId: true },
  });
  return new Set(hit.map((h) => h.searchId));
}

export async function loadProjectDetail(orgId: string, id: string): Promise<ProjectDetail> {
  const project = await requireProject(orgId, id);
  await Promise.all([failStaleSearches(orgId, id), failStalePostJobs(orgId, id)]);
  const rows = await prisma.sdSearch.findMany({ where: { organizationId: orgId, projectId: id }, orderBy: { createdAt: "desc" } });
  const [posts, repull] = await Promise.all([loadPosts(orgId, id, rulesOf(project), undefined, rows), searchesToRepull(orgId, id, rows)]);
  return {
    project: toProjectDTO(project),
    searches: rows.map((r) => toSearchDTO(r, repull.has(r.id))),
    posts,
    providerReady: hasDfsCreds(),
    apifyReady: hasApify(),
    aiReady: !!process.env.OPENROUTER_API_KEY,
  };
}

/** One post with its text, its stored comments and the full advice. */
export async function loadPostDetail(orgId: string, postId: string): Promise<PostDetail> {
  const row = await prisma.sdPost.findFirst({ where: { id: postId, organizationId: orgId }, select: { projectId: true, postBody: true, reply: true } });
  if (!row) throw new SdError("ไม่พบโพสต์นี้", 404);
  const project = await requireProject(orgId, row.projectId);
  const rules = rulesOf(project);
  const [posts, comments] = await Promise.all([
    loadPosts(orgId, row.projectId, rules, { id: postId }),
    prisma.sdComment.findMany({ where: { postId, organizationId: orgId }, orderBy: { position: "asc" } }),
  ]);
  if (!posts.length) throw new SdError("ไม่พบโพสต์นี้", 404);
  return {
    post: posts[0],
    body: row.postBody,
    comments: comments.map((c) => ({
      id: c.id,
      text: c.text,
      likes: c.likes,
      isReply: c.isReply,
      postedAt: c.postedAt ? c.postedAt.toISOString() : null,
      mentions: namesIn(c.text, rules.targets),
      promo: hasPromo(c.text),
    })),
    reply: parseAdvice(row.reply),
  };
}

/**
 * The posts of a project behind a list of post keys, and which key is which post. Google Alerts uses it to show the pages
 * that were sent to Seeding. The caller has already loaded the project inside its organization.
 */
export async function loadPostsByKeys(
  orgId: string,
  project: ProjectRow,
  postKeys: string[],
): Promise<{ posts: PostDTO[]; idByKey: Map<string, string> }> {
  const idByKey = new Map<string, string>();
  const keys = Array.from(new Set(postKeys));
  if (!keys.length) return { posts: [], idByKey };
  const rows = await prisma.sdPost.findMany({
    where: { organizationId: orgId, projectId: project.id, postKey: { in: keys }, NOT: GOTO_ROWS },
    select: { id: true, postKey: true },
  });
  if (!rows.length) return { posts: [], idByKey };
  for (const r of rows) idByKey.set(r.postKey, r.id);
  const posts = await loadPosts(orgId, project.id, rulesOf(project), { id: { in: rows.map((r) => r.id) } });
  return { posts, idByKey };
}

export async function loadPostsForExport(orgId: string, id: string, scope: string): Promise<PostDTO[]> {
  const project = await requireProject(orgId, id);
  const only = scope === "all" ? undefined : scope === "answerable" ? { answerable: true } : { selected: true };
  return loadPosts(orgId, id, rulesOf(project), only);
}

export async function updatePosts(ctx: SdCtx, id: string, body: Record<string, unknown>): Promise<{ updated: number; skipped: number }> {
  await requireProject(ctx.orgId, id);
  const ids = body.ids;
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > MAX_POST_IDS || ids.some((x) => typeof x !== "string" || !x)) {
    throw new SdError(`เลือกโพสต์ได้ 1 ถึง ${MAX_POST_IDS} รายการต่อครั้ง`, 400);
  }
  const where = { id: { in: ids as string[] }, projectId: id, organizationId: ctx.orgId };

  const data: { workStatus?: string; assignee?: string | null; note?: string | null; finalReply?: string | null } = {};
  if ("workStatus" in body) {
    if (typeof body.workStatus !== "string" || !(WORK_STATUSES as readonly string[]).includes(body.workStatus)) throw new SdError("สถานะไม่ถูกต้อง", 400);
    data.workStatus = body.workStatus;
  }
  if ("assignee" in body) data.assignee = textField(body.assignee, "ผู้รับผิดชอบ", MAX_ASSIGNEE, false);
  if ("note" in body) data.note = textField(body.note, "หมายเหตุ", MAX_NOTE, false);
  if ("finalReply" in body) {
    if (ids.length !== 1) throw new SdError("แก้ข้อความตอบได้ทีละโพสต์", 400);
    data.finalReply = textField(body.finalReply, "ข้อความที่จะใช้ตอบ", MAX_FINAL_REPLY, false);
  }
  let selected: boolean | undefined;
  if ("selected" in body) {
    if (typeof body.selected !== "boolean") throw new SdError("ค่าการติ๊กไม่ถูกต้อง", 400);
    selected = body.selected;
  }
  const hasData = Object.keys(data).length > 0;
  if (!hasData && selected === undefined) throw new SdError("ไม่มีข้อมูลที่จะแก้ไข", 400);

  // Ready = the team chose this text, so the chosen text is stored with it. A post without any text is left alone.
  let skipped = 0;
  if (data.workStatus === "ready") {
    const rows = await prisma.sdPost.findMany({ where: { ...where, answerable: true }, select: { id: true, reply: true, finalReply: true } });
    const chosen = rows
      .map((r) => ({ id: r.id, text: ("finalReply" in data ? data.finalReply : r.finalReply)?.trim() || suggestedOf(parseAdvice(r.reply)) }))
      .filter((r): r is { id: string; text: string } => !!r.text);
    if (!chosen.length) throw new SdError("ยังไม่มีข้อความตอบให้เลือก กดแนะนำคำตอบ หรือพิมพ์ข้อความเองก่อน", 400, "no_reply");
    skipped = ids.length - chosen.length;
    await prisma.$transaction([
      ...chosen.map((c) => prisma.sdPost.updateMany({ where: { ...where, id: c.id }, data: { ...data, finalReply: c.text } })),
      ...(selected === undefined ? [] : [prisma.sdPost.updateMany({ where: selected ? { ...where, answerable: true } : where, data: { selected } })]),
    ]);
    return { updated: chosen.length, skipped };
  }

  const ops = [];
  if (hasData) ops.push(prisma.sdPost.updateMany({ where, data }));
  // Only a post that can be answered may be ticked; un-ticking is always allowed.
  if (selected !== undefined) {
    ops.push(prisma.sdPost.updateMany({ where: selected ? { ...where, answerable: true } : where, data: { selected } }));
  }
  const results = await prisma.$transaction(ops);
  // Clearing the text of a post that was ready takes the choice back.
  if ("finalReply" in data && !data.finalReply && data.workStatus === undefined) {
    await prisma.sdPost.updateMany({ where: { ...where, workStatus: "ready" }, data: { workStatus: "todo" } });
  }
  return { updated: results[0].count, skipped };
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
  return { searches: rows.map((r) => toSearchDTO(r)), skipped };
}

/**
 * A post nobody has worked on: not ticked, still "todo", no assignee, note, reply, image or read comments, and no job
 * running. A post sent from Google Alerts carries a note, so it never matches.
 */
export const UNTOUCHED_POST = {
  selected: false,
  workStatus: "todo",
  assignee: null,
  note: null,
  finalReply: null,
  reply: { equals: Prisma.DbNull },
  imageId: null,
  commentReadAt: null,
  commentStatus: { not: "running" },
  replyStatus: { not: "running" },
  imageStatus: { not: "running" },
} satisfies Prisma.SdPostWhereInput;

export interface DeleteSearchResult {
  /** Pulls of the keyword that were removed (the clicked one and its older pulls). */
  searches: number;
  /** Posts that only this keyword found and nobody had worked on. */
  removedPosts: number;
  /** Posts that only this keyword found but that the team has worked on; they stay in the table. */
  keptPosts: number;
}

/**
 * A queued or failed pull goes alone; its posts stay.
 * A finished keyword goes with every pull of it in the same language that is not running, and its ranks. The posts
 * that no other keyword found leave the table too, except those the team has worked on.
 */
export async function deleteSearch(orgId: string, searchId: string): Promise<DeleteSearchResult> {
  const s = await prisma.sdSearch.findFirst({ where: { id: searchId, organizationId: orgId } });
  if (!s) throw new SdError("ไม่พบการค้นหานี้", 404);
  if (s.status === "running") throw new SdError("keyword นี้กำลังดึงอยู่ รอให้เสร็จก่อนแล้วค่อยลบ", 409, "not_deletable");
  if (s.status !== "done") {
    await prisma.$transaction([
      prisma.sdRank.deleteMany({ where: { searchId: s.id } }),
      prisma.sdSearch.deleteMany({ where: { id: s.id, organizationId: orgId, status: { in: ["queued", "failed"] } } }),
    ]);
    return { searches: 1, removedPosts: 0, keptPosts: 0 };
  }

  const sameKeyword = { organizationId: orgId, projectId: s.projectId, language: s.language, keyword: { equals: s.keyword, mode: "insensitive" as const } };
  if (await prisma.sdSearch.count({ where: { ...sameKeyword, status: "running" } })) {
    throw new SdError("keyword นี้กำลังดึงใหม่อยู่ รอให้เสร็จก่อนแล้วค่อยลบ", 409, "not_deletable");
  }
  const pulls = await prisma.sdSearch.findMany({ where: { ...sameKeyword, status: { not: "running" } }, select: { id: true } });
  const pullIds = pulls.map((p) => p.id);
  const found = await prisma.sdRank.findMany({ where: { searchId: { in: pullIds } }, distinct: ["postId"], select: { postId: true } });
  const elsewhere = found.length
    ? await prisma.sdRank.findMany({
        where: { projectId: s.projectId, postId: { in: found.map((f) => f.postId) }, searchId: { notIn: pullIds } },
        distinct: ["postId"],
        select: { postId: true },
      })
    : [];
  const stays = new Set(elsewhere.map((e) => e.postId));
  const onlyHere = found.map((f) => f.postId).filter((id) => !stays.has(id));
  const postWhere = { id: { in: onlyHere }, organizationId: orgId, projectId: s.projectId };

  // The "untouched" test is part of the delete itself, so a post someone starts working on meanwhile is kept.
  const [, , removed] = await prisma.$transaction([
    prisma.sdRank.deleteMany({ where: { searchId: { in: pullIds } } }),
    prisma.sdSearch.deleteMany({ where: { id: { in: pullIds }, organizationId: orgId, status: { not: "running" } } }),
    onlyHere.length ? prisma.sdPost.deleteMany({ where: { ...postWhere, ...UNTOUCHED_POST } }) : prisma.sdPost.deleteMany({ where: { id: { in: [] } } }),
  ]);
  if (removed.count > 0) {
    const left = await prisma.sdPost.findMany({ where: postWhere, select: { id: true } });
    const leftSet = new Set(left.map((p) => p.id));
    const gone = onlyHere.filter((id) => !leftSet.has(id));
    await prisma.$transaction([
      prisma.sdComment.deleteMany({ where: { organizationId: orgId, postId: { in: gone } } }),
      prisma.sdImage.deleteMany({ where: { organizationId: orgId, postId: { in: gone } } }),
    ]);
  }
  return { searches: pullIds.length, removedPosts: removed.count, keptPosts: onlyHere.length - removed.count };
}
