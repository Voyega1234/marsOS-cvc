/**
 * Local SEO — the scan runner (server only).
 *
 * A scan is a set of points (grid point × keyword). Work is done in short steps so no request runs long:
 * the page calls POST /scans/[id]/step until the scan is finished, and the cron route steps scans nobody is watching.
 *
 *   queue mode:  PENDING → RUNNING (claimed) → POSTED (task sent to DataForSEO) → DONE | FAILED
 *   live mode:   PENDING → RUNNING (claimed) → DONE | FAILED
 *   budget stop / cancel: PENDING → SKIPPED
 *
 * Money rules:
 *   - a point is claimed with FOR UPDATE SKIP LOCKED, so two steps running at once never pay for the same point
 *   - before every batch the month's ledger is read; a batch never claims more points than the budget still pays for
 *   - queue points are written to the ledger when they are posted, at the full per-point price (see QUEUE_GET_BILLED)
 *   - a point is retried at most LS_LIMITS.maxAttempts times
 */
import { randomUUID } from "node:crypto";
import { Prisma, type LsScan } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { hasDfsCreds, dfsCostOfError } from "@/lib/dfsClient";
import { LS_COST, LS_LIMITS, LS_SCHEMA, QUEUE_GET_BILLED, SCAN_ZOOM, pointCostUsd } from "./config";
import { buildGrid } from "./grid";
import { findRank, getMapsTask, liveMaps, postMapsTasks, type MapsItem, type MapsTaskInput, type TaskResult } from "./dfs-maps";
import { summarizeScan, topPairs } from "./summary";
import { budgetState, recordUsage } from "./usage";
import { LsError, mapLimit, roundUsd, sqlUtc } from "./util";
import type { ScanMode, ScanProgressDTO, ScanStatus, ScanTrigger } from "./types";

/** The paid calls, injectable so tests can run a whole scan without spending anything. */
export interface ScanDeps {
  post: typeof postMapsTasks;
  get: typeof getMapsTask;
  live: typeof liveMaps;
  now: () => Date;
}
export const realDeps: ScanDeps = { post: postMapsTasks, get: getMapsTask, live: liveMaps, now: () => new Date() };

export const BUDGET_STOP_MESSAGE = "งบ Local SEO ของเดือนนี้เต็มแล้ว";
const CANCEL_MESSAGE = "ยกเลิกโดยผู้ใช้";
/** Retryable task_get errors one point may hit before it is marked FAILED (counted on top of its post attempts). */
const MAX_FETCH_ERRORS = 5;

const POINTS = Prisma.raw(`"${LS_SCHEMA}"."ls_scan_points"`);
const PLACES = Prisma.raw(`"${LS_SCHEMA}"."ls_places"`);
const ts = (d: Date) => Prisma.sql`${sqlUtc(d)}::text::timestamp`;

interface ClaimedPoint {
  id: bigint;
  keyword: string;
  lat: number;
  lng: number;
  attempts: number;
}
interface FetchRow {
  id: bigint;
  dfsTaskId: string | null;
}

// ── Creating a scan ────────────────────────────────────────────────────────

export interface CreateScanInput {
  orgId: string;
  userId: string;
  locationId: string;
  mode: ScanMode;
  trigger: ScanTrigger;
  /** Weekly scans only: the slot key, unique per location. */
  periodKey?: string | null;
}

/** Cost of points that running scans of this organisation have not paid for yet. */
async function reservedUsd(orgId: string): Promise<number> {
  const scans = await prisma.lsScan.findMany({ where: { organizationId: orgId, status: "RUNNING" }, select: { id: true, mode: true } });
  if (!scans.length) return 0;
  const open = await prisma.lsScanPoint.groupBy({
    by: ["scanId"],
    where: { scanId: { in: scans.map((s) => s.id) }, status: { in: ["PENDING", "RUNNING"] } },
    _count: { _all: true },
  });
  const mode = new Map(scans.map((s) => [s.id, s.mode]));
  return roundUsd(open.reduce((sum, g) => sum + g._count._all * pointCostUsd(mode.get(g.scanId) === "live" ? "live" : "queue"), 0));
}

/**
 * Starts a scan: checks the shop, its keywords, the provider and the budget, then writes the scan and all its points.
 * Nothing is paid here; the first step does that. Throws LsError with a message that is safe to show.
 */
