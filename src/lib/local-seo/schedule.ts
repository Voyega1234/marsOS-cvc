/**
 * Local SEO — weekly schedule maths, Bangkok time (UTC+7, no daylight saving). Pure.
 */
import { WEEKLY_HOUR_BKK } from "./config";

const BKK_OFFSET_MS = 7 * 3600_000;

/** The first moment strictly after `after` that is `day` (0 = Sunday … 6 = Saturday) at the weekly hour, Bangkok time. */
export function nextWeeklyRun(after: Date, day: number, hour: number = WEEKLY_HOUR_BKK): Date {
  const d = ((Math.floor(day) % 7) + 7) % 7;
  const local = new Date(after.getTime() + BKK_OFFSET_MS);
  const candidate = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), hour, 0, 0, 0));
  let add = (d - candidate.getUTCDay() + 7) % 7;
  if (add === 0 && candidate.getTime() <= local.getTime()) add = 7;
  candidate.setUTCDate(candidate.getUTCDate() + add);
  return new Date(candidate.getTime() - BKK_OFFSET_MS);
}

/** Key of the weekly slot a due time belongs to, e.g. "wk:2026-12-14". One scan per location per key. */
export function periodKeyOf(dueAt: Date): string {
  return `wk:${bkkDayKey(dueAt)}`;
}

/** "2026-12-09" for the Bangkok calendar day of `d`. */
export function bkkDayKey(d: Date): string {
  return new Date(d.getTime() + BKK_OFFSET_MS).toISOString().slice(0, 10);
}

/** "2026-12" for the Bangkok calendar month of `d`. */
export function bkkMonthKey(d: Date): string {
  return bkkDayKey(d).slice(0, 7);
}

/** Start of the Bangkok calendar month that contains `d`, shifted by `offsetMonths`, as a UTC instant. */
export function bkkMonthStart(d: Date, offsetMonths = 0): Date {
  const local = new Date(d.getTime() + BKK_OFFSET_MS);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + offsetMonths, 1) - BKK_OFFSET_MS);
}

/** Start of the Bangkok calendar day that contains `d`, shifted by `offsetDays`, as a UTC instant. */
export function bkkDayStart(d: Date, offsetDays = 0): Date {
  const local = new Date(d.getTime() + BKK_OFFSET_MS);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + offsetDays) - BKK_OFFSET_MS);
}
