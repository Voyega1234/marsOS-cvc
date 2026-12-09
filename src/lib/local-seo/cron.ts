/**
 * Local SEO — what the cron route does on every tick (server only):
 *   1. starts the weekly scans that are due (only shops whose schedule was switched to "weekly" by hand)
 *   2. moves forward the scans that are running, so a scan finishes even when nobody keeps its page open
 */
import { prisma } from "@/lib/prisma";
import { nextWeeklyRun, periodKeyOf } from "./schedule";
import { touchCronHeartbeat } from "./settings";
import { createScan, realDeps, stepScan, type ScanDeps } from "./runner";
import { LsError } from "./util";

/** Weekly scans started per tick, so one tick never starts a large bill. */
const MAX_STARTS_PER_TICK = 3;
/** Time one tick may spend stepping scans (the route's limit is 60 s). */
const TICK_BUDGET_MS = 40_000;
/**
 * Steps may start only within this many ms of the tick's start. Worst case: a step starts at 8 s, stepScan opens its
 * last live wave just before its own 10 s mark (18 s), and that wave's 40 s timeout ends at 58 s, inside the 60 s limit.
 */
const STEP_START_WINDOW_MS = 8_000;

export interface CronResult {
  started: number;
  refused: number;
  stepped: number;
  finished: number;
}

/**
 * Starts due weekly scans. The next run time is moved first and only the request that moved it starts the scan,
 * so two ticks at once cannot both start it. A scan that cannot start (budget, no keywords, already running)
 * is written as a FAILED scan with the reason, so the team sees why the week has no result.
 */
export async function startDueWeekly(now: Date): Promise<{ started: number; refused: number }> {
  const due = await prisma.lsLocation.findMany({
    where: { schedule: "weekly", archived: false, nextRunAt: { lte: now } },
    orderBy: { nextRunAt: "asc" },
    take: MAX_STARTS_PER_TICK,
  });
  let started = 0;
  let refused = 0;
  for (const loc of due) {
    if (!loc.nextRunAt) continue;
    const moved = await prisma.lsLocation.updateMany({
      where: { id: loc.id, schedule: "weekly", nextRunAt: loc.nextRunAt },
      data: { nextRunAt: nextWeeklyRun(now, loc.scheduleDay) },
    });
    if (!moved.count) continue;
    const periodKey = periodKeyOf(loc.nextRunAt);
    try {
      await createScan({ orgId: loc.organizationId, userId: loc.createdById, locationId: loc.id, mode: "queue", trigger: "weekly", periodKey });
      started++;
    } catch (e) {
      if (e instanceof LsError && e.code === "period_taken") continue;
      refused++;
      const message = e instanceof LsError ? e.message : "เริ่มการสแกนรายสัปดาห์ไม่สำเร็จ";
      if (!(e instanceof LsError)) console.error("[local-seo] weekly scan could not start:", e);
      await prisma.lsScan
        .create({
          data: {
            organizationId: loc.organizationId,
            locationId: loc.id,
            status: "FAILED",
            mode: "queue",
            trigger: "weekly",
            placeId: loc.placeId,
            cid: loc.cid,
            centerLat: loc.lat,
            centerLng: loc.lng,
            gridSize: loc.gridSize,
            radiusKm: loc.radiusKm,
            zoom: loc.zoom,
            language: loc.language,
            periodKey,
            error: message.slice(0, 400),
            createdById: loc.createdById,
            finishedAt: now,
          },
        })
        .catch(() => undefined);
    }
  }
  return { started, refused };
}

/** Steps running scans, the one touched longest ago first, until the tick's time is used. */
export async function stepRunningScans(deps: ScanDeps = realDeps, budgetMs: number = TICK_BUDGET_MS): Promise<{ stepped: number; finished: number }> {
  const started = Date.now();
  const scans = await prisma.lsScan.findMany({ where: { status: "RUNNING" }, orderBy: { updatedAt: "asc" }, select: { id: true }, take: 20 });
  let stepped = 0;
  let finished = 0;
  for (const s of scans) {
    const left = budgetMs - (Date.now() - started);
    // One post (30 s) or live wave (40 s) cannot be cut short once started, so only start a step while that still
    // fits inside the route's 60 s limit. A step killed mid-call has paid without reaching the ledger.
    if (left < budgetMs - STEP_START_WINDOW_MS || left < 8000) break;
    try {
      const p = await stepScan(s.id, null, deps, Math.min(15_000, left - 5000));
      stepped++;
      if (p.finished) finished++;
    } catch (e) {
      console.error("[local-seo] cron step failed:", s.id, e);
    }
  }
  return { stepped, finished };
}

export async function runCron(now: Date = new Date(), deps: ScanDeps = realDeps): Promise<CronResult> {
  await touchCronHeartbeat(now).catch(() => undefined);
  const weekly = await startDueWeekly(now);
  const steps = await stepRunningScans(deps);
  return { ...weekly, ...steps };
}
