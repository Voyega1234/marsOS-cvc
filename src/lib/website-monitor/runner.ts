/**
 * Website Monitor: the cron runner. One call per minute claims every due monitor, checks them with a small
 * concurrency pool, saves the results and sends Slack messages.
 */
import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { decrypt } from "@/lib/crypto";
import { runCheck, type CheckResult } from "./check";
import { applyResult, type MonitorState, type WmEvent } from "./engine";
import { isSlackWebhook, messageFor, postSlack } from "./slack";
import type { MonitorStatus } from "./types";
import { sqlUtc } from "./util";

const CONCURRENCY = 20;
/** Every check must be finished by this point of the run, which leaves time to save results and post to Slack. */
const CHECK_DEADLINE_MS = 40_000;
/** No Slack message is started after this point of the run (the route is cut at 60 s). */
const SLACK_DEADLINE_MS = 55_000;
/** Events per Slack message. One message per event would hit Slack's limit of about one message a second. */
const SLACK_CHUNK = 20;

export interface RunSummary {
  claimed: number;
  checked: number;
  events: number;
  skippedMaintenance: number;
  /** Monitors that could not be checked inside this run; they are due again on the next run. */
  deferred: number;
  ms: number;
}

interface Row {
  id: string;
  organizationId: string;
  name: string;
  url: string;
  keyword: string | null;
  keywordMode: string;
  intervalSec: number;
  timeoutMs: number;
  slowThresholdMs: number | null;
  status: string;
  statusSince: Date;
  consecutiveFailures: number;
  firstFailureAt: Date | null;
  lastError: string | null;
  sslExpiresAt: Date | null;
  sslCheckedAt: Date | null;
  sslIssuer: string | null;
  sslAlertStage: number | null;
  openIncidentId: string | null;
  slowStreak: number;
  notify: boolean;
}

function toState(r: Row): MonitorState {
  return {
    status: r.status as MonitorStatus,
    statusSince: r.statusSince,
    intervalSec: r.intervalSec,
    consecutiveFailures: r.consecutiveFailures,
    firstFailureAt: r.firstFailureAt,
    lastError: r.lastError,
    slowThresholdMs: r.slowThresholdMs,
    slowStreak: r.slowStreak,
    sslExpiresAt: r.sslExpiresAt,
    sslCheckedAt: r.sslCheckedAt,
    sslIssuer: r.sslIssuer,
    sslAlertStage: r.sslAlertStage,
    openIncidentId: r.openIncidentId,
  };
}

/** Runs `worker` over `items` with `size` lanes. An item is skipped (not started) when `canStart` says no. */
async function pool<T>(items: T[], size: number, canStart: (item: T) => boolean, worker: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const lanes = Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next++];
      if (!canStart(item)) continue;
      await worker(item);
    }
  });
  await Promise.all(lanes);
}

export async function runDueChecks(now: Date = new Date()): Promise<RunSummary> {
  const t0 = Date.now();
  const slotMs = Math.floor(now.getTime() / 60000) * 60000;
  const slot = new Date(slotMs);
  const runId = randomUUID();
  const summary: RunSummary = { claimed: 0, checked: 0, events: 0, skippedMaintenance: 0, deferred: 0, ms: 0 };

  // Claim every due monitor in one statement; the common "nothing due" case costs this one query.
  const claimed = await prisma.$executeRaw`
    UPDATE "plans_seo_pipeline"."wm_monitors"
    SET "nextCheckAt" = ${sqlUtc(slot)}::text::timestamp + ("intervalSec" * interval '1 second'), "claimToken" = ${runId}
    WHERE "paused" = false AND "nextCheckAt" <= ${sqlUtc(now)}::text::timestamp`;

  if (claimed > 0) {
    summary.claimed = claimed;
    await processClaimed(runId, now, slot, t0, summary);
  }

  if (new Date(slotMs).getUTCMinutes() === 7) await housekeeping(now);
  summary.ms = Date.now() - t0;
  return summary;
}

