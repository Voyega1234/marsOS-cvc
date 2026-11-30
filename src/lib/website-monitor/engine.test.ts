/** Run: npx tsx --test src/lib/website-monitor/engine.test.ts */
import test from "node:test";
import assert from "node:assert/strict";
import { applyResult, type MonitorState } from "./engine";
import type { CheckResult } from "./check";

const T0 = new Date("2026-01-01T00:00:00.000Z");
const min = (n: number) => new Date(T0.getTime() + n * 60000);

function state(over: Partial<MonitorState> = {}): MonitorState {
  return {
    status: "UP", statusSince: T0, intervalSec: 60, consecutiveFailures: 0, firstFailureAt: null, lastError: null,
    slowThresholdMs: null, slowStreak: 0, sslExpiresAt: null, sslCheckedAt: null, sslIssuer: null,
    sslAlertStage: null, openIncidentId: null, ...over,
  };
}
const good = (over: Partial<CheckResult> = {}): CheckResult => ({
  ok: true, httpStatus: 200, responseMs: 100, cause: null, detail: null, note: null, ssl: null, ...over,
});
const bad = (): CheckResult => ({
  ok: false, httpStatus: 522, responseMs: 50, cause: "http_5xx", detail: "HTTP 522 (Cloudflare: Connection Timed Out)", note: null, ssl: null,
});
const opts = (n: number, confirmFailures = 2) => ({ confirmFailures, now: min(n), slot: min(n) });

test("first failure keeps UP, second confirms DOWN with incident start at the first failure", () => {
  const a = applyResult(state(), bad(), opts(1));
  assert.equal(a.patch?.status, undefined);
  assert.equal(a.patch?.consecutiveFailures, 1);
  assert.deepEqual(a.patch?.firstFailureAt, min(1));
  assert.deepEqual(a.patch?.nextCheckAt, min(2));
  assert.equal(a.events.length, 0);
  const s2 = state({ consecutiveFailures: 1, firstFailureAt: min(1) });
  const b = applyResult(s2, bad(), opts(2));
  assert.equal(b.patch?.status, "DOWN");
  assert.deepEqual(b.patch?.statusSince, min(1));
  assert.deepEqual(b.incident.open?.startedAt, min(1));
  assert.equal(b.incident.open?.cause, "http_5xx");
  assert.equal(b.events[0].type, "down");
  assert.equal(b.patch?.lastError, "HTTP 522 (Cloudflare: Connection Timed Out)");
});

test("confirmFailures = 1 goes DOWN at once", () => {
  const r = applyResult(state(), bad(), opts(1, 1));
  assert.equal(r.patch?.status, "DOWN");
  assert.deepEqual(r.incident.open?.startedAt, min(1));
});

test("failure while DOWN: no event, only the retry slot", () => {
  const down = state({ status: "DOWN", statusSince: min(1), intervalSec: 300, openIncidentId: "i1" });
  const r = applyResult(down, bad(), opts(5));
  assert.equal(r.events.length, 0);
  assert.deepEqual(r.patch, { nextCheckAt: min(6) });
  assert.equal(applyResult({ ...down, intervalSec: 60 }, bad(), opts(5)).patch, null);
});

test("DOWN to success emits up with the duration and resolves the incident", () => {
  const down = state({ status: "DOWN", statusSince: min(1), consecutiveFailures: 2, firstFailureAt: min(1), openIncidentId: "i1", intervalSec: 300 });
  const r = applyResult(down, good(), opts(11));
  assert.equal(r.patch?.status, "UP");
  assert.deepEqual(r.patch?.statusSince, min(11));
  assert.equal(r.patch?.consecutiveFailures, 0);
  assert.equal(r.patch?.firstFailureAt, null);
  assert.deepEqual(r.patch?.nextCheckAt, min(16));
  assert.deepEqual(r.events, [{ type: "up", durationSec: 600 }]);
  assert.deepEqual(r.incident.resolve, { id: "i1", resolvedAt: min(11), durationSec: 600 });
});

test("PENDING to UP is silent", () => {
  const r = applyResult(state({ status: "PENDING" }), good(), opts(1));
  assert.equal(r.patch?.status, "UP");
  assert.equal(r.events.length, 0);
});

test("plain success gives a null patch; recovery from a first failure resets counters silently", () => {
  assert.equal(applyResult(state(), good(), opts(1)).patch, null);
  const r = applyResult(state({ consecutiveFailures: 1, firstFailureAt: min(0) }), good(), opts(1));
  assert.equal(r.patch?.consecutiveFailures, 0);
  assert.equal(r.events.length, 0);
});

