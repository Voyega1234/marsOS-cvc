/**
 * Local SEO — Google reviews of a business, collected through DataForSEO review tasks.
 *   requestReviews  paid: posts one task per place (claimed in the database first so two clicks never pay twice)
 *   pollReviews     free: reads finished tasks into ls_reviews
 *   loadReviews     free: stored data only
 */
import type { LsPlace, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { dfsBilledCost, dfsCostOfError, dfsGet, dfsPost, hasDfsCreds } from "@/lib/dfsClient";
import { LS_COST, LS_LIMITS, REVIEWS_DEPTH } from "./config";
import type { LsCtx } from "./server";
import { LsError, mapLimit } from "./util";
import { budgetState, recordUsage } from "./usage";
import type { PlaceReviewsDTO, ReviewDTO, ReviewsResponse, TopicSentimentDTO } from "./types";

const PENDING_REUSE_MS = 30 * 60_000;
const FRESH_MS = 7 * 24 * 3_600_000;
const SAMPLE_MAX = 8;
const SAMPLE_TEXT_MAX = 400;
const TEXT_MAX = 4000;
const TOPICS_MAX = 10;
/** Newest reviews read per place when building the response. */
const REVIEWS_READ_PER_PLACE = 60;

const TASK_OK = 20000;
const TASK_CREATED = 20100;
const NO_RESULTS = 40102;
/** 40601 task handed, 40602 task in queue: not finished yet. */
const STILL_WORKING = new Set([40601, 40602]);

interface DfsReviewTask {
  id?: string;
  status_code?: number;
  status_message?: string;
  data?: { tag?: string };
  result?: Array<{ reviews_count?: number; rating?: { value?: number }; items?: unknown[] | null }> | null;
}
interface DfsReviewResponse {
  cost?: number;
  tasks?: DfsReviewTask[];
}

/** A timeout or network failure: the request may have reached DataForSEO, so nothing is known about billing. */
export function isNetworkError(e: unknown): boolean {
  if (!e || typeof e !== "object") return false;
  const name = (e as { name?: unknown }).name;
  if (name === "TimeoutError" || name === "AbortError" || name === "TypeError") return true;
  const msg = e instanceof Error ? e.message : "";
  return /fetch failed|timed? ?out|aborted|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket hang up/i.test(msg);
}

async function ownedLocation(orgId: string, locationId: string) {
  const loc = await prisma.lsLocation.findFirst({ where: { id: locationId, organizationId: orgId, archived: false } });
  if (!loc) throw new LsError("ไม่พบร้านนี้", 404);
  return loc;
}

function cleanIds(placeIds: unknown, max: number): string[] {
  const list = Array.isArray(placeIds) ? placeIds : [];
  const out: string[] = [];
  for (const v of list) {
    if (typeof v !== "string") continue;
    const id = v.trim();
    if (id && !out.includes(id)) out.push(id);
  }
  if (out.length > max) throw new LsError(`เลือกได้ไม่เกิน ${max} ร้านต่อครั้ง`, 400);
  return out;
}

/** "2026-11-30 08:15:22 +00:00" → Date. null when it cannot be read. */
export function parseReviewTime(raw: unknown): Date | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const s = raw.trim().replace(/^(\S+) (\S+) ([+-]\d\d:?\d\d)$/, "$1T$2$3");
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const text = (v: unknown, max: number): string | null => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null);

interface Highlight {
  feature: string;
  assessment: string;
}

function readHighlights(raw: unknown): Highlight[] {
  if (!Array.isArray(raw)) return [];
  const out: Highlight[] = [];
  for (const h of raw) {
    if (!h || typeof h !== "object") continue;
    const o = h as Record<string, unknown>;
    const feature = text(o.feature, 80);
    if (!feature) continue;
    out.push({ feature, assessment: typeof o.assessment === "string" ? o.assessment.toLowerCase() : "" });
  }
  return out;
}

/** A highlight's tone as a 1–5 score: positive 5, negative 1, anything else 3. */
function assessmentScore(a: string): number {
  if (a.includes("positive")) return 5;
  if (a.includes("negative")) return 1;
  return 3;
}

