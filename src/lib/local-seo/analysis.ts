/**
 * Local SEO — AI analysis of one scan: why the leading competitors rank and what our business lacks.
 * The model only sees data already stored in the database; one OpenRouter call per run.
 */
import type { LsAnalysis, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { OR_MODELS, orChat, type ORUsage } from "@/lib/openrouter";
import { LS_COST } from "./config";
import { loadCompetitors } from "./competitors";
import { loadReviews } from "./reviews";
import type { LsCtx } from "./server";
import { LsError, roundUsd } from "./util";
import { budgetState, recordUsage } from "./usage";
import type { AnalysesResponse, AnalysisDTO, AnalysisResult, CompetitorDTO, KeywordSummary, PlaceReviewsDTO } from "./types";

const MIN_BUDGET_USD = LS_COST.analysis;
const COMPETITORS_SENT = 5;
const REVIEW_TEXTS_PER_PLACE = 6;
const REVIEW_TEXT_MAX = 240;
const MAX_TOKENS = 8000;
/** orChat gives up after this long, inside the route's maxDuration of 60 seconds. */
const CALL_TIMEOUT_MS = 50_000;
/** A RUNNING row younger than this blocks a second run for the same shop. */
const RUNNING_WINDOW_MS = 90_000;
/** A RUNNING row older than this belongs to a worker that died; it is shown as failed. */
const RUNNING_STALE_MS = 3 * 60_000;
const TRUNCATED_MESSAGE = "คำตอบของ AI ยาวเกินไปจนถูกตัด";

type Level = "high" | "medium" | "low";

function profile(c: CompetitorDTO, reviews: PlaceReviewsDTO | undefined) {
  return {
    name: c.title,
    isUs: c.isUs,
    category: c.category,
    additionalCategories: c.additionalCategories.slice(0, 6),
    rating: c.rating,
    reviewCount: c.votesCount,
    photoCount: c.totalPhotos,
    claimed: c.isClaimed,
    hasWebsite: Boolean(c.domain),
    hasOpeningHours: c.hasHours,
    grid: {
      pointsInTop20: c.appearances,
      shareOfPoints: Math.round(c.share * 100) / 100,
      avgRank: c.avgRank,
      pointsInTop3: c.top3,
    },
    reviews:
      reviews && reviews.status === "DONE" && reviews.stored > 0
        ? {
            storedReviews: reviews.stored,
            avgRating: reviews.avgRating,
            ownerReplyRate: reviews.ownerReplyRate == null ? null : Math.round(reviews.ownerReplyRate * 100) / 100,
            reviewsLast90Days: reviews.recent90d,
            topics: reviews.topics.slice(0, 8).map((t) => ({ topic: t.topic, mentions: t.count, avgScore1to5: t.avg })),
            sampleTexts: reviews.samples
              .filter((r) => r.text)
              .slice(0, REVIEW_TEXTS_PER_PLACE)
              .map((r) => ({ rating: r.rating, text: (r.text ?? "").slice(0, REVIEW_TEXT_MAX) })),
          }
        : null,
  };
}

const SHAPE = `{
  "summary": "2-3 sentences",
  "competitorStrengths": [ { "title": "short", "detail": "what they do better, with numbers from the data", "who": ["business name", ...] } ],
  "gaps": [ { "title": "short", "detail": "what our business lacks", "evidence": "the numbers from the data that show it" } ],
  "actions": [ { "title": "short", "detail": "what to do", "impact": "high" | "medium" | "low", "effort": "high" | "medium" | "low" } ],
  "sentiment": [ { "place": "business name", "isUs": true | false, "positive": ["what customers like", ...], "negative": ["what customers dislike", ...] } ]
}`;

export function buildPrompt(data: unknown): string {
  return [
    "You are a local SEO analyst for a Google Maps geo-grid rank tracker. You get stored data about one business (isUs: true) and its strongest competitors in the same area.",
    "",
    "Rules:",
    "- Answer only from the data given. Never invent facts or numbers. Do not quote a number that is not in the data.",
    "- When the data is not enough (for example no reviews were collected for a business), say so plainly instead of guessing, and leave that part empty.",
    "- Write every string value in Thai, in plain wording a marketing team understands. No emoji.",
    "- Compare our business with the competitors on rating, review count, photos, claimed profile, website, opening hours, categories and grid position.",
    "- Return one JSON object only, exactly this shape, with these limits: at most 5 competitorStrengths, 6 gaps, 6 actions (most important first), and one sentiment entry for each business that has reviews.",
    SHAPE,
    "",
    "Data (JSON):",
    JSON.stringify(data),
  ].join("\n");
}

const cut = (v: unknown, max: number): string => (typeof v === "string" ? v.trim().slice(0, max) : "");
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const level = (v: unknown): Level => (v === "high" || v === "medium" || v === "low" ? v : "medium");
const strList = (v: unknown, maxItems: number, maxLen: number): string[] =>
  arr(v).map((x) => cut(x, maxLen)).filter(Boolean).slice(0, maxItems);

/** Reads the model's reply. Returns null when it holds no usable JSON object. */
export function parseAnalysis(raw: string, ourTitle: string): AnalysisResult | null {
  let s = raw.trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) s = fence[1].trim();
  const a = s.indexOf("{");
  const b = s.lastIndexOf("}");
  if (a < 0 || b <= a) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(s.slice(a, b + 1));
  } catch {
    return null;
  }
  const o = obj(parsed);
  const result: AnalysisResult = {
    summary: cut(o.summary, 900),
    competitorStrengths: arr(o.competitorStrengths)
      .map((x) => {
        const e = obj(x);
        return { title: cut(e.title, 140), detail: cut(e.detail, 700), who: strList(e.who, 5, 100) };
      })
      .filter((x) => x.title || x.detail)
      .slice(0, 5),
    gaps: arr(o.gaps)
      .map((x) => {
        const e = obj(x);
        return { title: cut(e.title, 140), detail: cut(e.detail, 700), evidence: cut(e.evidence, 500) };
      })
      .filter((x) => x.title || x.detail)
      .slice(0, 6),
    actions: arr(o.actions)
      .map((x) => {
        const e = obj(x);
        return { title: cut(e.title, 140), detail: cut(e.detail, 700), impact: level(e.impact), effort: level(e.effort) };
      })
      .filter((x) => x.title || x.detail)
      .slice(0, 6),
    sentiment: arr(o.sentiment)
      .map((x) => {
        const e = obj(x);
        const place = cut(e.place, 140);
        return {
          place,
          isUs: e.isUs === true || (place !== "" && place === ourTitle),
          positive: strList(e.positive, 5, 200),
          negative: strList(e.negative, 5, 200),
        };
      })
      .filter((x) => x.place)
      .slice(0, 6),
  };
  const empty = !result.summary && !result.competitorStrengths.length && !result.gaps.length && !result.actions.length && !result.sentiment.length;
  return empty ? null : result;
}

