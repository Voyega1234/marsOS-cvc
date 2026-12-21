/**
 * Seeding: reads the comments of posts the user picked, stores them, and works out who is mentioned.
 *
 * Posts are claimed with a conditional update before anything is paid for, so a double click or a second tab never
 * reads the same post twice. Every claimed post ends as done or failed. A failed re-read keeps the older comments.
 */
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { logAIJob } from "@/lib/logAIJob";
import { hasApify } from "./apify";
import { readCommentBatch, type BatchRequest, type BatchResult } from "./comment-sources";
import type { PostRead } from "./normalize-comments";
import { analyseMentions, buildAuthorIndex, buildTargets, type CommentLite } from "./mentions";
import { cleanAliases, cleanCompetitors } from "./clean";
import {
  COMMENTS_PER_POST,
  COMMENT_BATCH,
  DEFAULT_COMMENTS_PER_POST,
  PLATFORM_LABEL,
  canReadComments,
  type JobStatus,
  type Platform,
} from "./types";
import { SdError, roundUsd } from "./util";

/** Longer than the routes' 300 s limit, so a job that is still alive is never marked as failed. */
const STALE_MS = 10 * 60_000;

export interface CommentDeps {
  apifyReady: () => boolean;
  read: (req: BatchRequest) => Promise<BatchResult>;
}
const realDeps: CommentDeps = { apifyReady: hasApify, read: readCommentBatch };

/** Jobs whose server process died stay "running" for ever; this turns them into failed ones that can be retried. */
export async function failStalePostJobs(orgId: string, projectId: string, now: Date = new Date()): Promise<void> {
  const before = new Date(now.getTime() - STALE_MS);
  const base = { organizationId: orgId, projectId };
  const text = (what: string) => `${what}หยุดกลางทาง กดลองใหม่ได้ (รอบที่หยุดอาจถูกคิดเงินไปแล้ว)`;
  await prisma.$transaction([
    prisma.sdPost.updateMany({
      where: { ...base, commentStatus: "running", commentStartedAt: { lt: before } },
      data: { commentStatus: "failed", commentError: text("การอ่าน comment "), commentRun: null },
    }),
    prisma.sdPost.updateMany({
      where: { ...base, replyStatus: "running", replyStartedAt: { lt: before } },
      data: { replyStatus: "failed", replyError: text("การเขียนคำตอบ"), replyRun: null },
    }),
    prisma.sdPost.updateMany({
      where: { ...base, imageStatus: "running", imageStartedAt: { lt: before } },
      data: { imageStatus: "failed", imageError: text("การสร้างรูป"), imageRun: null },
    }),
  ]);
}

export interface CommentRequest {
  ids: string[];
  perPost: number;
  reread: boolean;
}

export function parseCommentRequest(body: Record<string, unknown>): CommentRequest {
  const ids = body.ids;
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > COMMENT_BATCH || ids.some((x) => typeof x !== "string" || !x)) {
    throw new SdError(`อ่าน comment ได้ 1 ถึง ${COMMENT_BATCH} โพสต์ต่อครั้ง`, 400);
  }
  const perPost = body.perPost === undefined ? DEFAULT_COMMENTS_PER_POST : body.perPost;
  if (!(COMMENTS_PER_POST as readonly unknown[]).includes(perPost)) throw new SdError(`จำนวน comment ต่อโพสต์ต้องเป็น ${COMMENTS_PER_POST.join(", ")}`, 400);
  return { ids: Array.from(new Set(ids as string[])), perPost: perPost as number, reread: body.reread === true };
}

export interface CommentRunResult {
  results: Array<{ id: string; status: JobStatus; error: string | null; read: number }>;
  /** Ticked posts that were already running or already read. */
  skipped: number;
}