interface StoredReview {
  reviewId: string;
  rating: number | null;
  text: string | null;
  language: string | null;
  reviewedAt: Date | null;
  ownerAnswer: string | null;
  highlights: unknown;
}

function toReviewDTO(r: StoredReview): ReviewDTO {
  return {
    reviewId: r.reviewId,
    rating: r.rating,
    text: r.text ? r.text.slice(0, SAMPLE_TEXT_MAX) : null,
    language: r.language,
    reviewedAt: r.reviewedAt ? r.reviewedAt.toISOString() : null,
    ownerAnswer: r.ownerAnswer ? r.ownerAnswer.slice(0, SAMPLE_TEXT_MAX) : null,
  };
}

const newestFirst = (a: StoredReview, b: StoredReview) => (b.reviewedAt?.getTime() ?? 0) - (a.reviewedAt?.getTime() ?? 0);

/** Up to 8 reviews: ones with text first, a mix of the lowest and the highest ratings, newest first. */
export function pickSamples(reviews: StoredReview[]): StoredReview[] {
  const withText = reviews.filter((r) => r.text);
  const pool = withText.length >= SAMPLE_MAX ? withText : [...withText, ...reviews.filter((r) => !r.text)];
  if (pool.length <= SAMPLE_MAX) return [...pool].sort(newestFirst);
  const rated = pool.filter((r) => r.rating != null);
  const half = SAMPLE_MAX / 2;
  const low = [...rated].sort((a, b) => (a.rating! - b.rating!) || newestFirst(a, b)).slice(0, half);
  const high = [...rated].sort((a, b) => (b.rating! - a.rating!) || newestFirst(a, b)).filter((r) => !low.includes(r)).slice(0, half);
  const chosen = [...low, ...high];
  if (chosen.length < SAMPLE_MAX) {
    const rest = [...pool].sort(newestFirst).filter((r) => !chosen.includes(r));
    chosen.push(...rest.slice(0, SAMPLE_MAX - chosen.length));
  }
  return chosen.sort(newestFirst);
}

export function topicsOf(reviews: StoredReview[]): TopicSentimentDTO[] {
  const acc = new Map<string, { count: number; sum: number }>();
  for (const r of reviews) {
    for (const h of readHighlights(r.highlights)) {
      const a = acc.get(h.feature) ?? { count: 0, sum: 0 };
      a.count += 1;
      a.sum += assessmentScore(h.assessment);
      acc.set(h.feature, a);
    }
  }
  return Array.from(acc.entries())
    .map(([topic, a]) => ({ topic, count: a.count, avg: Math.round((a.sum / a.count) * 10) / 10 }))
    .sort((x, y) => y.count - x.count || x.topic.localeCompare(y.topic))
    .slice(0, TOPICS_MAX);
}

function toPlaceReviews(place: LsPlace, isUs: boolean, reviews: StoredReview[], now: Date): PlaceReviewsDTO {
  const rated = reviews.filter((r) => r.rating != null);
  const since = now.getTime() - 90 * 24 * 3_600_000;
  const status = place.reviewsStatus === "PENDING" || place.reviewsStatus === "DONE" || place.reviewsStatus === "FAILED" ? place.reviewsStatus : "NONE";
  return {
    placeId: place.placeId,
    title: place.title,
    isUs,
    status,
    error: place.reviewsError,
    fetchedAt: place.reviewsFetchedAt ? place.reviewsFetchedAt.toISOString() : null,
    reviewsTotal: place.reviewsTotal,
    stored: reviews.length,
    avgRating: rated.length ? Math.round((rated.reduce((s, r) => s + (r.rating ?? 0), 0) / rated.length) * 10) / 10 : null,
    ownerReplyRate: reviews.length ? reviews.filter((r) => r.ownerAnswer && r.ownerAnswer.trim()).length / reviews.length : null,
    recent90d: reviews.filter((r) => r.reviewedAt && r.reviewedAt.getTime() >= since).length,
    topics: topicsOf(reviews),
    samples: pickSamples(reviews).map(toReviewDTO),
  };
}

