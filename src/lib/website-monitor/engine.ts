/**
 * Website Monitor: the state machine that turns one check result into a row patch, events and incident changes.
 * Pure: no I/O, no clock (the caller passes `now` and `slot`).
 */
import type { CheckResult } from "./check";
import type { CauseCode, MonitorStatus } from "./types";

export interface MonitorState {
  status: MonitorStatus;
  statusSince: Date;
  intervalSec: number;
  consecutiveFailures: number;
  firstFailureAt: Date | null;
  lastError: string | null;
  slowThresholdMs: number | null;
  slowStreak: number;
  sslExpiresAt: Date | null;
  sslCheckedAt: Date | null;
  sslIssuer: string | null;
  sslAlertStage: number | null;
  openIncidentId: string | null;
}

/** Fields the engine may change on the monitor row (lastCheckedAt is written by the runner). */
export type MonitorPatch = Partial<MonitorState> & { nextCheckAt?: Date };

export type WmEvent =
  | { type: "down"; cause: CauseCode; detail: string; httpStatus: number | null; since: Date }
  | { type: "up"; durationSec: number }
  /**
   * The site answers but refuses the monitor (401, 403, 429 or a bot challenge): the check passes, the monitor stays UP,
   * and this is raised once when the refusals begin. detail is the note of the check (see blockedNote in check.ts).
   */
  | { type: "blocked"; detail: string; httpStatus: number | null; since: Date }
  | { type: "slow"; responseMs: number; thresholdMs: number }
  | { type: "ssl"; daysLeft: number; expiresAt: Date }
  /** Raised by the daily domain step of the runner, not by applyResult. */
  | { type: "domain"; domain: string; daysLeft: number; expiresAt: Date };

export interface IncidentChange {
  open?: { startedAt: Date; cause: CauseCode; causeDetail: string; httpStatus: number | null };
  resolve?: { id: string | null; resolvedAt: Date; durationSec: number };
}

export interface ApplyOpts {
  confirmFailures: number;
  now: Date;
  /** The minute slot this check belongs to. */
  slot: Date;
}

export interface ApplyOutcome {
  patch: MonitorPatch | null;
  events: WmEvent[];
  incident: IncidentChange;
}

const SSL_RECHECK_MS = 24 * 3600 * 1000;
const RETRY_MS = 60 * 1000;

function sslStageFor(daysLeft: number): number | null {
  if (daysLeft <= 7) return 7;
  if (daysLeft <= 14) return 14;
  if (daysLeft <= 30) return 30;
  return null;
}

export function applyResult(state: MonitorState, result: CheckResult, opts: ApplyOpts): ApplyOutcome {
  const { now, slot } = opts;
  const confirm = Math.max(1, opts.confirmFailures);
  const patch: MonitorPatch = {};
  const events: WmEvent[] = [];
  const incident: IncidentChange = {};

  if (!result.ok) {
    const detail = result.detail || result.cause || "Check failed";
    const cause: CauseCode = result.cause || "unknown";
    const retryAt = new Date(slot.getTime() + RETRY_MS);
    if (state.status === "DOWN") {
      // Still down: only keep retrying every minute (a longer interval is shortened while a site is down).
      if (state.intervalSec !== 60) patch.nextCheckAt = retryAt;
    } else {
      const failures = state.consecutiveFailures + 1;
      const first = state.firstFailureAt ?? now;
      patch.consecutiveFailures = failures;
      patch.firstFailureAt = first;
      patch.nextCheckAt = retryAt;
      patch.lastError = detail;
      if (failures >= confirm) {
        patch.status = "DOWN";
        patch.statusSince = first;
        incident.open = { startedAt: first, cause, causeDetail: detail, httpStatus: result.httpStatus };
        events.push({ type: "down", cause, detail, httpStatus: result.httpStatus, since: first });
      }
    }
    return finish(patch, events, incident);
  }

  // ---- success ----
  const nextOk = new Date(slot.getTime() + state.intervalSec * 1000);
  // While UP with no failure being counted, lastError holds the note of a refused check and nothing else.
  const wasBlocked = state.status === "UP" && state.consecutiveFailures === 0 && state.lastError !== null;
  if (state.status === "DOWN") {
    const durationSec = Math.max(0, Math.round((now.getTime() - state.statusSince.getTime()) / 1000));
    patch.status = "UP";
    patch.statusSince = now;
    patch.consecutiveFailures = 0;
    patch.firstFailureAt = null;
    patch.lastError = result.note;
    patch.nextCheckAt = nextOk;
    patch.openIncidentId = null;
    incident.resolve = { id: state.openIncidentId, resolvedAt: now, durationSec };
    events.push({ type: "up", durationSec });
  } else if (state.status === "PENDING") {
    patch.status = "UP";
    patch.statusSince = now;
    if (state.consecutiveFailures !== 0) patch.consecutiveFailures = 0;
    if (state.firstFailureAt) patch.firstFailureAt = null;
    if (state.lastError !== result.note) patch.lastError = result.note;
  } else {
    if (state.consecutiveFailures > 0) patch.consecutiveFailures = 0;
    if (state.firstFailureAt) patch.firstFailureAt = null;
    if (state.lastError !== result.note) patch.lastError = result.note;
  }

  // The site started refusing the monitor. After a recovery this comes second, so Slack reads "UP" and then the warning.
  if (result.note !== null && !wasBlocked) {
    events.push({ type: "blocked", detail: result.note, httpStatus: result.httpStatus, since: now });
  }

  // Slow responses.
  if (state.slowThresholdMs && result.responseMs !== null) {
    if (result.responseMs > state.slowThresholdMs) {
      const streak = Math.min(confirm, state.slowStreak + 1);
      if (streak !== state.slowStreak) patch.slowStreak = streak;
      if (streak >= confirm && state.slowStreak < confirm) {
        events.push({ type: "slow", responseMs: result.responseMs, thresholdMs: state.slowThresholdMs });
      }
    } else if (state.slowStreak > 0) {
      patch.slowStreak = 0;
    }
  } else if (state.slowStreak > 0) {
    patch.slowStreak = 0;
  }

  // SSL certificate expiry.
  if (result.ssl && (!state.sslCheckedAt || now.getTime() - state.sslCheckedAt.getTime() > SSL_RECHECK_MS)) {
    patch.sslExpiresAt = result.ssl.expiresAt;
    patch.sslIssuer = result.ssl.issuer;
    patch.sslCheckedAt = now;
    const daysLeft = Math.floor((result.ssl.expiresAt.getTime() - now.getTime()) / 86400000);
    const stage = sslStageFor(daysLeft);
    if (stage !== null) {
      if (state.sslAlertStage === null || stage < state.sslAlertStage) {
        patch.sslAlertStage = stage;
        events.push({ type: "ssl", daysLeft, expiresAt: result.ssl.expiresAt });
      }
    } else if (state.sslAlertStage !== null) {
      patch.sslAlertStage = null;
    }
  }

  return finish(patch, events, incident);
}

function finish(patch: MonitorPatch, events: WmEvent[], incident: IncidentChange): ApplyOutcome {
  return { patch: Object.keys(patch).length ? patch : null, events, incident };
}
