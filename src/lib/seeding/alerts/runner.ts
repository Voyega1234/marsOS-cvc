/**
 * Seeding > Google Alerts: checks terms and sends the daily Slack summary. This is where the money is spent.
 *
 * Two ways to check a term (owner's rule, 2026-12-22):
 *   - "scheduled": the working-day round. Reads the term's Google Alerts RSS feed and nothing else. Never paid.
 *   - "scan": the first look at a new term, and "scan again" pressed by a person. Searches Google News and Google web
 *     search through DataForSEO (paid), and reads the feed too when the term has one.
 *
 * A term is claimed with a conditional update before any paid call, so two requests (a double click, a cron tick and
 * a person) never pay for the same term twice. Whatever happens after the claim, the claim is released at the end.
 */
import { prisma } from "@/lib/prisma";
import { logAIJob } from "@/lib/logAIJob";
import { hasDfsCreds } from "@/lib/dfsClient";
import { mapLimit } from "@/lib/local-seo/util";
import { slackPostMessage } from "@/lib/website-monitor/slack";
import { getBotToken } from "@/lib/website-monitor/slack-channels";
import { cleanAliases, cleanCompetitors } from "../clean";
import { buildTargets } from "../mentions";
import type { SdCtx } from "../server";
import { SdError, roundUsd } from "../util";
import { bangkokDay, digestText, type DigestItem } from "./digest";
import { fetchAlertFeed, type AlertFeedResult } from "./feed";
import { toItems } from "./items";
import { buildQuery } from "./query";
import { fetchNews, fetchWeb, type AlertSearchResult, type RawAlertRow } from "./sources";
import { ALERT_CHECK_STALE_MS, toAlertItemDTO } from "./store";
import {
  ALERT_ITEMS_IN_DIGEST,
  ALERT_KINDS,
  type AlertKind,
  type AlertRunResult,
  type AlertSendResult,
} from "./types";

export interface AlertDeps {
  ready: () => boolean;
  fetchNews: (query: string) => Promise<AlertSearchResult>;
  fetchWeb: (query: string) => Promise<AlertSearchResult>;
  fetchFeed: (url: string) => Promise<AlertFeedResult>;
  now: () => Date;
}

export const realDeps: AlertDeps = {
  ready: hasDfsCreds,
  fetchNews: (q) => fetchNews(q),
  fetchWeb,
  fetchFeed: fetchAlertFeed,
  now: () => new Date(),
};

export interface CheckableAlert {
  id: string;
  organizationId: string;
  projectId: string;
  term: string;
  kind: string;
  feedUrl: string | null;
}

/** "scheduled" = Google Alerts feed only, free. "scan" = paid search (plus the feed), started by a person. */
export type CheckMode = "scheduled" | "scan";

export interface CheckOptions {
  mode: CheckMode;
  project: { brandName: string | null; brandAliases: unknown; competitors: unknown };
  settings: { useNews: boolean; useWeb: boolean };
  userId: string;
  deps: AlertDeps;
}

export interface CheckResult {
  status: "done" | "failed" | "busy";
  newItems: number;
  costUsd: number;
}

const MAX_ERROR = 400;
/** 20 terms at most, so each of the 10 workers checks 2 terms one after the other. */
const PARALLEL_CHECKS = 10;
/**
 * No check is started this long after a request began. One check lasts at most ALERT_SEARCH_TIMEOUT_MS (110 s) plus its
 * writes, so the last one still ends inside the 300 s the routes allow.
 */
export const ALERT_START_BUDGET_MS = 170_000;
/**
 * Unsent items older than this are left out of a summary. 4 days: the scheduled round rests on Saturday and Sunday, so a
 * page found after Friday's summary still has to be in Monday's.
 */
const DIGEST_WINDOW_MS = 96 * 60 * 60_000;
const DIGEST_READ_LIMIT = 1000;

function kindOf(v: string): AlertKind {
  return (ALERT_KINDS as readonly string[]).includes(v) ? (v as AlertKind) : "keyword";
}

/** Runs one paid search and writes its row in AI Cost. The row is written whatever the outcome. */
async function paidSearch(
  alert: CheckableAlert,
  userId: string,
  source: "news" | "web",
  query: string,
  run: () => Promise<AlertSearchResult>,
): Promise<AlertSearchResult> {
  const res = await run();
  await logAIJob({
    organizationId: alert.organizationId,
    jobType: source === "news" ? "SEEDING_ALERT_NEWS" : "SEEDING_ALERT_WEB",
    modelProvider: "dataforseo",
    modelName: source === "news" ? "google-news" : "google-organic",
    status: res.ok ? "SUCCESS" : "FAILED",
    externalCost: roundUsd(res.costUsd),
    externalCalls: 1,
    externalApi: "dataforseo",
    errorMessage: res.ok ? undefined : res.error,
    createdById: userId,
    inputSummary: `${alert.term} · ${query}`,
  });
  return res;
}