async function buildResponse(orgId: string, ownPlaceId: string, placeIds: string[], costUsd?: number): Promise<ReviewsResponse> {
  const ids = Array.from(new Set(placeIds));
  if (!ids.length) return { places: [], pending: 0, ...(costUsd !== undefined ? { costUsd } : {}) };
  const [places, reviews] = await Promise.all([
    prisma.lsPlace.findMany({ where: { organizationId: orgId, placeId: { in: ids } } }),
    prisma.lsReview.findMany({
      where: { organizationId: orgId, placeId: { in: ids } },
      select: { placeId: true, reviewId: true, rating: true, text: true, language: true, reviewedAt: true, ownerAnswer: true, highlights: true },
      orderBy: { reviewedAt: "desc" },
      take: ids.length * REVIEWS_READ_PER_PLACE,
    }),
  ]);
  const byPlace = new Map<string, StoredReview[]>();
  for (const r of reviews) {
    const list = byPlace.get(r.placeId) ?? [];
    list.push(r);
    byPlace.set(r.placeId, list);
  }
  const rowById = new Map(places.map((p) => [p.placeId, p]));
  const now = new Date();
  const out: PlaceReviewsDTO[] = [];
  for (const id of ids) {
    const p = rowById.get(id);
    if (p) out.push(toPlaceReviews(p, id === ownPlaceId, byPlace.get(id) ?? [], now));
  }
  return { places: out, pending: out.filter((p) => p.status === "PENDING").length, ...(costUsd !== undefined ? { costUsd } : {}) };
}

/** Stored reviews only (free). Unknown place ids are left out. */
export async function loadReviews(orgId: string, locationId: string, placeIds: string[]): Promise<ReviewsResponse> {
  const loc = await ownedLocation(orgId, locationId);
  return buildResponse(orgId, loc.placeId, cleanIds(placeIds, 50));
}

