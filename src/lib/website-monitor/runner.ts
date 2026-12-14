/**
 * Website Monitor: the cron runner. One call per minute claims every due monitor, checks them with a small
 * concurrency pool, saves the results and sends Slack messages.
 */
import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { runCheck, type CheckResult } from "./check";
import { applyResult, type MonitorState, type WmEvent } from "./engine";
import { daysLeft, expiryStage, lookupDomain, shouldAlert } from "./domain";
import { startCostMeter } from "./cost";
import { recordUptimeCost } from "./cost-record";
import { loadMentions } from "./owners";
import { messageFor, type SlackMention } from "./slack";
import { channelsFor, destinationKey, loadRouting, resolveDestinations, sendToDestination, type Destination } from "./slack-channels";
import type { MonitorStatus } from "./types";
import { sqlUtc } from "./util";

const CONCURRENCY = 20;
/** Every check must be finished by this point of the run, which leaves time to save results and post to Slack. */
const CHECK_DEADLINE_MS = 40_000;
/** No Slack message is started after this point of the run (the route is cut at 60 s). */
const SLACK_DEADLINE_MS = 55_000;
/** Events per Slack message. One message per event would hit Slack's limit of about one message a second. */
const SLACK_CHUNK = 20;
/** A "blocked" warning is not repeated while the site refused the monitor at any time in this period before the check. */
const BLOCKED_QUIET_MS = 24 * 3600_000;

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

  // Every monitor actually checked in this call; its share of the call's function cost is recorded at the end.
  const checkedIds: string[] = [];
  const meter = startCostMeter();
  try {
    if (claimed > 0) {
      summary.claimed = claimed;
      await processClaimed(runId, now, slot, t0, summary, checkedIds);
    }
    await domainStep(now, t0);

    if (new Date(slotMs).getUTCMinutes() === 7) await housekeeping(now);
  } finally {
    await recordUptimeCost(checkedIds, { ...meter.stop(), invocations: 1 }, now);
  }
  summary.ms = Date.now() - t0;
  return summary;
}

