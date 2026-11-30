/** Website Monitor: pure uptime maths over incident intervals. */
import type { HourBar, UptimeWindow } from "./types";

export interface IncidentSpan {
  startedAt: Date;
  /** null = still open (runs until now). */
  resolvedAt: Date | null;
}

/** Seconds of downtime inside [fromMs, toMs]; open incidents run to nowMs. Overlapping incidents are merged. */
export function downtimeInWindow(incidents: IncidentSpan[], fromMs: number, toMs: number, nowMs: number): number {
  const spans: [number, number][] = [];
  for (const i of incidents) {
    const s = Math.max(i.startedAt.getTime(), fromMs);
    const e = Math.min(i.resolvedAt ? i.resolvedAt.getTime() : nowMs, toMs);
    if (e > s) spans.push([s, e]);
  }
  spans.sort((a, b) => a[0] - b[0]);
  let total = 0;
  let curS = -1;
  let curE = -1;
  for (const [s, e] of spans) {
    if (s > curE) {
      if (curE > curS) total += curE - curS;
      curS = s;
      curE = e;
    } else if (e > curE) {
      curE = e;
    }
  }
  if (curE > curS) total += curE - curS;
  return Math.round(total / 1000);
}

/** Uptime percentage 0-100; the window start is clipped to the creation time. null when the window is empty. */
export function uptimePct(downSec: number, fromMs: number, toMs: number, createdAtMs: number): number | null {
  const start = Math.max(fromMs, createdAtMs);
  const totalSec = (toMs - start) / 1000;
  if (!(totalSec > 0)) return null;
  const pct = ((totalSec - Math.min(downSec, totalSec)) / totalSec) * 100;
  return Math.max(0, Math.min(100, pct));
}

const HOUR = 3600 * 1000;

/** 24 hourly bars, oldest first, ending with the hour that contains nowMs. */
export function hourlyBars(incidents: IncidentSpan[], createdAtMs: number, nowMs: number): HourBar[] {
  const currentHour = Math.floor(nowMs / HOUR) * HOUR;
  const bars: HourBar[] = [];
  for (let k = 23; k >= 0; k--) {
    const start = currentHour - k * HOUR;
    const end = start + HOUR;
    const downSec = downtimeInWindow(incidents, start, end, nowMs);
    let state: HourBar["state"];
    if (end <= createdAtMs) state = "nodata";
    else if (downSec >= 3540) state = "down";
    else if (downSec > 0) state = "partial";
    else state = "up";
    bars.push({ start: new Date(start).toISOString(), downSec, state });
  }
  return bars;
}

/** Mean time between failures: monitored seconds that were up, divided by the number of incidents. */
export function mtbfSec(monitoredSec: number, downSec: number, incidentCount: number): number | null {
  if (incidentCount <= 0) return null;
  return Math.max(0, Math.round((monitoredSec - downSec) / incidentCount));
}

/** Uptime, incident count and downtime for the last `days` days. */
export function windowStats(incidents: IncidentSpan[], days: number, createdAtMs: number, nowMs: number): UptimeWindow {
  const fromMs = nowMs - days * 86400000;
  const downSec = downtimeInWindow(incidents, fromMs, nowMs, nowMs);
  const count = incidents.filter((i) => {
    const e = i.resolvedAt ? i.resolvedAt.getTime() : nowMs;
    return e > fromMs && i.startedAt.getTime() < nowMs;
  }).length;
  return { days, uptime: uptimePct(downSec, fromMs, nowMs, createdAtMs), incidents: count, downSec };
}