export async function readComments(
  who: { orgId: string; userId: string },
  projectId: string,
  body: Record<string, unknown>,
  deps: CommentDeps = realDeps,
): Promise<CommentRunResult> {
  const { ids, perPost, reread } = parseCommentRequest(body);
  const project = await prisma.sdProject.findFirst({ where: { id: projectId, organizationId: who.orgId, archived: false }, select: { id: true } });
  if (!project) throw new SdError("ไม่พบโปรเจกต์นี้", 404);

  const asked = await prisma.sdPost.findMany({
    where: { id: { in: ids }, projectId, organizationId: who.orgId, answerable: true },
    select: { id: true, platform: true },
  });
  if (!asked.length) throw new SdError("ไม่พบโพสต์ที่อ่าน comment ได้", 404);
  const platforms = new Set(asked.map((p) => p.platform));
  if (platforms.size > 1) throw new SdError("อ่าน comment ได้ทีละแพลตฟอร์มต่อครั้ง", 400);
  const platform = asked[0].platform as Platform;
  if (!canReadComments(platform)) throw new SdError(`ยังอ่าน comment ของ ${PLATFORM_LABEL[platform] ?? platform} ไม่ได้`, 400);
  if (platform !== "pantip" && !deps.apifyReady()) throw new SdError("เซิร์ฟเวอร์นี้ยังไม่ได้ตั้งค่า APIFY_TOKEN", 503, "provider_missing");

  const token = randomUUID();
  await prisma.sdPost.updateMany({
    where: {
      id: { in: asked.map((p) => p.id) },
      projectId,
      organizationId: who.orgId,
      commentStatus: { in: reread ? ["none", "failed", "done"] : ["none", "failed"] },
    },
    data: { commentStatus: "running", commentRun: token, commentStartedAt: new Date(), commentError: null },
  });
  const posts = await prisma.sdPost.findMany({
    where: { commentRun: token, projectId, organizationId: who.orgId },
    select: { id: true, url: true, postKey: true, commentHint: true },
  });
  if (!posts.length) throw new SdError("โพสต์ที่เลือกกำลังอ่านอยู่หรืออ่านแล้ว", 409, "not_runnable");

  let batch: BatchResult;
  try {
    batch = await deps.read({ platform, posts, perPost, salt: projectId });
  } catch (e) {
    console.error("[seeding] reading comments failed:", e instanceof Error ? e.message : e);
    batch = { reads: new Map(), errors: new Map(), error: "อ่าน comment ไม่สำเร็จ", costUsd: 0, paid: platform !== "pantip" };
  }

  const rows = (r: PostRead | undefined) => (r ? r.comments.length : 0);
  const allRows = posts.reduce((n, p) => n + rows(batch.reads.get(p.id)), 0);
  const costOf = (id: string) => roundUsd(allRows ? (batch.costUsd * rows(batch.reads.get(id))) / allRows : batch.costUsd / posts.length);

  const results: CommentRunResult["results"] = [];
  for (const p of posts) {
    const read = batch.reads.get(p.id);
    let error = readProblem(read, batch.errors.get(p.id) ?? null, batch.error);
    if (!error && read) {
      try {
        await saveRead({ orgId: who.orgId, projectId, postId: p.id, token }, read, costOf(p.id));
      } catch (e) {
        console.error("[seeding] could not save comments:", e instanceof Error ? e.message : e);
        error = "อ่าน comment ได้แต่บันทึกไม่สำเร็จ กดลองใหม่ได้";
      }
    }
    if (error) {
      await prisma.sdPost.updateMany({
        where: { id: p.id, commentRun: token },
        data: { commentStatus: "failed", commentError: error.slice(0, 500), commentRun: null, commentCostUsd: { increment: costOf(p.id) } },
      });
    }
    results.push({ id: p.id, status: error ? "failed" : "done", error, read: error ? 0 : rows(read) });
  }

  if (batch.paid) {
    const failed = results.filter((r) => r.status === "failed").length;
    await logAIJob({
      organizationId: who.orgId,
      jobType: "SEEDING_COMMENTS",
      modelProvider: "apify",
      modelName: platform,
      status: failed === results.length ? "FAILED" : "SUCCESS",
      externalCost: roundUsd(batch.costUsd),
      externalCalls: 1,
      externalApi: "apify",
      errorMessage: batch.error ?? (failed ? `อ่านไม่ได้ ${failed} จาก ${results.length} โพสต์` : undefined),
      createdById: who.userId,
      inputSummary: `${platform} · ${posts.length} โพสต์ · สูงสุด ${perPost} comment/โพสต์ · ได้ ${allRows}`,
    });
  }

  try {
    await recomputeMentions(who.orgId, projectId);
  } catch (e) {
    // The comments are safe; the next read or a change of the brand list works the mentions out again.
    console.error("[seeding] could not work out mentions:", e instanceof Error ? e.message : e);
  }
  return { results, skipped: ids.length - posts.length };
}