async function processClaimed(runId: string, now: Date, slot: Date, t0: number, summary: RunSummary, checkedIds: string[]): Promise<void> {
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
  results.forEach((_r, id) => checkedIds.push(id));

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
      for (const event of out.events) {
        if (event.type === "blocked" && (await blockedRecently(m.id, checkedAt))) continue;
        slackJobs.push({ m, event, incidentId });
      }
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

/**
 * True when the site already refused the monitor in the 24 hours before this check, so the warning was sent then.
 * A refused check is stored as a passing check with an HTTP status of 400 or more (see blockedNote in check.ts);
 * the row of the current check is not written yet when this runs. A site that flips between refusing and answering
 * therefore warns once, and again only after a full quiet day. If the lookup fails the warning is sent.
 */
async function blockedRecently(monitorId: string, checkedAt: Date): Promise<boolean> {
  try {
    const earlier = await prisma.wmCheck.findFirst({
      where: {
        monitorId,
        ok: true,
        httpStatus: { gte: 400 },
        checkedAt: { gte: new Date(checkedAt.getTime() - BLOCKED_QUIET_MS), lt: checkedAt },
      },
      select: { id: true },
    });
    return earlier !== null;
  } catch (e) {
    console.warn("[website-monitor] could not look up earlier blocked checks:", e instanceof Error ? e.message : e);
    return false;
  }
}

interface SlackJob {
  m: Pick<Row, "id" | "organizationId" | "name" | "url" | "notify">;
  event: WmEvent;
  incidentId: string | null;
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The Slack toggles of an organization; one without a wm_settings row (bot token only) has every toggle on. */
type SlackToggles = { slackWebhookEnc: string | null; notifyDown: boolean; notifyUp: boolean; notifySsl: boolean };

/** Pause between two messages to the same destination (Slack allows about one a second) and between two destinations. */
const SAME_DESTINATION_PAUSE_MS = 1100;
const OTHER_DESTINATION_PAUSE_MS = 300;

/**
 * Posts the events of one run. Each event goes to every destination of its monitor (its Website Monitor channels, the default channel
 * or the webhook, see slack-channels.ts); events that share a destination are combined into messages of up to SLACK_CHUNK.
 * An incident counts as alerted when at least one message carrying it was delivered.
 */
async function sendSlack(jobs: SlackJob[], settings: Map<string, SlackToggles>, deadlineMs: number): Promise<void> {
  if (jobs.length === 0) return;
  const appUrl = process.env.VERCEL_PROJECT_PRODUCTION_URL || null;

  // Where each organization and monitor posts: one lookup per table for the whole run.
  let routing: Awaited<ReturnType<typeof loadRouting>>;
  try {
    const orgIds = Array.from(new Set(jobs.map((j) => j.m.organizationId)));
    const monitorIds = Array.from(new Set(jobs.map((j) => j.m.id)));
    routing = await loadRouting(orgIds, monitorIds, new Map(orgIds.map((id) => [id, settings.get(id)?.slackWebhookEnc ?? null])));
  } catch (e) {
    console.warn("[website-monitor] Could not load the Slack destinations:", e instanceof Error ? e.message : e);
    return;
  }

  const groups = new Map<string, { dest: Destination; list: SlackJob[] }>();
  for (const job of jobs) {
    if (!job.m.notify) continue;
    const s = settings.get(job.m.organizationId);
    const t = job.event.type;
    const wanted = t === "down" || t === "slow" || t === "blocked" ? (s?.notifyDown ?? true) : t === "up" ? (s?.notifyUp ?? true) : (s?.notifySsl ?? true);
    if (!wanted) continue;
    const dests = resolveDestinations(routing.orgs.get(job.m.organizationId), channelsFor(routing.channels.get(job.m.id), "monitor"));
    const seenKeys = new Set<string>();
    for (const dest of dests) {
      if (dest.via === "none") continue;
      const key = destinationKey(job.m.organizationId, dest);
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      const group = groups.get(key);
      if (group) group.list.push(job);
      else groups.set(key, { dest, list: [job] });
    }
  }

  // Who to tag, per monitor: one lookup for the whole run. Any failure only means the alerts go out without a mention.
  let mentionsByMonitor = new Map<string, SlackMention[]>();
  try {
    const ids = Array.from(new Set(Array.from(groups.values()).flatMap((g) => g.list.map((j) => j.m.id))));
    mentionsByMonitor = await loadMentions(ids);
  } catch (e) {
    console.warn("[website-monitor] Could not load the owners to tag, sending without mentions:", e instanceof Error ? e.message : e);
  }

  let first = true;
  for (const { dest, list } of Array.from(groups.values())) {
    for (let i = 0; i < list.length; i += SLACK_CHUNK) {
      if (Date.now() > deadlineMs) {
        console.warn(`[website-monitor] ${list.length - i} Slack event(s) not sent: the run is out of time`);
        break;
      }
      if (!first) await pause(i > 0 ? SAME_DESTINATION_PAUSE_MS : OTHER_DESTINATION_PAUSE_MS);
      first = false;
      const chunk = list.slice(i, i + SLACK_CHUNK);
      try {
        const res = await sendToDestination(dest, chunk.map((j) => messageFor(j.event, j.m, appUrl, mentionsByMonitor.get(j.m.id) ?? [])).join("\n\n"));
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

// ---------------------------------------------------------------------------
// Domain expiry: each monitor's domain is looked up about once a day, a few per run
// ---------------------------------------------------------------------------

/** Lookups per run. At one run a minute this covers thousands of monitors a day. */
const DOMAIN_BATCH = 3;
/** The step only starts while this much of the run is unused, so the checks and their Slack messages always go first. */
const DOMAIN_START_LIMIT_MS = 35_000;
const DOMAIN_LOOKUP_BUDGET_MS = 10_000;
const DOMAIN_RECHECK_MS = 24 * 3600_000;
/** A lookup that gave no expiry date at all is tried again sooner. */
const DOMAIN_RETRY_MS = 6 * 3600_000;
/** Set when the wm_domains table is not there yet, so the step is not tried on every run. */
let domainSkipUntil = 0;

/** The table is missing: Prisma reports it as P2021 from a model call and as P2010 / 42P01 from raw SQL. */
function isMissingDomainTable(e: unknown): boolean {
  const err = e as { code?: unknown; message?: unknown; meta?: { code?: unknown } | null } | null;
  if (err?.code === "P2021") return true;
  return err?.code === "P2010" && (err.meta?.code === "42P01" || (typeof err.message === "string" && err.message.includes("42P01")));
}

interface DomainDue {
  id: string;
  organizationId: string;
  name: string;
  url: string;
  notify: boolean;
  domain: string | null;
  expiresAt: Date | null;
  registrar: string | null;
  alertStage: number | null;
}

async function domainStep(now: Date, t0: number): Promise<void> {
  if (Date.now() < domainSkipUntil || Date.now() - t0 > DOMAIN_START_LIMIT_MS) return;
  try {
    const due = await prisma.$queryRaw<DomainDue[]>`
      SELECT m."id", m."organizationId", m."name", m."url", m."notify",
             d."domain", d."expiresAt", d."registrar", d."alertStage"
      FROM "plans_seo_pipeline"."wm_monitors" m
      LEFT JOIN "plans_seo_pipeline"."wm_domains" d ON d."monitorId" = m."id"
      WHERE m."paused" = false
        AND (d."id" IS NULL
          OR d."checkedAt" <= ${sqlUtc(new Date(now.getTime() - DOMAIN_RECHECK_MS))}::text::timestamp
          OR (d."expiresAt" IS NULL AND d."error" IS NOT NULL
              AND d."checkedAt" <= ${sqlUtc(new Date(now.getTime() - DOMAIN_RETRY_MS))}::text::timestamp))
      ORDER BY d."checkedAt" ASC NULLS FIRST, m."id" ASC
      LIMIT ${DOMAIN_BATCH}`;
    if (due.length === 0) return;

    const deadline = Date.now() + DOMAIN_LOOKUP_BUDGET_MS;
    const results = await Promise.all(due.map((row) => lookupDomain(row.url, deadline)));
    const jobs: SlackJob[] = [];
    for (let i = 0; i < due.length; i++) {
      const row = due[i];
      const r = results[i];
      // A failed lookup keeps what was known before, so the countdown and its alerts go on.
      const domain = r.ok ? r.domain : row.domain;
      const expiresAt = r.ok ? r.expiresAt : row.expiresAt;
      const registrar = r.ok ? r.registrar : row.registrar;
      const error = r.ok ? (r.expiresAt ? null : "Registry does not publish an expiry date") : r.error;
      const days = expiresAt ? daysLeft(expiresAt, now) : null;
      const stage = days === null ? null : expiryStage(days);
      const prevStage = domain === row.domain ? row.alertStage : null;
      const data = { domain, expiresAt, registrar, checkedAt: now, alertStage: stage, error };
      await prisma.wmDomain.upsert({ where: { monitorId: row.id }, create: { monitorId: row.id, ...data }, update: data });
      if (domain && expiresAt && days !== null && shouldAlert(stage, prevStage)) {
        jobs.push({ m: row, event: { type: "domain", domain, daysLeft: days, expiresAt }, incidentId: null });
      }
    }
    if (jobs.length === 0) return;
    const orgIds = Array.from(new Set(jobs.map((j) => j.m.organizationId)));
    const settingsRows = await prisma.wmSettings.findMany({ where: { organizationId: { in: orgIds } } });
    await sendSlack(jobs, new Map(settingsRows.map((s) => [s.organizationId, s])), t0 + SLACK_DEADLINE_MS);
  } catch (e) {
    if (isMissingDomainTable(e)) {
      domainSkipUntil = Date.now() + 10 * 60_000;
      return;
    }
    console.warn("[website-monitor] Domain step failed:", e instanceof Error ? e.message : e);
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