async function processClaimed(runId: string, now: Date, slot: Date, t0: number, summary: RunSummary): Promise<void> {
  // Longest-unchecked first, so a run that cannot reach every monitor does not starve the same ones each time.
  const monitors = (await prisma.wmMonitor.findMany({
    where: { claimToken: runId },
    orderBy: { lastCheckedAt: { sort: "asc", nulls: "first" } },
  })) as Row[];
  const orgIds = Array.from(new Set(monitors.map((m) => m.organizationId)));
  const [windows, settingsRows] = await Promise.all([
    prisma.wmMaintenance.findMany({
      where: { organizationId: { in: orgIds }, startsAt: { lte: now }, endsAt: { gt: now } },
      select: { organizationId: true, monitorId: true },
    }),
    prisma.wmSettings.findMany({ where: { organizationId: { in: orgIds } } }),
  ]);
  const settings = new Map(settingsRows.map((s) => [s.organizationId, s]));
  const inWindow = (m: Row) =>
    windows.some((w) => w.organizationId === m.organizationId && (w.monitorId === null || w.monitorId === m.id));

  const due = monitors.filter((m) => {
    if (inWindow(m)) {
      summary.skippedMaintenance++;
      return false;
    }
    return true;
  });

  const results = new Map<string, CheckResult>();
  const checkedAtById = new Map<string, Date>();
  const checkDeadline = t0 + CHECK_DEADLINE_MS;
  await pool(
    due,
    CONCURRENCY,
    // A check that could still be running at the deadline is not started at all.
    (m) => Date.now() + m.timeoutMs <= checkDeadline,
    async (m) => {
      const r = await runCheck({
        url: m.url,
        timeoutMs: m.timeoutMs,
        keyword: m.keyword,
        keywordMode: m.keywordMode === "absent" ? "absent" : "present",
      });
      results.set(m.id, r);
      checkedAtById.set(m.id, new Date());
    },
  );
  summary.checked = results.size;

  // Monitors that were not started go back to "due", so the next run (one minute later) picks them up first.
  const deferredIds = due.filter((m) => !results.has(m.id)).map((m) => m.id);
  if (deferredIds.length) {
    summary.deferred = deferredIds.length;
    await prisma.wmMonitor.updateMany({ where: { id: { in: deferredIds }, claimToken: runId }, data: { nextCheckAt: slot } });
  }

  const checkRows: { monitorId: string; checkedAt: Date; ok: boolean; httpStatus: number | null; responseMs: number | null; cause: string | null }[] = [];
  const plainIds: string[] = [];
  const slackJobs: SlackJob[] = [];

  for (const m of due) {
    const result = results.get(m.id);
    if (!result) continue;
    const checkedAt = checkedAtById.get(m.id) ?? now;
    checkRows.push({
      monitorId: m.id,
      checkedAt,
      ok: result.ok,
      httpStatus: result.httpStatus,
      responseMs: result.responseMs,
      cause: result.cause,
    });
    const cf = settings.get(m.organizationId)?.confirmFailures ?? 2;
    const out = applyResult(toState(m), result, { confirmFailures: cf, now: checkedAt, slot });
    if (!out.patch) {
      plainIds.push(m.id);
      continue;
    }
    try {
      const data: Record<string, unknown> = { ...out.patch, lastCheckedAt: checkedAt };
      let incidentId: string | null = m.openIncidentId;
      // The incident and the monitor row change together or not at all.
      const ops: Prisma.PrismaPromise<unknown>[] = [];
      if (out.incident.open) {
        incidentId = randomUUID();
        data.openIncidentId = incidentId;
        ops.push(
          prisma.wmIncident.create({
            data: {
              id: incidentId,
              organizationId: m.organizationId,
              monitorId: m.id,
              cause: out.incident.open.cause,
              causeDetail: out.incident.open.causeDetail,
              httpStatus: out.incident.open.httpStatus,
              startedAt: out.incident.open.startedAt,
            },
          }),
        );
      }
      if (out.incident.resolve?.id) {
        // updateMany: a missing incident row must not keep the monitor stuck on DOWN.
        ops.push(
          prisma.wmIncident.updateMany({
            where: { id: out.incident.resolve.id },
            data: { resolvedAt: out.incident.resolve.resolvedAt, durationSec: out.incident.resolve.durationSec },
          }),
        );
      }
      ops.push(prisma.wmMonitor.update({ where: { id: m.id }, data }));
      await prisma.$transaction(ops);
      summary.events += out.events.length;
      for (const event of out.events) slackJobs.push({ m, event, incidentId });
    } catch (e) {
      console.warn("[website-monitor] could not save a result:", e instanceof Error ? e.message : e);
    }
  }

  if (checkRows.length) await prisma.wmCheck.createMany({ data: checkRows });
  if (plainIds.length) {
    await prisma.wmMonitor.updateMany({ where: { id: { in: plainIds } }, data: { lastCheckedAt: now } });
  }

  await sendSlack(slackJobs, settings, t0 + SLACK_DEADLINE_MS);
}