export async function createScan(input: CreateScanInput): Promise<LsScan> {
  const mode: ScanMode = input.mode === "live" ? "live" : "queue";
  const location = await prisma.lsLocation.findFirst({ where: { id: input.locationId, organizationId: input.orgId, archived: false } });
  if (!location) throw new LsError("ไม่พบร้านนี้", 404, "not_found");

  const keywords = await prisma.lsKeyword.findMany({
    where: { locationId: location.id, active: true },
    orderBy: { createdAt: "asc" },
    take: LS_LIMITS.maxKeywords,
  });
  if (!keywords.length) throw new LsError("เพิ่มคำค้นอย่างน้อย 1 คำก่อนสแกน", 400, "no_keywords");
  if (!hasDfsCreds()) throw new LsError("เซิร์ฟเวอร์นี้ยังไม่ได้ตั้งค่า DataForSEO", 503, "provider_missing");

  const running = await prisma.lsScan.findFirst({ where: { locationId: location.id, status: "RUNNING" }, select: { id: true } });
  if (running) throw new LsError("ร้านนี้กำลังสแกนอยู่ รอให้เสร็จก่อน", 409, "scan_running");

  const grid = buildGrid(location.lat, location.lng, location.radiusKm, location.gridSize);
  const pointsTotal = grid.length * keywords.length;
  const estimatedCostUsd = roundUsd(pointsTotal * pointCostUsd(mode));

  const [budget, reserved] = await Promise.all([budgetState(input.orgId), reservedUsd(input.orgId)]);
  if (budget.usedUsd + reserved + estimatedCostUsd > budget.budgetUsd + 1e-9) {
    throw new LsError("งบ Local SEO ของเดือนนี้เหลือไม่พอสำหรับการสแกนนี้ (ลดขนาดกริดหรือจำนวนคำค้น หรือปรับงบที่ Settings)", 402, "budget_exceeded");
  }

  let scan: LsScan;
  try {
    scan = await prisma.lsScan.create({
      data: {
        organizationId: input.orgId,
        locationId: location.id,
        status: "RUNNING",
        mode,
        trigger: input.trigger,
        placeId: location.placeId,
        cid: location.cid,
        centerLat: location.lat,
        centerLng: location.lng,
        gridSize: location.gridSize,
        radiusKm: location.radiusKm,
        zoom: location.zoom || SCAN_ZOOM,
        language: location.language,
        pointsTotal,
        estimatedCostUsd,
        periodKey: input.periodKey ?? null,
        createdById: input.userId,
      },
    });
  } catch (e) {
    if ((e as { code?: string } | null)?.code === "P2002") throw new LsError("รอบนี้ถูกเริ่มไปแล้ว", 409, "period_taken");
    throw e;
  }

  // Two requests can pass the "running" check together: the newer scan gives way.
  const other = await prisma.lsScan.findFirst({
    where: { locationId: location.id, status: "RUNNING", id: { not: scan.id }, createdAt: { lte: scan.createdAt } },
    select: { id: true },
  });
  if (other) {
    await prisma.lsScan.delete({ where: { id: scan.id } });
    throw new LsError("ร้านนี้กำลังสแกนอยู่ รอให้เสร็จก่อน", 409, "scan_running");
  }

  try {
    await prisma.lsScanPoint.createMany({
      data: keywords.flatMap((k) =>
        grid.map((g) => ({
          organizationId: input.orgId,
          scanId: scan.id,
          keywordId: k.id,
          keyword: k.keyword,
          idx: g.idx,
          row: g.row,
          col: g.col,
          lat: g.lat,
          lng: g.lng,
        })),
      ),
    });
  } catch (e) {
    await prisma.lsScan.delete({ where: { id: scan.id } }).catch(() => undefined);
    throw e;
  }
  return scan;
}

// ── Point state changes ────────────────────────────────────────────────────

async function claimPending(scanId: string, limit: number, now: Date): Promise<ClaimedPoint[]> {
  if (limit <= 0) return [];
  return prisma.$queryRaw<ClaimedPoint[]>`
    UPDATE ${POINTS} AS p
    SET "status" = 'RUNNING', "attempts" = p."attempts" + 1, "lockedAt" = ${ts(now)}, "updatedAt" = ${ts(now)}
    WHERE p."id" IN (
      SELECT s."id" FROM ${POINTS} AS s
      WHERE s."scanId" = ${scanId} AND s."status" = 'PENDING'
      ORDER BY s."id"
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    )
    RETURNING p."id", p."keyword", p."lat", p."lng", p."attempts"`;
}