export async function checkAlert(alert: CheckableAlert, opts: CheckOptions): Promise<CheckResult> {
  const { deps } = opts;
  const paid = opts.mode === "scan";
  // The scheduled round has nothing to read for a term without a feed, and must not fall back to a paid search.
  if (!paid && !alert.feedUrl) return { status: "done", newItems: 0, costUsd: 0 };
  const startedAt = deps.now();
  const claim = await prisma.sdAlert.updateMany({
    where: {
      id: alert.id,
      organizationId: alert.organizationId,
      OR: [{ checkingAt: null }, { checkingAt: { lt: new Date(startedAt.getTime() - ALERT_CHECK_STALE_MS) } }],
    },
    data: { checkingAt: startedAt },
  });
  if (claim.count === 0) return { status: "busy", newItems: 0, costUsd: 0 };

  const kind = kindOf(alert.kind);
  const errors: string[] = [];
  let attempts = 0;
  let failures = 0;
  let costUsd = 0;
  let newItems = 0;
  let saveFailed = false;

  try {
    const rows: RawAlertRow[] = [];
    const jobs: Array<Promise<{ label: string; ok: boolean; rows: RawAlertRow[]; error: string; costUsd: number }>> = [];
    if (alert.feedUrl) {
      jobs.push(
        deps.fetchFeed(alert.feedUrl).then((res) => ({
          label: "Google Alerts",
          ok: res.ok,
          rows: res.ok ? res.rows : [],
          error: res.ok ? "" : res.error,
          costUsd: 0,
        })),
      );
    }
    if (paid && deps.ready()) {
      const query = buildQuery(kind, alert.term);
      const search = (source: "news" | "web", label: string, run: () => Promise<AlertSearchResult>) =>
        paidSearch(alert, opts.userId, source, query, run).then((res) => ({
          label,
          ok: res.ok,
          rows: res.ok ? res.rows : [],
          error: res.ok ? "" : res.error,
          costUsd: res.costUsd,
        }));
      if (opts.settings.useNews) jobs.push(search("news", "Google News", () => deps.fetchNews(query)));
      if (opts.settings.useWeb) jobs.push(search("web", "Google Search", () => deps.fetchWeb(query)));
    }
    if (!jobs.length) {
      // A scan of a term without a feed, and no DataForSEO account to search with.
      attempts = 1;
      failures = 1;
      errors.push("ยังไม่ได้ตั้งค่า DataForSEO");
    } else {
      attempts = jobs.length;
      for (const job of await Promise.all(jobs)) {
        costUsd += job.costUsd;
        if (job.ok) rows.push(...job.rows);
        else {
          failures++;
          errors.push(`${job.label}: ${job.error}`);
        }
      }
    }

    if (rows.length) {
      const project = opts.project;
      const targets = buildTargets({
        brandName: project.brandName,
        brandAliases: cleanAliases(project.brandAliases),
        competitors: cleanCompetitors(project.competitors),
      });
      const items = toItems(rows, { kind, term: alert.term, targets });
      if (items.length) {
        const res = await prisma.sdAlertItem.createMany({
          data: items.map((i) => ({ organizationId: alert.organizationId, projectId: alert.projectId, alertId: alert.id, ...i })),
          skipDuplicates: true,
        });
        newItems = res.count;
      }
    }
  } catch (e) {
    console.error("[seeding-alerts] could not check a term:", e instanceof Error ? e.message : e);
    saveFailed = true;
    errors.push("บันทึกผลการตรวจไม่สำเร็จ กดลองใหม่ได้");
  }

  const failed = saveFailed || (attempts > 0 && failures === attempts);
  const finishedAt = deps.now();
  await prisma.sdAlert.updateMany({
    where: { id: alert.id, organizationId: alert.organizationId },
    data: {
      checkingAt: null,
      lastCheckedAt: finishedAt,
      lastCheckDay: bangkokDay(finishedAt),
      lastNewCount: newItems,
      costUsd: { increment: roundUsd(costUsd) },
      lastError: errors.length ? errors.join("; ").slice(0, MAX_ERROR) : null,
    },
  });
  return { status: failed ? "failed" : "done", newItems, costUsd: roundUsd(costUsd) };
}

export interface RunPick {
  /** One term, active or not. */
  alertId?: string;
  /** These terms, active or not (the first scan of terms that were just added). */
  alertIds?: string[];
  /** "scan" (default) pays for a search. "scheduled" reads the Google Alerts feeds only, free. */
  mode?: CheckMode;
}

