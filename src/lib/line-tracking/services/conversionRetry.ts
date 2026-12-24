import { MAX_RETRY } from "@/lib/line-tracking/enums";

/**
 * When a failed send is tried again by the scheduled job. The first retry waits long enough
 * for a short outage to end, the second long enough for a rate limit or a longer one.
 * After MAX_RETRY attempts only a staff member can send the event again.
 */
const RETRY_WAIT_MS = [15 * 60 * 1000, 2 * 60 * 60 * 1000];

/**
 * A failed event older than this is left for staff. Without a limit, the first run after a
 * long outage or a deploy would send weeks of old conversions at once.
 */
const RETRY_MAX_AGE_MS = 48 * 60 * 60 * 1000;

/** Conditions for the events a scheduled run may send: waiting ones, and failed ones due again. */
export function dueEventFilter(now: Date = new Date()) {
  const youngest = new Date(now.getTime() - RETRY_MAX_AGE_MS);
  const retries = [];
  for (let attempts = 1; attempts < MAX_RETRY; attempts++) {
    const wait = RETRY_WAIT_MS[Math.min(attempts, RETRY_WAIT_MS.length) - 1];
    retries.push({
      status: "FAILED",
      retryCount: attempts,
      createdAt: { gte: youngest },
      updatedAt: { lte: new Date(now.getTime() - wait) },
    });
  }
  return [{ status: "PENDING", retryCount: { lt: MAX_RETRY } }, ...retries];
}

/**
 * Pick up to `limit` events, one project after the other, keeping each project's own order.
 * A project with a long backlog then cannot use up every place in the run.
 */
export function pickFairly<T extends { projectId: string }>(rows: T[], limit: number): T[] {
  const byProject = new Map<string, T[]>();
  for (const row of rows) {
    const list = byProject.get(row.projectId);
    if (list) list.push(row);
    else byProject.set(row.projectId, [row]);
  }
  const lists = Array.from(byProject.values());
  const picked: T[] = [];
  for (let i = 0; picked.length < limit && lists.some((list) => i < list.length); i++) {
    for (const list of lists) {
      if (i < list.length && picked.length < limit) picked.push(list[i]);
    }
  }
  return picked;
}