/** Posted points whose result is worth asking for now. Sets lockedAt so a parallel step leaves them alone. */
async function claimPosted(scanId: string, limit: number, now: Date): Promise<FetchRow[]> {
  const postedBefore = new Date(now.getTime() - LS_LIMITS.fetchFirstDelayMs);
  const lockedBefore = new Date(now.getTime() - LS_LIMITS.fetchRetryMs);
  return prisma.$queryRaw<FetchRow[]>`
    UPDATE ${POINTS} AS p
    SET "lockedAt" = ${ts(now)}, "updatedAt" = ${ts(now)}
    WHERE p."id" IN (
      SELECT s."id" FROM ${POINTS} AS s
      WHERE s."scanId" = ${scanId} AND s."status" = 'POSTED'
        AND s."postedAt" <= ${ts(postedBefore)}
        AND (s."lockedAt" IS NULL OR s."lockedAt" <= ${ts(lockedBefore)})
      ORDER BY s."postedAt", s."id"
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    )
    RETURNING p."id", p."dfsTaskId"`;
}

/** A claimed point that got no result: back to PENDING, or FAILED once its attempts are used up. */
async function releasePoints(points: ClaimedPoint[], message: string): Promise<void> {
  if (!points.length) return;
  const error = message.slice(0, 300);
  const retry = points.filter((p) => p.attempts < LS_LIMITS.maxAttempts).map((p) => p.id);
  const dead = points.filter((p) => p.attempts >= LS_LIMITS.maxAttempts).map((p) => p.id);
  if (retry.length) {
    await prisma.lsScanPoint.updateMany({ where: { id: { in: retry }, status: "RUNNING" }, data: { status: "PENDING", lockedAt: null, error } });
  }
  if (dead.length) {
    await prisma.lsScanPoint.updateMany({ where: { id: { in: dead }, status: "RUNNING" }, data: { status: "FAILED", lockedAt: null, error } });
  }
}

/** Points left in RUNNING by a step that died: retried, or FAILED once their attempts are used up. */
async function reclaimStale(scanId: string, now: Date): Promise<void> {
  const before = new Date(now.getTime() - LS_LIMITS.runningReclaimMs);
  const where = { scanId, status: "RUNNING", lockedAt: { lt: before } };
  await prisma.lsScanPoint.updateMany({
    where: { ...where, attempts: { gte: LS_LIMITS.maxAttempts } },
    data: { status: "FAILED", lockedAt: null, error: "ไม่ได้ผลลัพธ์หลังลองครบจำนวนครั้ง" },
  });
  await prisma.lsScanPoint.updateMany({ where, data: { status: "PENDING", lockedAt: null } });
}

async function skipPending(scanId: string, message: string): Promise<void> {
  await prisma.lsScanPoint.updateMany({ where: { scanId, status: "PENDING" }, data: { status: "SKIPPED", error: message } });
}

/** How many of `want` points the month's budget still pays for. */
async function affordablePoints(scan: LsScan, want: number): Promise<number> {
  const budget = await budgetState(scan.organizationId);
  const per = pointCostUsd(scan.mode === "live" ? "live" : "queue");
  return Math.max(0, Math.min(want, Math.floor((budget.remainingUsd + 1e-9) / per)));
}

async function saveResult(scan: LsScan, pointId: bigint, items: MapsItem[], costUsd: number | null): Promise<void> {
  await prisma.lsScanPoint.updateMany({
    where: { id: pointId, status: { in: ["RUNNING", "POSTED"] } },
    data: {
      status: "DONE",
      rank: findRank(items, { placeId: scan.placeId, cid: scan.cid }),
      resultsCount: items.length,
      top: topPairs(items) as unknown as Prisma.InputJsonValue,
      lockedAt: null,
      error: null,
      ...(costUsd != null ? { costUsd } : {}),
    },
  });
}

/** The places worth keeping from one result: the top 20 and our own business wherever it is. */
function keepPlaces(scan: LsScan, items: MapsItem[]): MapsItem[] {
  return items.filter((i) => i.placeId && (i.rank <= LS_LIMITS.topKept || i.placeId === scan.placeId));
}

const json = (v: unknown): string | null => (v == null ? null : JSON.stringify(v));

