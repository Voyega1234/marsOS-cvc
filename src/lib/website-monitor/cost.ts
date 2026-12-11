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
