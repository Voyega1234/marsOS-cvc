/**
 * Website Monitor: running cost of the module. It uses no AI and no paid API; the only cost is the Vercel function
 * time of its two cron routes, so the figure is an ESTIMATE from measured wall time, CPU time and invocations.
 * Pure helpers only (no database), so both the recorder and the tests can use them.
 */

export const WM_COST_RATES = {
  /** USD per CPU hour. */
  cpuUsdPerHour: 0.128,
  /** USD per GB-hour of provisioned memory. */
  memoryUsdPerGbHour: 0.0106,
  memoryGb: 2,
  /** USD per invocation ($0.60 per million). */
  usdPerInvocation: 0.6 / 1_000_000,
};

export interface WmUsage {
  wallMs: number;
  cpuMs: number;
  invocations: number;
}

const safe = (v: number): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);

/** Estimated Vercel function cost in USD. Never negative, NaN-safe. */
export function estimateFunctionCostUsd(u: WmUsage): number {
  const cpuSec = safe(u?.cpuMs) / 1000;
  const wallSec = safe(u?.wallMs) / 1000;
  const r = WM_COST_RATES;
  return (cpuSec / 3600) * r.cpuUsdPerHour + (wallSec / 3600) * r.memoryGb * r.memoryUsdPerGbHour + safe(u?.invocations) * r.usdPerInvocation;
}

/** Measures wall time and CPU time (user + system) from now until stop(). */
export function startCostMeter(): { stop(): { wallMs: number; cpuMs: number } } {
  const t0 = Date.now();
  const c0 = process.cpuUsage();
  return {
    stop() {
      const c = process.cpuUsage(c0);
      return { wallMs: Math.max(0, Date.now() - t0), cpuMs: Math.max(0, (c.user + c.system) / 1000) };
    },
  };
}

export const WM_JOB_UPTIME = "WEBSITE_MONITOR_UPTIME";
export const WM_JOB_SCAN = "WEBSITE_MONITOR_SCAN";
/** AIJob.input of a Website Monitor cost row: "website-monitor:<monitorId>". */
export const WM_JOB_INPUT_PREFIX = "website-monitor:";

export function wmJobInput(monitorId: string): string {
  return WM_JOB_INPUT_PREFIX + monitorId;
}

export function wmMonitorIdFromJobInput(input: string | null | undefined): string | null {
  if (!input || !input.startsWith(WM_JOB_INPUT_PREFIX)) return null;
  const id = input.slice(WM_JOB_INPUT_PREFIX.length);
  return id ? id : null;
}

/** "YYYYMMDD" of the given moment in Asia/Bangkok (UTC+7, no daylight saving). */
export function bangkokDayKey(now: Date): string {
  return new Date(now.getTime() + 7 * 3600_000).toISOString().slice(0, 10).replace(/-/g, "");
}

export function scanCostJobId(scanId: string): string {
  return `wmscan_${scanId}`;
}

export function uptimeCostJobId(monitorId: string, now: Date): string {
  return `wmup_${monitorId}_${bangkokDayKey(now)}`;
}

/** Equal share of one measurement. parts <= 0 gives zeros. */
export function splitUsage(u: WmUsage, parts: number): WmUsage {
  if (!(parts > 0) || !Number.isFinite(parts)) return { wallMs: 0, cpuMs: 0, invocations: 0 };
  return { wallMs: safe(u.wallMs) / parts, cpuMs: safe(u.cpuMs) / parts, invocations: safe(u.invocations) / parts };
}

/* ───────────── read side: pure aggregation (no database) ───────────── */

export interface WmCostSite {
  monitorId: string;
  name: string;
  url: string;
  deleted: boolean;
  uptimeUsd: number;
  uptimeRuns: number;
  scanUsd: number;
  scanCount: number;
  scanCalls: number;
  totalUsd: number;
}

/** One month of the history, Asia/Bangkok. */
export interface WmCostMonth {
  month: string;
  uptimeUsd: number;
  scanUsd: number;
  totalUsd: number;
}

/** One groupBy row of AIJob: (input, jobType) with its sums. */
export interface WmCostGroup {
  input: string | null;
  jobType: string;
  count: number;
  costUsd: number | null | undefined;
  calls: number | null | undefined;
}

/** One AIJob row used for the monthly history. */
export interface WmCostRow {
  input: string | null;
  jobType: string;
  costUsd: number | null | undefined;
  createdAt: Date;
}