/** One INSERT … ON CONFLICT per 200 places. A null in the new data keeps the stored value. */
export async function upsertPlaces(orgId: string, items: MapsItem[], now: Date): Promise<void> {
  const byId = new Map<string, MapsItem>();
  for (const i of items) if (i.placeId && !byId.has(i.placeId)) byId.set(i.placeId, i);
  const list = Array.from(byId.values());
  for (let at = 0; at < list.length; at += 200) {
    const rows = list.slice(at, at + 200).map(
      (i) => Prisma.sql`(
        ${randomUUID()}, ${orgId}, ${i.placeId}, ${i.cid}::text, ${i.title}, ${i.address}::text,
        ${i.lat}::float8, ${i.lng}::float8, ${i.category}::text, ${json(i.additionalCategories)}::jsonb,
        ${i.rating}::float8, ${i.votesCount}::int, ${json(i.ratingDistribution)}::jsonb, ${i.totalPhotos}::int,
        ${i.isClaimed}::boolean, ${i.phone}::text, ${i.domain}::text, ${i.url}::text, ${json(i.workHours)}::jsonb,
        ${i.mainImage}::text, ${ts(now)}, ${ts(now)}, ${ts(now)}
      )`,
    );
    await prisma.$executeRaw`
      INSERT INTO ${PLACES} AS t (
        "id", "organizationId", "placeId", "cid", "title", "address", "lat", "lng", "category", "additionalCategories",
        "rating", "votesCount", "ratingDistribution", "totalPhotos", "isClaimed", "phone", "domain", "url", "workHours",
        "mainImage", "lastSeenAt", "createdAt", "updatedAt"
      )
      VALUES ${Prisma.join(rows)}
      ON CONFLICT ("organizationId", "placeId") DO UPDATE SET
        "cid" = COALESCE(EXCLUDED."cid", t."cid"),
        "title" = EXCLUDED."title",
        "address" = COALESCE(EXCLUDED."address", t."address"),
        "lat" = COALESCE(EXCLUDED."lat", t."lat"),
        "lng" = COALESCE(EXCLUDED."lng", t."lng"),
        "category" = COALESCE(EXCLUDED."category", t."category"),
        "additionalCategories" = COALESCE(EXCLUDED."additionalCategories", t."additionalCategories"),
        "rating" = COALESCE(EXCLUDED."rating", t."rating"),
        "votesCount" = COALESCE(EXCLUDED."votesCount", t."votesCount"),
        "ratingDistribution" = COALESCE(EXCLUDED."ratingDistribution", t."ratingDistribution"),
        "totalPhotos" = COALESCE(EXCLUDED."totalPhotos", t."totalPhotos"),
        "isClaimed" = COALESCE(EXCLUDED."isClaimed", t."isClaimed"),
        "phone" = COALESCE(EXCLUDED."phone", t."phone"),
        "domain" = COALESCE(EXCLUDED."domain", t."domain"),
        "url" = COALESCE(EXCLUDED."url", t."url"),
        "workHours" = COALESCE(EXCLUDED."workHours", t."workHours"),
        "mainImage" = COALESCE(EXCLUDED."mainImage", t."mainImage"),
        "lastSeenAt" = EXCLUDED."lastSeenAt",
        "updatedAt" = EXCLUDED."updatedAt"`;
  }
}

const taskInput = (scan: LsScan, p: ClaimedPoint): MapsTaskInput => ({
  keyword: p.keyword,
  lat: p.lat,
  lng: p.lng,
  zoom: scan.zoom,
  language: scan.language,
  tag: String(p.id),
});

// ── Batches ────────────────────────────────────────────────────────────────

