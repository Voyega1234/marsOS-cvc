/** Website Monitor layer 2: when the next scan is due. Pure. Asia/Bangkok is a fixed UTC+7 (no daylight saving). */

const BANGKOK_OFFSET_MS = 7 * 3600_000;
const DAY_MS = 86400_000;

export type LinkFrequency = "weekly" | "daily";

export interface ScheduleInput {
  frequency: string;
  /** 0 = Sunday ... 6 = Saturday, Asia/Bangkok */
  weekday: number;
  /** 0-23, Asia/Bangkok */
  hour: number;
}

/** The first moment strictly after `after` that is `hour:00` Bangkok time on the configured weekday (weekly) or on any day (daily), as UTC. */
export function nextRunAt(config: ScheduleInput, after: Date): Date {
  // Shift into Bangkok wall-clock time: the UTC fields of `local` are the Bangkok fields.
  const local = after.getTime() + BANGKOK_OFFSET_MS;
  const midnight = Math.floor(local / DAY_MS) * DAY_MS;
  const hour = Math.min(23, Math.max(0, Math.floor(config.hour)));
  let candidate = midnight + hour * 3600_000;
  if (config.frequency === "daily") {
    if (candidate <= local) candidate += DAY_MS;
  } else {
    const weekday = ((Math.floor(config.weekday) % 7) + 7) % 7;
    const today = new Date(midnight).getUTCDay();
    candidate += ((weekday - today + 7) % 7) * DAY_MS;
    if (candidate <= local) candidate += 7 * DAY_MS;
  }
  return new Date(candidate - BANGKOK_OFFSET_MS);
}