/** Starts review tasks for the chosen places. Paid: one task per place, skipped when already pending or fresh. */
export async function requestReviews(ctx: LsCtx, locationId: string, placeIds: string[]): Promise<ReviewsResponse> {
  const loc = await ownedLocation(ctx.orgId, locationId);
  const ids = cleanIds(placeIds, LS_LIMITS.reviewPlacesMax);
  if (!ids.length) throw new LsError("เลือกร้านที่จะดึงรีวิวก่อน", 400);

  // Every id is our own place or a business already seen in a scan of this organisation.
  const rows = await prisma.lsPlace.findMany({ where: { organizationId: ctx.orgId, placeId: { in: ids } } });
  const known = new Set(rows.map((r) => r.placeId));
  for (const id of ids) {
    if (!known.has(id) && id !== loc.placeId) throw new LsError("ไม่พบร้านที่เลือกในข้อมูลของระบบ", 400);
  }
  if (!known.has(loc.placeId) && ids.includes(loc.placeId)) {
    await prisma.lsPlace.upsert({
      where: { organizationId_placeId: { organizationId: ctx.orgId, placeId: loc.placeId } },
      create: {
        organizationId: ctx.orgId,
        placeId: loc.placeId,
        cid: loc.cid,
        title: loc.name,
        address: loc.address,
        lat: loc.lat,
        lng: loc.lng,
        category: loc.category,
        rating: loc.rating,
        votesCount: loc.votesCount,
        phone: loc.phone,
      },
      update: {},
    });
  }
  const places = await prisma.lsPlace.findMany({ where: { organizationId: ctx.orgId, placeId: { in: ids } } });

  const now = new Date();
  const pendingCutoff = new Date(now.getTime() - PENDING_REUSE_MS);
  const freshCutoff = new Date(now.getTime() - FRESH_MS);
  const toPay = places.filter((p) => {
    if (p.reviewsStatus === "PENDING" && p.reviewsRequestedAt && p.reviewsRequestedAt > pendingCutoff) return false;
    if (p.reviewsFetchedAt && p.reviewsFetchedAt > freshCutoff) return false;
    return true;
  });
  if (!toPay.length) return buildResponse(ctx.orgId, loc.placeId, ids, 0);

  if (!hasDfsCreds()) throw new LsError("ยังไม่ได้ตั้งค่า DataForSEO บนเซิร์ฟเวอร์นี้", 503, "provider_missing");
  const budget = await budgetState(ctx.orgId);
  if (budget.remainingUsd < toPay.length * LS_COST.reviews) {
    throw new LsError("งบ Local SEO ของเดือนนี้เต็มแล้ว", 402, "budget_exceeded");
  }

  // Claim before paying: only the request that flips the row sends the task.
  const claimed: LsPlace[] = [];
  for (const p of toPay) {
    const res = await prisma.lsPlace.updateMany({
      where: { id: p.id, OR: [{ reviewsStatus: { not: "PENDING" } }, { reviewsRequestedAt: { lt: pendingCutoff } }] },
      data: { reviewsStatus: "PENDING", reviewsRequestedAt: now, reviewsTaskId: null, reviewsError: null },
    });
    if (res.count === 1) claimed.push(p);
  }
  if (!claimed.length) return buildResponse(ctx.orgId, loc.placeId, ids, 0);

  let accepted = 0;
  let costUsd = 0;
  let failure: string | null = null;
  let calls = 0;
  try {
    const resp = await dfsPost<DfsReviewResponse>(
      "/business_data/google/reviews/task_post",
      claimed.map((p) => ({
        place_id: p.placeId,
        location_code: 2764,
        language_code: "th",
        depth: REVIEWS_DEPTH,
        sort_by: "newest",
        tag: p.placeId,
      })),
      30_000,
    );
    const byTag = new Map<string, DfsReviewTask>();
    for (const t of resp.tasks ?? []) if (t.data?.tag) byTag.set(String(t.data.tag), t);
    for (let i = 0; i < claimed.length; i++) {
      const p = claimed[i];
      const t = byTag.get(p.placeId) ?? resp.tasks?.[i];
      if (t && t.status_code === TASK_CREATED && t.id) {
        accepted += 1;
        await prisma.lsPlace.update({ where: { id: p.id }, data: { reviewsTaskId: String(t.id) } });
      } else {
        const msg = t ? `${t.status_code ?? ""} ${t.status_message ?? ""}`.trim() : "DataForSEO ไม่ส่งงานกลับมา";
        await prisma.lsPlace.update({ where: { id: p.id }, data: { reviewsStatus: "FAILED", reviewsError: msg.slice(0, 300), reviewsTaskId: null } });
      }
    }
    costUsd = dfsBilledCost(resp, accepted * LS_COST.reviews);
    calls = accepted;
  } catch (e) {
    failure = e instanceof Error ? e.message : "DataForSEO error";
    // A timeout or network error says nothing about billing: DataForSEO may have taken the tasks and charged,
    // so count the worst case. An error status from DataForSEO itself carries its own cost.
    const unanswered = isNetworkError(e);
    costUsd = unanswered ? claimed.length * LS_COST.reviews : dfsCostOfError(e);
    calls = unanswered ? claimed.length : 0;
    await prisma.lsPlace.updateMany({
      where: { id: { in: claimed.map((p) => p.id) }, reviewsStatus: "PENDING", reviewsTaskId: null },
      data: { reviewsStatus: "FAILED", reviewsError: failure.slice(0, 300) },
    });
  }
  await recordUsage({
    orgId: ctx.orgId,
    kind: "reviews",
    calls,
    costUsd,
    userId: ctx.userId,
    locationId,
    note: `reviews x${claimed.length}`,
    error: failure,
  });
  return buildResponse(ctx.orgId, loc.placeId, ids, costUsd);
}