/** Queue mode: sends up to 100 pending points to DataForSEO. Returns how many points it claimed. */
async function postBatch(scan: LsScan, deps: ScanDeps): Promise<number> {
  const pending = await prisma.lsScanPoint.count({ where: { scanId: scan.id, status: "PENDING" } });
  if (!pending) return 0;
  const afford = await affordablePoints(scan, LS_LIMITS.postBatch);
  if (!afford) {
    await skipPending(scan.id, BUDGET_STOP_MESSAGE);
    return 0;
  }
  const now = deps.now();
  const claimed = await claimPending(scan.id, afford, now);
  if (!claimed.length) return 0;

  let posted: Awaited<ReturnType<ScanDeps["post"]>>;
  try {
    posted = await deps.post(claimed.map((p) => taskInput(scan, p)));
  } catch (e) {
    const message = e instanceof Error ? e.message : "task_post failed";
    await releasePoints(claimed, message);
    await recordUsage({
      orgId: scan.organizationId,
      kind: "maps_queue",
      calls: 0,
      costUsd: dfsCostOfError(e),
      userId: scan.createdById,
      locationId: scan.locationId,
      scanId: scan.id,
      note: "task_post failed",
      error: message,
    });
    return claimed.length;
  }

  const byTag = new Map(posted.tasks.map((t) => [t.tag, t]));
  const ok = claimed.filter((p) => byTag.get(String(p.id))?.ok);
  const per = pointCostUsd("queue");
  // Record the spend first: DataForSEO has billed, so a crash during the point updates below must not lose the ledger row.
  await recordUsage({
    orgId: scan.organizationId,
    kind: "maps_queue",
    calls: ok.length,
    costUsd: posted.costUsd + (QUEUE_GET_BILLED ? ok.length * LS_COST.mapsQueueGet : 0),
    userId: scan.createdById,
    locationId: scan.locationId,
    scanId: scan.id,
    note: `${ok.length} points posted`,
  });
  await mapLimit(ok, 10, (p) =>
    prisma.lsScanPoint.updateMany({
      where: { id: p.id, status: "RUNNING" },
      data: { status: "POSTED", dfsTaskId: byTag.get(String(p.id))!.id, postedAt: now, lockedAt: null, costUsd: per, error: null },
    }),
  );
  // Rejected tasks, grouped by reason so each group is one UPDATE.
  const rejected = new Map<string, ClaimedPoint[]>();
  for (const p of claimed) {
    const t = byTag.get(String(p.id));
    if (t?.ok) continue;
    const reason = t ? `${t.statusCode} ${t.message}`.trim() : "No task in the response";
    rejected.set(reason, [...(rejected.get(reason) ?? []), p]);
  }
  for (const [reason, points] of Array.from(rejected.entries())) await releasePoints(points, reason);
  return claimed.length;
}

/** Queue mode: reads results that should be ready. Calls that would start after `deadline` are left for the next step. */
async function fetchBatch(scan: LsScan, deps: ScanDeps, deadline: number): Promise<{ claimed: number; settled: number }> {
  const now = deps.now();
  const rows = await claimPosted(scan.id, LS_LIMITS.fetchBatch, now);
  if (!rows.length) return { claimed: 0, settled: 0 };
  const results = await mapLimit(rows, LS_LIMITS.fetchConcurrency, async (row): Promise<TaskResult> => {
    if (!row.dfsTaskId) return { state: "error", message: "No task id", costUsd: 0, retryable: false };
    if (Date.now() > deadline) return { state: "pending", costUsd: 0 };
    return deps.get(row.dfsTaskId);
  });
  const places: MapsItem[] = [];
  let settled = 0;
  for (let i = 0; i < rows.length; i++) {
    const result = results[i];
    if (result.state === "ready") {
      await saveResult(scan, rows[i].id, result.items, null);
      places.push(...keepPlaces(scan, result.items));
      settled++;
    } else if (result.state === "error" && !result.retryable) {
      await prisma.lsScanPoint.updateMany({
        where: { id: rows[i].id, status: "POSTED" },
        data: { status: "FAILED", lockedAt: null, error: result.message.slice(0, 300) },
      });
      settled++;
    } else if (result.state === "error") {
      // Retryable read error: count it, and give up after MAX_FETCH_ERRORS so a broken task is not read every 20 s for 30 min.
      await prisma.lsScanPoint.updateMany({
        where: { id: rows[i].id, status: "POSTED" },
        data: { attempts: { increment: 1 }, error: result.message.slice(0, 300) },
      });
      const failed = await prisma.lsScanPoint.updateMany({
        where: { id: rows[i].id, status: "POSTED", attempts: { gte: LS_LIMITS.maxAttempts + MAX_FETCH_ERRORS } },
        data: { status: "FAILED", lockedAt: null },
      });
      settled += failed.count;
    }
  }
  await upsertPlaces(scan.organizationId, places, now);
  return { claimed: rows.length, settled };
}

