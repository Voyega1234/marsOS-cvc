/**
 * Seeding: runs one queued search. This is the only place of phase 1 that spends money.
 *
 * The row is claimed with a conditional update before the paid call, so two requests for the same search
 * (double click, two open tabs) never pay twice. Whatever happens after the claim, the row ends as done or failed.
 */
import { prisma } from "@/lib/prisma";
import { logAIJob } from "@/lib/logAIJob";
import { hasDfsCreds } from "@/lib/dfsClient";
import { buildHits } from "./classify";
import { fetchSerp, type SerpQuery, type SerpResult } from "./serp";
import type { Depth, SearchLanguage, SearchStatus, SerpHit } from "./types";
import { SdError, roundUsd } from "./util";

export interface SearchDeps {
  ready: () => boolean;
  fetchSerp: (q: SerpQuery) => Promise<SerpResult>;
}

const realDeps: SearchDeps = { ready: hasDfsCreds, fetchSerp };

/** Longer than the route's 300 s limit, so a search that is still alive is never marked as failed. */
const STALE_MS = 10 * 60_000;

/** A search whose server process died stays "running" for ever; this turns it into a failed one that can be retried. */
export async function failStaleSearches(orgId: string, projectId: string, now: Date = new Date()): Promise<void> {
  await prisma.sdSearch.updateMany({
    where: { organizationId: orgId, projectId, status: "running", startedAt: { lt: new Date(now.getTime() - STALE_MS) } },
    data: { status: "failed", error: "การดึงอันดับหยุดกลางทาง กดลองใหม่ได้ (รอบที่หยุดอาจถูกคิดเงินไปแล้ว)", finishedAt: now },
  });
}

export async function runSearch(
  who: { orgId: string; userId: string },
  searchId: string,
  deps: SearchDeps = realDeps,
): Promise<{ status: SearchStatus; error: string | null }> {
  if (!deps.ready()) throw new SdError("เซิร์ฟเวอร์นี้ยังไม่ได้ตั้งค่า DataForSEO", 503, "provider_missing");

  const search = await prisma.sdSearch.findFirst({ where: { id: searchId, organizationId: who.orgId } });
  if (!search) throw new SdError("ไม่พบการค้นหานี้", 404);

  const claimedAt = new Date();
  const claim = await prisma.sdSearch.updateMany({
    where: { id: search.id, organizationId: who.orgId, status: { in: ["queued", "failed"] } },
    data: { status: "running", startedAt: claimedAt, finishedAt: null, error: null },
  });
  if (claim.count === 0) throw new SdError("การค้นหานี้กำลังทำงานหรือเสร็จแล้ว", 409, "not_runnable");

  const res = await deps.fetchSerp({
    keyword: search.keyword,
    language: search.language as SearchLanguage,
    depth: search.depth as Depth,
  });

  let error = res.ok ? null : `ดึงอันดับไม่สำเร็จ: ${res.error}`.slice(0, 500);
  let hits: SerpHit[] = [];
  if (res.ok) {
    try {
      hits = buildHits(res.items);
      if (res.items.length > 0 && hits.length === 0) {
        error = "Google ส่งลิงก์แบบซ่อนปลายทางมาทั้งหมด จึงไม่รู้ว่าเป็นโพสต์ไหน (รอบนี้ถูกคิดเงินแล้ว) กดลองใหม่ได้";
      } else {
        await saveHits({ orgId: who.orgId, projectId: search.projectId, searchId: search.id }, hits);
      }
    } catch (e) {
      console.error("[seeding] could not save a search:", e instanceof Error ? e.message : e);
      error = "ดึงอันดับสำเร็จแต่บันทึกไม่สำเร็จ (รอบนี้ถูกคิดเงินแล้ว) กดลองใหม่ได้";
    }
  }

  await logAIJob({
    organizationId: who.orgId,
    jobType: "SEEDING_SERP",
    modelProvider: "dataforseo",
    modelName: "google-organic",
    status: error ? "FAILED" : "SUCCESS",
    externalCost: roundUsd(res.costUsd),
    externalCalls: 1,
    externalApi: "dataforseo",
    errorMessage: error ?? undefined,
    createdById: who.userId,
    inputSummary: `${search.keyword} · ${search.language} · top ${search.depth}`,
  });

  const status: SearchStatus = error ? "failed" : "done";
  // startedAt is part of the condition: if this run was declared dead and retried, the newer run owns the row.
  const finished = await prisma.sdSearch.updateMany({
    where: { id: search.id, status: "running", startedAt: claimedAt },
    data: {
      status,
      error,
      finishedAt: new Date(),
      costUsd: { increment: roundUsd(res.costUsd) },
      ...(error ? {} : { organicCount: hits.length, answerableCount: hits.filter((h) => h.answerable).length }),
    },
  });
  if (!error && finished.count === 1) await dropOlderPulls(who.orgId, search);
  return { status, error };
}