/** Reads one finished task into the database. Returns without changes when DataForSEO is still working. */
async function collectOne(place: LsPlace, now: Date): Promise<void> {
  const requestedAt = place.reviewsRequestedAt?.getTime() ?? 0;
  const expired = requestedAt > 0 && now.getTime() - requestedAt > PENDING_REUSE_MS;
  const fail = (msg: string) =>
    prisma.lsPlace.update({ where: { id: place.id }, data: { reviewsStatus: "FAILED", reviewsError: msg.slice(0, 300), reviewsTaskId: null } });

  if (!place.reviewsTaskId) {
    if (expired) await fail("DataForSEO ไม่ส่งรีวิวกลับมาภายในเวลาที่กำหนด");
    return;
  }
  let resp: DfsReviewResponse;
  try {
    resp = await dfsGet<DfsReviewResponse>(`/business_data/google/reviews/task_get/${encodeURIComponent(place.reviewsTaskId)}`);
  } catch {
    // Network trouble or a top-level error: try again on the next poll, unless the task is already too old.
    if (expired) await fail("DataForSEO ไม่ส่งรีวิวกลับมาภายในเวลาที่กำหนด");
    return;
  }
  const t = resp.tasks?.[0];
  const code = t?.status_code ?? 0;
  if (STILL_WORKING.has(code)) {
    if (expired) await fail("DataForSEO ไม่ส่งรีวิวกลับมาภายในเวลาที่กำหนด");
    return;
  }
  if (code === NO_RESULTS) {
    await prisma.lsPlace.update({ where: { id: place.id }, data: { reviewsStatus: "DONE", reviewsFetchedAt: now, reviewsTotal: 0, reviewsError: null, reviewsTaskId: null } });
    return;
  }
  if (code !== TASK_OK) {
    await fail(`${code || "?"} ${t?.status_message ?? "ไม่มีคำตอบจาก DataForSEO"}`.trim());
    return;
  }

  const result = t?.result?.[0];
  const items = Array.isArray(result?.items) ? (result!.items as unknown[]) : [];
  const data: Prisma.LsReviewCreateManyInput[] = [];
  for (const raw of items) {
    if (!raw || typeof raw !== "object") continue;
    const i = raw as Record<string, unknown>;
    const reviewId = text(i.review_id, 200);
    if (!reviewId) continue;
    const rating = i.rating && typeof i.rating === "object" ? num((i.rating as Record<string, unknown>).value) : null;
    const highlights = readHighlights(i.review_highlights);
    data.push({
      organizationId: place.organizationId,
      placeId: place.placeId,
      reviewId,
      rating,
      text: text(i.review_text, TEXT_MAX),
      language: text(i.original_language, 20),
      reviewedAt: parseReviewTime(i.timestamp),
      ownerAnswer: text(i.owner_answer, TEXT_MAX),
      ...(highlights.length ? { highlights: highlights as unknown as Prisma.InputJsonValue } : {}),
      photosCount: num(i.photos_count),
      localGuide: typeof i.local_guide === "boolean" ? i.local_guide : null,
    });
  }
  if (data.length) await prisma.lsReview.createMany({ data, skipDuplicates: true });
  await prisma.lsPlace.update({
    where: { id: place.id },
    data: {
      reviewsStatus: "DONE",
      reviewsFetchedAt: now,
      reviewsTotal: num(result?.reviews_count) ?? data.length,
      reviewsError: null,
      reviewsTaskId: null,
    },
  });
}

/** Collects finished review tasks (free). Safe to call as often as every few seconds. */
export async function pollReviews(ctx: LsCtx, locationId: string, placeIds: string[]): Promise<ReviewsResponse> {
  const loc = await ownedLocation(ctx.orgId, locationId);
  const ids = cleanIds(placeIds, 50);
  if (!ids.length) return { places: [], pending: 0 };
  const rows = await prisma.lsPlace.findMany({ where: { organizationId: ctx.orgId, placeId: { in: ids }, reviewsStatus: "PENDING" } });
  if (rows.length && hasDfsCreds()) {
    const now = new Date();
    await mapLimit(rows, 4, async (p) => {
      try {
        await collectOne(p, now);
      } catch (e) {
        console.error("[local-seo] review poll failed:", e instanceof Error ? e.message : e);
      }
    });
  }
  return buildResponse(ctx.orgId, loc.placeId, ids);
}