async function failOverduePosted(scanId: string, now: Date): Promise<void> {
  await prisma.lsScanPoint.updateMany({
    where: { scanId, status: "POSTED", postedAt: { lt: new Date(now.getTime() - LS_LIMITS.postedTimeoutMs) } },
    data: { status: "FAILED", lockedAt: null, error: "DataForSEO ไม่ส่งผลลัพธ์กลับมาภายในเวลาที่กำหนด" },
  });
}

/** Live mode: one wave of calls. Returns how many points it claimed. */
async function liveBatch(scan: LsScan, deps: ScanDeps): Promise<number> {
  const pending = await prisma.lsScanPoint.count({ where: { scanId: scan.id, status: "PENDING" } });
  if (!pending) return 0;
  const afford = await affordablePoints(scan, LS_LIMITS.liveBatch);
  if (!afford) {
    await skipPending(scan.id, BUDGET_STOP_MESSAGE);
    return 0;
  }
  const now = deps.now();
  const claimed = await claimPending(scan.id, afford, now);
  if (!claimed.length) return 0;

  const results = await mapLimit(claimed, LS_LIMITS.liveConcurrency, (p) => deps.live(taskInput(scan, p)));
  let cost = 0;
  let paidCalls = 0;
  let firstError: string | null = null;
  for (const result of results) {
    cost += result.costUsd;
    if (result.state === "ready" || result.costUsd > 0) paidCalls++;
    if (result.state !== "ready") firstError = firstError ?? (result.state === "error" ? result.message : "No result");
  }
  // Record the spend before saving results, so a crash while saving cannot lose the ledger row.
  await recordUsage({
    orgId: scan.organizationId,
    kind: "maps_live",
    calls: paidCalls,
    costUsd: cost,
    userId: scan.createdById,
    locationId: scan.locationId,
    scanId: scan.id,
    note: `${paidCalls} live points`,
    error: paidCalls ? null : firstError,
  });
  const places: MapsItem[] = [];
  for (let i = 0; i < claimed.length; i++) {
    const result = results[i];
    if (result.state === "ready") {
      await saveResult(scan, claimed[i].id, result.items, result.costUsd || LS_COST.mapsLive);
      places.push(...keepPlaces(scan, result.items));
    } else {
      await releasePoints([claimed[i]], result.state === "error" ? result.message : "No result");
    }
  }
  await upsertPlaces(scan.organizationId, places, now);
  return claimed.length;
}

// ── Progress and finishing ─────────────────────────────────────────────────

interface Counts {
  pending: number;
  posted: number;
  done: number;
  failed: number;
  costUsd: number;
}

async function countPoints(scanId: string): Promise<Counts> {
  const groups = await prisma.lsScanPoint.groupBy({ by: ["status"], where: { scanId }, _count: { _all: true }, _sum: { costUsd: true } });
  const c: Counts = { pending: 0, posted: 0, done: 0, failed: 0, costUsd: 0 };
  for (const g of groups) {
    const n = g._count._all;
    c.costUsd += g._sum.costUsd ?? 0;
    if (g.status === "PENDING" || g.status === "RUNNING") c.pending += n;
    else if (g.status === "POSTED") c.posted += n;
    else if (g.status === "DONE") c.done += n;
    else c.failed += n;
  }
  c.costUsd = roundUsd(c.costUsd);
  return c;
}

function progressOf(scan: LsScan, c: Counts): ScanProgressDTO {
  const finished = scan.status !== "RUNNING";
  const mode: ScanMode = scan.mode === "live" ? "live" : "queue";
  return {
    scanId: scan.id,
    status: scan.status as ScanStatus,
    mode,
    pointsTotal: scan.pointsTotal,
    pointsDone: c.done,
    pointsFailed: c.failed,
    pointsPosted: c.posted,
    pointsPending: c.pending,
    costUsd: c.costUsd,
    error: scan.error,
    finished,
    waitMs: finished ? 0 : mode === "live" || c.pending > 0 ? 400 : 5000,
  };
}

