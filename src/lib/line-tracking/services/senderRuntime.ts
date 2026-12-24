import type { SendContext } from "./senderTypes";

/**
 * Longest wait for one answer from an ad platform. The queue sends one event after another,
 * so a platform that never answers would otherwise hold every event behind it.
 */
export const SEND_TIMEOUT_MS = 15_000;

/** A fresh abort signal for one request. */
export function sendSignal(ms: number = SEND_TIMEOUT_MS): AbortSignal {
  return AbortSignal.timeout(ms);
}

/**
 * Oldest event time stated to a platform. GA4 refuses anything older than 72 hours, the
 * shortest limit among the platforms here, so one limit serves all of them.
 */
const MAX_EVENT_AGE_MS = 72 * 60 * 60 * 1000;

/**
 * When the conversion happened. An event that waited in the queue, or is being sent again
 * after a failure, keeps the time staff recorded it instead of the time of the attempt.
 * An event too old for the platforms is stated as happening now, as it always was before.
 */
export function conversionTime(ctx: Pick<SendContext, "occurredAt">, now: Date = new Date()): Date {
  const at = ctx.occurredAt;
  if (!at) return now;
  const age = now.getTime() - at.getTime();
  return age >= 0 && age < MAX_EVENT_AGE_MS ? at : now;
}

/** Unix seconds of `conversionTime`. */
export function conversionSeconds(ctx: Pick<SendContext, "occurredAt">, now: Date = new Date()): number {
  return Math.floor(conversionTime(ctx, now).getTime() / 1000);
}