/** Null when the read can be stored. */
export function readProblem(read: PostRead | undefined, own: string | null, batch: string | null): string | null {
  if (own) return own;
  if (read && read.comments.length) return null;
  if (read?.answered) {
    return read.total ? `โพสต์นี้มี ${read.total} comment แต่อ่านไม่ได้` : null;
  }
  return batch ?? "ไม่ได้ comment กลับมา (โพสต์อาจไม่มี comment หรือไม่เปิดสาธารณะ)";
}

/** Different people; a comment without a known writer counts as one person. */
export function countPeople(comments: Array<{ authorKey: string | null }>): number {
  const keys = new Set<string>();
  let unknown = 0;
  for (const c of comments) {
    if (c.authorKey) keys.add(c.authorKey);
    else unknown++;
  }
  return keys.size + unknown;
}

async function saveRead(at: { orgId: string; projectId: string; postId: string; token: string }, read: PostRead, costUsd: number): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const mine = await tx.sdPost.updateMany({
      where: { id: at.postId, commentRun: at.token },
      data: {
        commentStatus: "done",
        commentError: null,
        commentRun: null,
        commentReadAt: new Date(),
        commentReadCount: read.comments.length,
        commentTotal: read.total,
        commenters: countPeople(read.comments),
        commentCostUsd: { increment: costUsd },
        ...(read.body ? { postBody: read.body } : {}),
      },
    });
    // Declared dead and retried meanwhile: the newer run owns the post.
    if (mine.count === 0) return;
    await tx.sdComment.deleteMany({ where: { postId: at.postId } });
    if (read.comments.length) {
      await tx.sdComment.createMany({
        data: read.comments.map((c, i) => ({
          organizationId: at.orgId,
          projectId: at.projectId,
          postId: at.postId,
          externalId: c.externalId?.slice(0, 300) ?? null,
          authorKey: c.authorKey,
          text: c.text,
          likes: c.likes,
          isReply: c.isReply,
          postedAt: c.postedAt,
          position: i,
        })),
      });
    }
  });
}

/** Works out again who is mentioned, for every post whose comments were read. Free: no AI, no provider. */
export async function recomputeMentions(orgId: string, projectId: string): Promise<void> {
  const project = await prisma.sdProject.findFirst({
    where: { id: projectId, organizationId: orgId },
    select: { brandName: true, brandAliases: true, competitors: true },
  });
  if (!project) return;
  const [posts, comments] = await Promise.all([
    prisma.sdPost.findMany({
      where: { projectId, organizationId: orgId, commentReadAt: { not: null } },
      select: { id: true, title: true, description: true, postBody: true, mentions: true },
    }),
    prisma.sdComment.findMany({ where: { projectId, organizationId: orgId }, select: { postId: true, authorKey: true, text: true }, orderBy: { position: "asc" } }),
  ]);
  const targets = buildTargets({
    brandName: project.brandName,
    brandAliases: cleanAliases(project.brandAliases),
    competitors: cleanCompetitors(project.competitors),
  });
  const index = buildAuthorIndex(comments, targets);
  const byPost = new Map<string, CommentLite[]>();
  for (const c of comments) {
    const list = byPost.get(c.postId);
    if (list) list.push(c);
    else byPost.set(c.postId, [c]);
  }
  const updates = posts.flatMap((p) => {
    const next = analyseMentions({
      postText: [p.title, p.description, p.postBody].filter(Boolean).join("\n"),
      comments: byPost.get(p.id) ?? [],
      targets,
      index,
    });
    if (sameJson(next, p.mentions)) return [];
    return [prisma.sdPost.updateMany({ where: { id: p.id }, data: { mentions: next as unknown as object } })];
  });
  for (let i = 0; i < updates.length; i += 50) await prisma.$transaction(updates.slice(i, i + 50));
}

/** Postgres returns the keys of a JSON value in its own order. */
function sameJson(a: unknown, b: unknown): boolean {
  const norm = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(norm)
      : v && typeof v === "object"
        ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => (x < y ? -1 : 1)).map(([k, x]) => [k, norm(x)]))
        : v;
  return JSON.stringify(norm(a)) === JSON.stringify(norm(b));
}