const num = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** Groups (input, jobType) rows into one entry per monitor, sorted by total cost, highest first. Names are filled in later. */
export function groupCostSites(groups: WmCostGroup[]): WmCostSite[] {
  const bySite = new Map<string, WmCostSite>();
  groups.forEach((g) => {
    const monitorId = wmMonitorIdFromJobInput(g.input);
    if (!monitorId) return;
    const site = bySite.get(monitorId) ?? {
      monitorId, name: "เว็บที่ถูกลบ", url: "", deleted: true,
      uptimeUsd: 0, uptimeRuns: 0, scanUsd: 0, scanCount: 0, scanCalls: 0, totalUsd: 0,
    };
    const usd = num(g.costUsd);
    const calls = num(g.calls);
    if (g.jobType === WM_JOB_UPTIME) {
      site.uptimeUsd += usd;
      site.uptimeRuns += calls;
    } else if (g.jobType === WM_JOB_SCAN) {
      site.scanUsd += usd;
      site.scanCount += g.count;
      site.scanCalls += calls;
    } else {
      return;
    }
    site.totalUsd = site.uptimeUsd + site.scanUsd;
    bySite.set(monitorId, site);
  });
  return sortCostSites(Array.from(bySite.values()));
}

export function sortCostSites(sites: WmCostSite[]): WmCostSite[] {
  return sites.slice().sort((a, b) => b.totalUsd - a.totalUsd);
}

/** Totals of each part across the given sites. */
export function sumCostSites(sites: WmCostSite[]): { uptimeUsd: number; scanUsd: number; uptimeRuns: number; scanCount: number; totalUsd: number } {
  const t = { uptimeUsd: 0, scanUsd: 0, uptimeRuns: 0, scanCount: 0, totalUsd: 0 };
  sites.forEach((s) => {
    t.uptimeUsd += s.uptimeUsd;
    t.scanUsd += s.scanUsd;
    t.uptimeRuns += s.uptimeRuns;
    t.scanCount += s.scanCount;
  });
  t.totalUsd = t.uptimeUsd + t.scanUsd;
  return t;
}

/** "YYYY-MM" of the given moment in Asia/Bangkok. */
export function bangkokMonthKey(d: Date): string {
  return new Date(d.getTime() + 7 * 3600_000).toISOString().slice(0, 7);
}

/** The last `count` Bangkok calendar months ending with the month of `now`, oldest first. */
export function lastBangkokMonths(now: Date, count = 6): string[] {
  const shifted = new Date(now.getTime() + 7 * 3600_000);
  const y = shifted.getUTCFullYear();
  const m = shifted.getUTCMonth();
  const out: string[] = [];
  for (let i = count - 1; i >= 0; i--) {
    out.push(new Date(Date.UTC(y, m - i, 1)).toISOString().slice(0, 7));
  }
  return out;
}

/** The moment the oldest of the last `count` Bangkok months starts (a real UTC instant). */
export function historyStart(now: Date, count = 6): Date {
  const shifted = new Date(now.getTime() + 7 * 3600_000);
  return new Date(Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth() - (count - 1), 1) - 7 * 3600_000);
}

/**
 * Buckets cost rows into the last `count` Bangkok months. `total` covers every monitor; `bySite` has the same
 * months per monitor. Months without data are zeros; rows outside the window or of another job type are ignored.
 */
export function buildCostHistory(
  rows: WmCostRow[],
  now: Date,
  count = 6,
): { total: WmCostMonth[]; bySite: Record<string, WmCostMonth[]> } {
  const months = lastBangkokMonths(now, count);
  const blank = (): WmCostMonth[] => months.map((month) => ({ month, uptimeUsd: 0, scanUsd: 0, totalUsd: 0 }));
  const total = blank();
  const bySite: Record<string, WmCostMonth[]> = {};
  const index = new Map(months.map((m, i) => [m, i]));
  rows.forEach((r) => {
    const monitorId = wmMonitorIdFromJobInput(r.input);
    if (!monitorId) return;
    if (r.jobType !== WM_JOB_UPTIME && r.jobType !== WM_JOB_SCAN) return;
    const i = index.get(bangkokMonthKey(r.createdAt));
    if (i === undefined) return;
    const usd = num(r.costUsd);
    const site = bySite[monitorId] ?? (bySite[monitorId] = blank());
    [total[i], site[i]].forEach((cell) => {
      if (r.jobType === WM_JOB_UPTIME) cell.uptimeUsd += usd;
      else cell.scanUsd += usd;
      cell.totalUsd = cell.uptimeUsd + cell.scanUsd;
    });
  });
  return { total, bySite };
}