interface SlackJob {
  m: Row;
  event: WmEvent;
  incidentId: string | null;
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Posts the events of one run, grouped per organization into a few combined messages. */
async function sendSlack(
  jobs: SlackJob[],
  settings: Map<string, { slackWebhookEnc: string | null; notifyDown: boolean; notifyUp: boolean; notifySsl: boolean }>,
  deadlineMs: number,
): Promise<void> {
  const appUrl = process.env.VERCEL_PROJECT_PRODUCTION_URL || null;
  const byOrg = new Map<string, SlackJob[]>();
  for (const job of jobs) {
    const s = settings.get(job.m.organizationId);
    if (!s || !s.slackWebhookEnc || !job.m.notify) continue;
    const t = job.event.type;
    const wanted = t === "down" || t === "slow" ? s.notifyDown : t === "up" ? s.notifyUp : s.notifySsl;
    if (!wanted) continue;
    const list = byOrg.get(job.m.organizationId);
    if (list) list.push(job);
    else byOrg.set(job.m.organizationId, [job]);
  }

  for (const [orgId, list] of Array.from(byOrg.entries())) {
    let url: string | null = null;
    try {
      const d = decrypt(settings.get(orgId)?.slackWebhookEnc || "");
      url = isSlackWebhook(d) ? d : null;
    } catch {
      console.warn("[website-monitor] could not decrypt the Slack webhook for an organization");
    }
    if (!url) continue;
    for (let i = 0; i < list.length; i += SLACK_CHUNK) {
      if (Date.now() > deadlineMs) {
        console.warn(`[website-monitor] ${list.length - i} Slack event(s) not sent: the run is out of time`);
        break;
      }
      if (i > 0) await pause(1100);
      const chunk = list.slice(i, i + SLACK_CHUNK);
      try {
        const res = await postSlack(url, chunk.map((j) => messageFor(j.event, j.m, appUrl)).join("\n\n"));
        if (!res.ok) {
          console.warn(`[website-monitor] Slack message (${chunk.length} event(s)) failed: ${res.error}`);
          continue;
        }
        const alerted = chunk.filter((j) => j.event.type === "down" && j.incidentId).map((j) => j.incidentId as string);
        if (alerted.length) {
          await prisma.wmIncident.updateMany({ where: { id: { in: alerted } }, data: { alertedAt: new Date() } });
        }
      } catch (e) {
        console.warn("[website-monitor] Slack step failed:", e instanceof Error ? e.message : e);
      }
    }
  }
}

async function housekeeping(now: Date): Promise<void> {
  try {
    const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    const from = new Date(todayUtc - 86400000);
    const to = new Date(todayUtc);
    const day = from.toISOString().slice(0, 10);
    await prisma.$executeRaw`
      INSERT INTO "plans_seo_pipeline"."wm_daily_stats" ("id", "monitorId", "day", "checks", "okChecks", "avgMs", "minMs", "maxMs")
      SELECT md5(random()::text || "monitorId"), "monitorId", ${day}, COUNT(*)::int,
             COUNT(*) FILTER (WHERE "ok")::int,
             ROUND(AVG("responseMs") FILTER (WHERE "ok"))::int,
             MIN("responseMs") FILTER (WHERE "ok"),
             MAX("responseMs") FILTER (WHERE "ok")
      FROM "plans_seo_pipeline"."wm_checks"
      WHERE "checkedAt" >= ${sqlUtc(from)}::text::timestamp AND "checkedAt" < ${sqlUtc(to)}::text::timestamp
      GROUP BY "monitorId"
      ON CONFLICT ("monitorId", "day") DO UPDATE SET
        "checks" = EXCLUDED."checks", "okChecks" = EXCLUDED."okChecks",
        "avgMs" = EXCLUDED."avgMs", "minMs" = EXCLUDED."minMs", "maxMs" = EXCLUDED."maxMs"`;
    await prisma.wmCheck.deleteMany({ where: { checkedAt: { lt: new Date(now.getTime() - 30 * 86400000) } } });
  } catch (e) {
    console.warn("[website-monitor] housekeeping failed:", e instanceof Error ? e.message : e);
  }
}

