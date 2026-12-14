/**
 * Website Monitor: writes the running cost of the cron routes into AIJob so it shows on the AI Cost page.
 * Every exported function catches everything and never throws: a cost-recording failure must never break a check
 * or a scan.
 */
import { prisma } from "@/lib/prisma";
import {
  WM_COST_RATES, WM_JOB_SCAN, WM_JOB_UPTIME, buildCostHistory, estimateFunctionCostUsd, groupCostSites, historyStart,
  scanCostJobId, splitUsage, sumCostSites, uptimeCostJobId, wmJobInput,
  type WmCostMonth, type WmCostSite, type WmUsage,
} from "./cost";

export type { WmCostMonth, WmCostSite };

const WARN = "[website-monitor] could not record the cost:";
const msg = (e: unknown) => (e instanceof Error ? e.message.slice(0, 200) : "unknown error");
const PARALLEL = 8;

type RowStatus = "RUNNING" | "SUCCESS" | "FAILED";

interface Entry {
  id: string;
  monitorId: string;
  jobType: string;
  usd: number;
  status: RowStatus;
  errorMessage: string | null;
}

const rowData = (e: Entry) => ({
  jobType: e.jobType,
  status: e.status,
  modelProvider: "VERCEL",
  modelName: "vercel-function",
  externalApi: "Vercel Function",
  externalCost: e.usd,
  externalCalls: 1,
  tokenUsed: null,
  input: wmJobInput(e.monitorId),
  errorMessage: e.errorMessage,
});

async function inChunks<T>(items: T[], fn: (item: T) => Promise<void>): Promise<void> {
  for (let i = 0; i < items.length; i += PARALLEL) {
    await Promise.all(items.slice(i, i + PARALLEL).map(fn));
  }
}

/** Adds one call's cost to a row, creating the row when it does not exist yet. */
async function bump(entries: Entry[]): Promise<void> {
  const missing: Entry[] = [];
  await inChunks(entries, async (e) => {
    try {
      const r = await prisma.aIJob.updateMany({
        where: { id: e.id },
        data: {
          externalCost: { increment: e.usd },
          externalCalls: { increment: 1 },
          status: e.status,
          errorMessage: e.errorMessage,
        },
      });
      if (r.count === 0) missing.push(e);
    } catch (err) {
      console.warn(WARN, msg(err));
    }
  });
  if (missing.length === 0) return;

  const monitors = await prisma.wmMonitor.findMany({
    where: { id: { in: Array.from(new Set(missing.map((e) => e.monitorId))) } },
    select: { id: true, organizationId: true, createdById: true },
  });
  const byId = new Map(monitors.map((m) => [m.id, m]));
  const orgIds = Array.from(new Set(monitors.map((m) => m.organizationId)));
  const creatorIds = Array.from(new Set(monitors.map((m) => m.createdById)));
  const [users, admins] = await Promise.all([
    prisma.user.findMany({ where: { id: { in: creatorIds } }, select: { id: true } }),
    prisma.user.findMany({
      where: { organizationId: { in: orgIds }, role: "ADMIN" },
      orderBy: { createdAt: "asc" },
      select: { id: true, organizationId: true },
    }),
  ]);
  const userExists = new Set(users.map((u) => u.id));
  const adminOfOrg = new Map<string, string>();
  admins.forEach((a) => {
    if (a.organizationId && !adminOfOrg.has(a.organizationId)) adminOfOrg.set(a.organizationId, a.id);
  });

  await inChunks(missing, async (e) => {
    try {
      const m = byId.get(e.monitorId);
      if (!m) return;
      const createdById = userExists.has(m.createdById) ? m.createdById : adminOfOrg.get(m.organizationId);
      if (!createdById) return;
      const made = await prisma.aIJob.createMany({
        data: [{ id: e.id, organizationId: m.organizationId, createdById, ...rowData(e) }],
        skipDuplicates: true,
      });
      if (made.count > 0) return;
      // Another call created the row between the update and the create: add to it.
      await prisma.aIJob.updateMany({
        where: { id: e.id },
        data: {
          externalCost: { increment: e.usd },
          externalCalls: { increment: 1 },
          status: e.status,
          errorMessage: e.errorMessage,
        },
      });
    } catch (err) {
      console.warn(WARN, msg(err));
    }
  });
}

/** One cron call of the uptime checker: split equally among the monitors actually checked; one row per monitor per Bangkok day. */
export async function recordUptimeCost(monitorIds: string[], usage: WmUsage, now: Date = new Date()): Promise<void> {
  try {
    const ids = Array.from(new Set(monitorIds));
    if (ids.length === 0) return;
    const usd = estimateFunctionCostUsd(splitUsage(usage, ids.length));
    await bump(ids.map((monitorId) => ({
      id: uptimeCostJobId(monitorId, now),
      monitorId,
      jobType: WM_JOB_UPTIME,
      usd,
      status: "SUCCESS" as const,
      errorMessage: null,
    })));
  } catch (e) {
    console.warn(WARN, msg(e));
  }
}