test("slow streak fires once when it reaches confirmFailures, resets on a fast check", () => {
  const s = state({ slowThresholdMs: 500 });
  const slow = good({ responseMs: 900 });
  const a = applyResult(s, slow, opts(1));
  assert.equal(a.patch?.slowStreak, 1);
  assert.equal(a.events.length, 0);
  const b = applyResult({ ...s, slowStreak: 1 }, slow, opts(2));
  assert.equal(b.events[0].type, "slow");
  const c = applyResult({ ...s, slowStreak: 2 }, slow, opts(3));
  assert.equal(c.events.length, 0);
  assert.equal(c.patch, null);
  const d = applyResult({ ...s, slowStreak: 2 }, good({ responseMs: 100 }), opts(4));
  assert.equal(d.patch?.slowStreak, 0);
});

test("SSL stages 30/14/7 fire once each and reset after renewal", () => {
  const day = 86400000;
  let st = state();
  const fire = (n: number, daysLeft: number) => {
    const now = new Date(T0.getTime() + n * day);
    const r = applyResult(st, good({ ssl: { expiresAt: new Date(now.getTime() + daysLeft * day + 3600000), issuer: "LE" } }), { confirmFailures: 2, now, slot: now });
    st = { ...st, ...(r.patch || {}) } as MonitorState;
    return r;
  };
  assert.equal(fire(0, 60).events.length, 0);
  assert.equal(fire(2, 30).events.length, 1);
  assert.equal(st.sslAlertStage, 30);
  assert.equal(fire(2.5, 29).events.length, 0); // checked less than 24 h ago
  assert.equal(fire(3, 29).events.length, 0); // same stage
  assert.equal(fire(20, 14).events.length, 1);
  assert.equal(fire(30, 7).events.length, 1);
  assert.equal(st.sslAlertStage, 7);
  assert.equal(fire(40, 5).events.length, 0);
  fire(50, 90); // renewed
  assert.equal(st.sslAlertStage, null);
  assert.equal(fire(80, 30).events.length, 1);
});

const NOTE = "Monitor blocked: HTTP 403 (Forbidden), server cloudflare";
const refused = (over: Partial<CheckResult> = {}): CheckResult => good({ httpStatus: 403, note: NOTE, ...over });

test("a refused check keeps the monitor UP and raises blocked once, when the refusals begin", () => {
  const a = applyResult(state(), refused(), opts(1));
  assert.equal(a.patch?.status, undefined);
  assert.equal(a.patch?.lastError, NOTE);
  assert.deepEqual(a.events, [{ type: "blocked", detail: NOTE, httpStatus: 403, since: min(1) }]);
  assert.equal(a.incident.open, undefined);
  // Still refused on the next check: nothing to save, nothing to send.
  const b = applyResult(state({ lastError: NOTE }), refused(), opts(2));
  assert.equal(b.patch, null);
  assert.equal(b.events.length, 0);
  // The wording of the note changes while still refused: saved, not announced again.
  const c = applyResult(state({ lastError: NOTE }), refused({ httpStatus: 429, note: "Monitor blocked: HTTP 429 (Too Many Requests)" }), opts(3));
  assert.equal(c.patch?.lastError, "Monitor blocked: HTTP 429 (Too Many Requests)");
  assert.equal(c.events.length, 0);
});

test("DOWN to a refused check: up first, then blocked, incident resolved", () => {
  const s = state({ status: "DOWN", statusSince: min(1), consecutiveFailures: 2, firstFailureAt: min(1), lastError: "HTTP 403 (Forbidden)", openIncidentId: "inc1" });
  const out = applyResult(s, refused(), opts(44));
  assert.equal(out.patch?.status, "UP");
  assert.equal(out.patch?.lastError, NOTE);
  assert.equal(out.incident.resolve?.id, "inc1");
  assert.deepEqual(out.events.map((e) => e.type), ["up", "blocked"]);
});

test("a clean check clears the note silently; PENDING to refused raises blocked", () => {
  const cleared = applyResult(state({ lastError: NOTE }), good(), opts(5));
  assert.equal(cleared.patch?.lastError, null);
  assert.equal(cleared.events.length, 0);
  const first = applyResult(state({ status: "PENDING" }), refused(), opts(1));
  assert.equal(first.patch?.status, "UP");
  assert.deepEqual(first.events.map((e) => e.type), ["blocked"]);
});

test("a refused check after one unconfirmed failure is a new refusal, not an old one", () => {
  // lastError holds the failure text here, not a note, so the monitor does not count as already blocked.
  const s = state({ consecutiveFailures: 1, firstFailureAt: min(1), lastError: "HTTP 500 (Internal Server Error)" });
  const out = applyResult(s, refused(), opts(2));
  assert.equal(out.patch?.consecutiveFailures, 0);
  assert.equal(out.patch?.lastError, NOTE);
  assert.deepEqual(out.events.map((e) => e.type), ["blocked"]);
});