/** Checks the active terms of a project, or the terms that were picked, 10 at a time. */
export async function runProjectAlerts(ctx: SdCtx, projectId: string, pick: RunPick = {}, deps: AlertDeps = realDeps): Promise<AlertRunResult> {
  const mode: CheckMode = pick.mode ?? "scan";
  const ids = pick.alertId ? [pick.alertId] : pick.alertIds?.length ? pick.alertIds : null;
  const project = await prisma.sdProject.findFirst({ where: { id: projectId, organizationId: ctx.orgId } });
  if (!project) throw new SdError("ไม่พบโปรเจกต์นี้", 404);
  if (project.archived) throw new SdError("โปรเจกต์นี้ถูกเก็บถาวรแล้ว ตรวจ term ไม่ได้", 400);
  const setting = await prisma.sdAlertSetting.findUnique({ where: { projectId } });
  const settings = { useNews: setting?.useNews ?? true, useWeb: setting?.useWeb ?? true };

  const alerts = await prisma.sdAlert.findMany({
    where: {
      organizationId: ctx.orgId,
      projectId,
      ...(ids ? { id: { in: ids } } : { active: true }),
      ...(mode === "scheduled" ? { feedUrl: { not: null } } : {}),
    },
    orderBy: { createdAt: "asc" },
  });
  if (pick.alertId && !alerts.length) throw new SdError(mode === "scheduled" ? "term นี้ยังไม่มีลิงก์ RSS ของ Google Alerts" : "ไม่พบ term นี้", 404);

  const out: AlertRunResult = { checked: 0, failed: 0, newItems: 0, costUsd: 0, busy: 0, skipped: 0 };
  const began = Date.now();
  const results = await mapLimit(alerts, PARALLEL_CHECKS, async (a): Promise<CheckResult | null> => {
    if (Date.now() - began > ALERT_START_BUDGET_MS) return null;
    try {
      return await checkAlert(a, { mode, project, settings, userId: ctx.userId, deps });
    } catch (e) {
      console.error("[seeding-alerts] check failed:", e instanceof Error ? e.message : e);
      return { status: "failed", newItems: 0, costUsd: 0 } as CheckResult;
    }
  });
  for (const r of results) {
    if (!r) {
      out.skipped++;
      continue;
    }
    if (r.status === "busy") out.busy++;
    else {
      out.checked++;
      if (r.status === "failed") out.failed++;
    }
    out.newItems += r.newItems;
    out.costUsd += r.costUsd;
  }
  out.costUsd = roundUsd(out.costUsd);
  return out;
}

/** The address of the alerts page of a project, from the same env the Website Monitor uses for links back into the app. */
function alertsPageUrl(projectId: string): string | null {
  const host = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim().replace(/\/+$/, "");
  if (!host) return null;
  const base = /^https?:\/\//i.test(host) ? host : `https://${host}`;
  return `${base}/seeding/${projectId}/alerts`;
}

/**
 * Posts the pages that were found and not sent yet to the project's Slack channel.
 * markDay also records today as the day of the summary (a manual send counts as the day's summary).
 */
export async function sendDigest(orgId: string, projectId: string, now: Date, opts: { markDay?: boolean } = {}): Promise<AlertSendResult> {
  const project = await prisma.sdProject.findFirst({ where: { id: projectId, organizationId: orgId }, select: { id: true, name: true } });
  if (!project) throw new SdError("ไม่พบโปรเจกต์นี้", 404);
  const setting = await prisma.sdAlertSetting.findUnique({ where: { projectId } });

  const rows = await prisma.sdAlertItem.findMany({
    where: { organizationId: orgId, projectId, sentAt: null, firstSeenAt: { gte: new Date(now.getTime() - DIGEST_WINDOW_MS) } },
    orderBy: [{ brandHit: "desc" }, { firstSeenAt: "desc" }],
    take: DIGEST_READ_LIMIT,
  });
  if (!rows.length) return { sent: false, items: 0, reason: "ไม่มี content ใหม่ที่ยังไม่ได้ส่ง" };
  if (!setting?.slackChannelId) return { sent: false, items: 0, reason: "ยังไม่ได้เลือก Slack channel" };
  const token = await getBotToken(orgId);
  if (!token) return { sent: false, items: 0, reason: "ยังไม่ได้เชื่อม Slack bot" };

  const alerts = await prisma.sdAlert.findMany({ where: { organizationId: orgId, projectId }, select: { id: true, term: true, kind: true } });
  const byId = new Map(alerts.map((a) => [a.id, a]));
  const items: DigestItem[] = rows.slice(0, ALERT_ITEMS_IN_DIGEST).map((r) => {
    const dto = toAlertItemDTO(r, byId.get(r.alertId));
    return { term: dto.term, kind: dto.kind, url: dto.url, title: dto.title, domain: dto.domain, source: dto.source };
  });
  const text = digestText({
    projectName: project.name,
    day: bangkokDay(now),
    items,
    total: rows.length,
    brandHits: rows.filter((r) => r.brandHit).length,
    pageUrl: alertsPageUrl(projectId),
  });

  const res = await slackPostMessage(token, setting.slackChannelId, text);
  if (!res.ok) {
    await prisma.sdAlertSetting.updateMany({ where: { projectId }, data: { lastDigestError: (res.error ?? "ส่ง Slack ไม่สำเร็จ").slice(0, MAX_ERROR) } });
    return { sent: false, items: 0, reason: res.error ?? "ส่ง Slack ไม่สำเร็จ" };
  }
  // Exactly the items that were counted in the message; pages found while it was being sent stay for the next one.
  await prisma.sdAlertItem.updateMany({ where: { id: { in: rows.map((r) => r.id) } }, data: { sentAt: now } });
  await prisma.sdAlertSetting.updateMany({
    where: { projectId },
    data: { lastDigestAt: now, lastDigestError: null, ...(opts.markDay ? { lastDigestDay: bangkokDay(now) } : {}) },
  });
  return { sent: true, items: rows.length, reason: null };
}