function scanStatus(scan: { status: string; error: string | null } | undefined): { status: RowStatus; errorMessage: string | null } {
  if (!scan) return { status: "FAILED", errorMessage: null };
  if (scan.status === "RUNNING") return { status: "RUNNING", errorMessage: null };
  if (scan.status === "DONE") return { status: "SUCCESS", errorMessage: null };
  return { status: "FAILED", errorMessage: scan.error ? scan.error.slice(0, 500) : null };
}

/** One cron call of the link scanner: split equally among the scans worked on in that call; one row per scan. */
export async function recordScanCost(scans: { scanId: string; monitorId: string }[], usage: WmUsage): Promise<void> {
  try {
    const list: { scanId: string; monitorId: string }[] = [];
    const seen = new Set<string>();
    scans.forEach((s) => {
      if (!seen.has(s.scanId)) {
        seen.add(s.scanId);
        list.push(s);
      }
    });
    if (list.length === 0) return;
    const usd = estimateFunctionCostUsd(splitUsage(usage, list.length));
    const rows = await prisma.wmLinkScan.findMany({
      where: { id: { in: list.map((s) => s.scanId) } },
      select: { id: true, status: true, error: true },
    });
    const byId = new Map(rows.map((r) => [r.id, r]));
    await bump(list.map((s) => ({
      id: scanCostJobId(s.scanId),
      monitorId: s.monitorId,
      jobType: WM_JOB_SCAN,
      usd,
      ...scanStatus(byId.get(s.scanId)),
    })));
  } catch (e) {
    console.warn(WARN, msg(e));
  }
}

/** Sets the status of a scan's cost row from the scan row. No-op when no cost row exists. */
export async function closeScanCost(scanId: string): Promise<void> {
  try {
    const scan = await prisma.wmLinkScan.findUnique({ where: { id: scanId }, select: { status: true, error: true } });
    const { status, errorMessage } = scanStatus(scan ?? undefined);
    await prisma.aIJob.updateMany({ where: { id: scanCostJobId(scanId) }, data: { status, errorMessage } });
  } catch (e) {
    console.warn(WARN, msg(e));
  }
}

export interface WmCostSummary {
  days: number;
  rates: typeof WM_COST_RATES;
  /** One row per monitored website, highest total first. */
  sites: WmCostSite[];
  totalUsd: number;
  /** Totals of each part over the chosen period. */
  uptimeUsd: number;
  scanUsd: number;
  uptimeRuns: number;
  scanCount: number;
  /** Last 6 Bangkok calendar months of every website together, oldest first. */
  history: WmCostMonth[];
  /** The same 6 months per website (key = monitor id). */
  historyBySite: Record<string, WmCostMonth[]>;
}

/** Per-site figures of the last `days` days for one organization. Unlike the recorders it may throw: the route turns that into an error response. */
export async function loadCostSummary(orgId: string, days: number): Promise<WmCostSummary> {
  const now = new Date();
  const since = new Date(now.getTime() - days * 86400_000);
  const jobTypes = { in: [WM_JOB_UPTIME, WM_JOB_SCAN] };
  const [groups, rows] = await Promise.all([
    prisma.aIJob.groupBy({
      by: ["input", "jobType"],
      where: { organizationId: orgId, jobType: jobTypes, createdAt: { gte: since } },
      _count: { id: true },
      _sum: { externalCost: true, externalCalls: true },
    }),
    prisma.aIJob.findMany({
      where: { organizationId: orgId, jobType: jobTypes, createdAt: { gte: historyStart(now) } },
      select: { input: true, jobType: true, externalCost: true, createdAt: true },
    }),
  ]);
  const sites = groupCostSites(groups.map((g) => ({
    input: g.input,
    jobType: g.jobType,
    count: g._count.id,
    costUsd: g._sum.externalCost,
    calls: g._sum.externalCalls,
  })));
  const ids = sites.map((s) => s.monitorId);
  const monitors = ids.length
    ? await prisma.wmMonitor.findMany({ where: { id: { in: ids }, organizationId: orgId }, select: { id: true, name: true, url: true } })
    : [];
  const bySite = new Map(sites.map((s) => [s.monitorId, s]));
  monitors.forEach((m) => {
    const site = bySite.get(m.id);
    if (site) {
      site.name = m.name;
      site.url = m.url;
      site.deleted = false;
    }
  });
  const history = buildCostHistory(rows.map((r) => ({
    input: r.input,
    jobType: r.jobType,
    costUsd: r.externalCost,
    createdAt: r.createdAt,
  })), now);
  const t = sumCostSites(sites);
  return {
    days,
    rates: WM_COST_RATES,
    sites,
    totalUsd: t.totalUsd,
    uptimeUsd: t.uptimeUsd,
    scanUsd: t.scanUsd,
    uptimeRuns: t.uptimeRuns,
    scanCount: t.scanCount,
    history: history.total,
    historyBySite: history.bySite,
  };
}