/** Writes the counters; when no point is left open, writes the summary and closes the scan. */
async function settle(scan: LsScan, now: Date, closeAs?: "CANCELLED"): Promise<{ scan: LsScan; counts: Counts }> {
  const counts = await countPoints(scan.id);
  const counters = { pointsDone: counts.done, pointsFailed: counts.failed, costUsd: counts.costUsd };
  if (counts.pending + counts.posted > 0 && !closeAs) {
    await prisma.lsScan.updateMany({ where: { id: scan.id }, data: counters });
    return { scan: { ...scan, ...counters }, counts };
  }
  const points = await prisma.lsScanPoint.findMany({
    where: { scanId: scan.id, status: "DONE" },
    select: { keywordId: true, keyword: true, rank: true },
    orderBy: { id: "asc" },
  });
  let error: string | null = null;
  if (closeAs !== "CANCELLED" && counts.failed > 0) {
    const first = await prisma.lsScanPoint.findFirst({
      where: { scanId: scan.id, status: { in: ["FAILED", "SKIPPED"] }, error: { not: null } },
      select: { error: true },
      orderBy: { id: "asc" },
    });
    error = `${counts.failed} จาก ${scan.pointsTotal} จุดไม่ได้ผลลัพธ์: ${first?.error ?? "ไม่ทราบสาเหตุ"}`.slice(0, 400);
  }
  const status: ScanStatus = closeAs ?? (counts.done > 0 ? "DONE" : "FAILED");
  const closed = await prisma.lsScan.updateMany({
    where: { id: scan.id, status: "RUNNING" },
    data: { ...counters, status, error, finishedAt: now, summary: summarizeScan(points) as unknown as Prisma.InputJsonValue },
  });
  if (closed.count && counts.done > 0) {
    await prisma.lsLocation.updateMany({ where: { id: scan.locationId }, data: { lastScanAt: now, lastScanId: scan.id } });
  }
  const fresh = await prisma.lsScan.findUnique({ where: { id: scan.id } });
  return { scan: fresh ?? scan, counts };
}

async function loadScan(scanId: string, orgId: string | null): Promise<LsScan> {
  const scan = await prisma.lsScan.findFirst({ where: { id: scanId, ...(orgId ? { organizationId: orgId } : {}) } });
  if (!scan) throw new LsError("ไม่พบการสแกนนี้", 404, "not_found");
  return scan;
}

/**
 * Does one slice of work on a scan and reports where it stands. Safe to call from several places at once.
 * `orgId` null = called by the cron (no organisation scope). `budgetMs` = how long this call may keep starting work.
 */
export async function stepScan(
  scanId: string,
  orgId: string | null,
  deps: ScanDeps = realDeps,
  budgetMs: number = LS_LIMITS.stepBudgetMs,
): Promise<ScanProgressDTO> {
  const scan = await loadScan(scanId, orgId);
  if (scan.status !== "RUNNING") return progressOf(scan, await countPoints(scan.id));

  const started = Date.now();
  const elapsed = () => Date.now() - started;
  await reclaimStale(scan.id, deps.now());

  if (scan.mode === "live") {
    // One wave can take up to the live timeout (40 s), so a new wave starts only early in the step.
    while (elapsed() < Math.min(budgetMs, 10_000)) {
      if (!(await liveBatch(scan, deps))) break;
    }
  } else {
    while (elapsed() < Math.min(budgetMs, 10_000)) {
      if (!(await postBatch(scan, deps))) break;
    }
    const deadline = started + budgetMs;
    while (Date.now() < deadline - 3000) {
      const r = await fetchBatch(scan, deps, deadline);
      if (!r.claimed || !r.settled) break;
    }
    await failOverduePosted(scan.id, deps.now());
  }

  const out = await settle(scan, deps.now());
  return progressOf(out.scan, out.counts);
}

/** Stops a scan: open points are dropped (posted ones were already paid for) and the scan closes as CANCELLED. */
export async function cancelScan(scanId: string, orgId: string, deps: ScanDeps = realDeps): Promise<ScanProgressDTO> {
  const scan = await loadScan(scanId, orgId);
  if (scan.status !== "RUNNING") return progressOf(scan, await countPoints(scan.id));
  await prisma.lsScanPoint.updateMany({
    where: { scanId: scan.id, status: { in: ["PENDING", "RUNNING", "POSTED"] } },
    data: { status: "SKIPPED", lockedAt: null, error: CANCEL_MESSAGE },
  });
  const out = await settle(scan, deps.now(), "CANCELLED");
  return progressOf(out.scan, out.counts);
}

/** Read-only progress, for a page that only wants to show the bar. */
export async function scanProgress(scanId: string, orgId: string): Promise<ScanProgressDTO> {
  const scan = await loadScan(scanId, orgId);
  return progressOf(scan, await countPoints(scan.id));
}