export function toAnalysisDTO(r: LsAnalysis, now: number = Date.now()): AnalysisDTO {
  const staleRunning = r.status === "RUNNING" && now - r.createdAt.getTime() > RUNNING_STALE_MS;
  const status: AnalysisDTO["status"] = r.status === "RUNNING" && !staleRunning ? "RUNNING" : r.status === "FAILED" || staleRunning ? "FAILED" : "DONE";
  return {
    id: r.id,
    status,
    scanId: r.scanId,
    keywordId: r.keywordId,
    model: r.model,
    result: r.result && typeof r.result === "object" ? (r.result as unknown as AnalysisResult) : null,
    costUsd: r.costUsd,
    error: staleRunning ? "การวิเคราะห์ไม่เสร็จสมบูรณ์" : r.error,
    createdAt: r.createdAt.toISOString(),
  };
}

function summaryFor(scanSummary: { keywords: KeywordSummary[]; overall: KeywordSummary } | null, keywordId: string | null): KeywordSummary | null {
  if (!scanSummary) return null;
  if (keywordId) return scanSummary.keywords.find((k) => k.keywordId === keywordId) ?? null;
  return scanSummary.overall;
}

export async function runAnalysis(
  ctx: LsCtx,
  input: { locationId: string; scanId: string; keywordId?: string | null },
): Promise<AnalysisDTO> {
  const comp = await loadCompetitors(ctx.orgId, input.locationId, input.scanId, input.keywordId ?? null);
  if (!comp.scanId || comp.scanId !== input.scanId) throw new LsError("ไม่พบผลสแกนที่เลือก", 404);
  const scan = comp.scans.find((s) => s.id === comp.scanId) ?? null;
  const keywordId = comp.keywordId;
  const us = comp.competitors.find((c) => c.isUs) ?? null;
  const rivals = comp.competitors.filter((c) => !c.isUs).slice(0, COMPETITORS_SENT);
  if (!us || !rivals.length) throw new LsError("ยังไม่มีข้อมูลคู่แข่งพอให้วิเคราะห์ (ต้องสแกนให้เสร็จก่อน)", 400);

  const budget = await budgetState(ctx.orgId);
  if (budget.remainingUsd < MIN_BUDGET_USD) throw new LsError("งบ Local SEO ของเดือนนี้เต็มแล้ว", 402, "budget_exceeded");

  const reviews = await loadReviews(ctx.orgId, input.locationId, [us.placeId, ...rivals.map((r) => r.placeId)]);
  const reviewsOf = new Map(reviews.places.map((p) => [p.placeId, p]));
  const keywordName = keywordId ? comp.location.keywords.find((k) => k.id === keywordId)?.keyword ?? null : null;
  const data = {
    keyword: keywordName ?? "all keywords together",
    gridPointsWithResult: comp.points,
    scanSummary: summaryFor(scan?.summary ?? null, keywordId),
    ourBusiness: profile(us, reviewsOf.get(us.placeId)),
    competitors: rivals.map((r) => profile(r, reviewsOf.get(r.placeId))),
  };

  const model = OR_MODELS.default();

  // Claim before paying: a RUNNING row blocks a second click (or a second tab) for the same shop.
  const recentCutoff = () => new Date(Date.now() - RUNNING_WINDOW_MS);
  const busyMessage = "กำลังวิเคราะห์อยู่ รอสักครู่";
  const alreadyRunning = await prisma.lsAnalysis.findFirst({
    where: { organizationId: ctx.orgId, locationId: input.locationId, status: "RUNNING", createdAt: { gte: recentCutoff() } },
    select: { id: true },
  });
  if (alreadyRunning) throw new LsError(busyMessage, 409);
  const claim = await prisma.lsAnalysis.create({
    data: {
      organizationId: ctx.orgId,
      locationId: input.locationId,
      scanId: comp.scanId,
      keywordId,
      status: "RUNNING",
      model,
      costUsd: 0,
      createdById: ctx.userId,
    },
  });
  // Two requests that passed the check together: the older row (id breaks a tie) keeps the claim.
  const rival = await prisma.lsAnalysis.findFirst({
    where: {
      organizationId: ctx.orgId,
      locationId: input.locationId,
      status: "RUNNING",
      createdAt: { gte: recentCutoff() },
      id: { not: claim.id },
      OR: [{ createdAt: { lt: claim.createdAt } }, { createdAt: claim.createdAt, id: { lt: claim.id } }],
    },
    select: { id: true },
  });
  if (rival) {
    await prisma.lsAnalysis.delete({ where: { id: claim.id } }).catch(() => undefined);
    throw new LsError(busyMessage, 409);
  }

  let usage: ORUsage | null = null;
  let text = "";
  let callError: string | null = null;
  let finishReason: string | undefined;
  try {
    const r = await orChat({
      trace: "local_seo_analysis",
      prompt: buildPrompt(data),
      model,
      jsonMode: true,
      temperature: 0.3,
      maxTokens: MAX_TOKENS,
      timeoutMs: CALL_TIMEOUT_MS,
    });
    usage = r.usage;
    text = r.text;
    finishReason = r.finishReason;
  } catch (e) {
    callError = e instanceof Error ? e.message : "AI error";
    usage = (e as { usage?: ORUsage } | null)?.usage ?? null;
    finishReason = (e as { finishReason?: string } | null)?.finishReason;
  }

  const costUsd = roundUsd(Math.max(0, Number(usage?.costUsd) || 0));
  const tokens = usage?.totalTokens ? Math.round(usage.totalTokens) : null;
  const parsed = callError ? null : parseAnalysis(text, us.title);
  const truncated = finishReason === "length";
  const error = parsed ? null : truncated ? TRUNCATED_MESSAGE : callError ?? "AI ตอบกลับมาในรูปแบบที่อ่านไม่ได้";

  let row: LsAnalysis;
  try {
    row = await prisma.lsAnalysis.update({
      where: { id: claim.id },
      data: {
        status: parsed ? "DONE" : "FAILED",
        result: parsed ? (parsed as unknown as Prisma.InputJsonValue) : undefined,
        costUsd,
        tokens,
        error: error ? error.slice(0, 500) : null,
      },
    });
  } finally {
    // The call was paid even when the reply is unusable or the row could not be saved.
    await recordUsage({
      orgId: ctx.orgId,
      kind: "ai",
      calls: 1,
      costUsd,
      model,
      tokens,
      userId: ctx.userId,
      locationId: input.locationId,
      scanId: comp.scanId,
      note: "analysis",
      error,
    });
  }
  if (callError) throw new LsError("เรียก AI ไม่สำเร็จ ลองใหม่อีกครั้งในอีกสักครู่", 502);
  return toAnalysisDTO(row);
}

export async function loadAnalyses(orgId: string, locationId: string): Promise<AnalysesResponse> {
  const loc = await prisma.lsLocation.findFirst({ where: { id: locationId, organizationId: orgId, archived: false }, select: { id: true } });
  if (!loc) throw new LsError("ไม่พบร้านนี้", 404);
  const rows = await prisma.lsAnalysis.findMany({
    where: { organizationId: orgId, locationId },
    orderBy: { createdAt: "desc" },
    take: 10,
  });
  return { analyses: rows.map(toAnalysisDTO) };
}
