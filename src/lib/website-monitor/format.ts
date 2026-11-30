/**
 * Website Monitor: text helpers shared by the pages and the Slack messages.
 * Pure functions with no imports (safe in client components).
 */

/** 59 -> "59s", 3720 -> "1h 2m", 2160000 -> "25d". At most two units. */
export function formatDuration(totalSec: number): string {
  const sec = Math.max(0, Math.floor(totalSec));
  if (sec < 60) return `${sec}s`;
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d > 0) return h > 0 ? `${d}d ${h}h` : `${d}d`;
  if (h > 0) return m > 0 ? `${h}h ${m}m` : `${h}h`;
  const s = sec % 60;
  return s > 0 && m < 10 ? `${m}m ${s}s` : `${m}m`;
}

/** 60 -> "1 min", 3600 -> "1 hr". */
export function intervalLabel(intervalSec: number): string {
  if (intervalSec < 3600) return `${Math.round(intervalSec / 60)} min`;
  const h = intervalSec / 3600;
  return `${Number.isInteger(h) ? h : h.toFixed(1)} hr`;
}

/** 99.954 -> "99.95%", 100 -> "100%", null -> "–". */
export function formatUptime(pct: number | null): string {
  if (pct === null || Number.isNaN(pct)) return "–";
  if (pct >= 100) return "100%";
  return `${(Math.floor(pct * 100) / 100).toFixed(2)}%`;
}

/** Whole days from now until the date; negative when it has passed. */
export function daysUntil(iso: string, now: number = Date.now()): number {
  return Math.floor((new Date(iso).getTime() - now) / 86400000);
}