/**
 * A new pull of a keyword replaces the older ones of the same keyword and language, so the list keeps one row per
 * keyword. The table already shows only the newest finished pull; posts stay as they are.
 */
async function dropOlderPulls(orgId: string, s: { id: string; projectId: string; keyword: string; language: string; createdAt: Date }): Promise<void> {
  try {
    const older = await prisma.sdSearch.findMany({
      where: {
        organizationId: orgId,
        projectId: s.projectId,
        language: s.language,
        keyword: { equals: s.keyword, mode: "insensitive" },
        id: { not: s.id },
        status: { in: ["done", "failed"] },
        createdAt: { lt: s.createdAt },
      },
      select: { id: true },
    });
    if (!older.length) return;
    const ids = older.map((o) => o.id);
    await prisma.$transaction([
      prisma.sdRank.deleteMany({ where: { searchId: { in: ids } } }),
      prisma.sdSearch.deleteMany({ where: { id: { in: ids }, organizationId: orgId, status: { in: ["done", "failed"] } } }),
    ]);
  } catch (e) {
    console.error("[seeding] could not remove older pulls:", e instanceof Error ? e.message : e);
  }
}

/**
 * Adds the posts this project does not have yet and stores the ranks of this search.
 * A post that is already there keeps its tick, status, assignee and note; only what Google shows is refreshed.
 */
async function saveHits(at: { orgId: string; projectId: string; searchId: string }, hits: SerpHit[]): Promise<void> {
  const keys = hits.map((h) => h.postKey);
  await prisma.sdPost.createMany({
    data: hits.map((h) => ({
      organizationId: at.orgId,
      projectId: at.projectId,
      postKey: h.postKey,
      url: h.url,
      platform: h.platform,
      kind: h.kind,
      answerable: h.answerable,
      title: h.title,
      description: h.description,
      domain: h.domain,
      commentHint: h.commentHint,
    })),
    skipDuplicates: true,
  });
  const posts = await prisma.sdPost.findMany({
    where: { projectId: at.projectId, postKey: { in: keys } },
    select: { id: true, postKey: true, title: true, commentHint: true },
  });
  const byKey = new Map(posts.map((p) => [p.postKey, p]));

  const refresh = hits.flatMap((h) => {
    const p = byKey.get(h.postKey);
    if (!p) return [];
    const hint = h.commentHint ?? p.commentHint;
    if (p.title === h.title && p.commentHint === hint) return [];
    return [prisma.sdPost.update({ where: { id: p.id }, data: { title: h.title, commentHint: hint } })];
  });

  await prisma.$transaction([
    ...refresh,
    prisma.sdRank.deleteMany({ where: { searchId: at.searchId } }),
    prisma.sdRank.createMany({
      data: hits.flatMap((h) => {
        const p = byKey.get(h.postKey);
        return p ? [{ searchId: at.searchId, postId: p.id, projectId: at.projectId, rank: h.rank }] : [];
      }),
    }),
  ]);
}
