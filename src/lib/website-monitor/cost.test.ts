/** Run: npx tsx --test src/lib/website-monitor/cost.test.ts */
import test from "node:test";
import assert from "node:assert/strict";
import {
  WM_COST_RATES, bangkokDayKey, estimateFunctionCostUsd, scanCostJobId, splitUsage, startCostMeter,
  uptimeCostJobId, wmJobInput, wmMonitorIdFromJobInput,
} from "./cost";

const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-12, `${a} vs ${b}`);

test("cost estimate follows the rates", () => {
  assert.equal(estimateFunctionCostUsd({ wallMs: 0, cpuMs: 0, invocations: 0 }), 0);
  near(estimateFunctionCostUsd({ wallMs: 0, cpuMs: 3600_000, invocations: 0 }), 0.128);
  near(estimateFunctionCostUsd({ wallMs: 3600_000, cpuMs: 0, invocations: 0 }), 2 * 0.0106);
  near(estimateFunctionCostUsd({ wallMs: 0, cpuMs: 0, invocations: 1_000_000 }), 0.6);
  near(
    estimateFunctionCostUsd({ wallMs: 10_000, cpuMs: 2000, invocations: 1 }),
    (2 / 3600) * 0.128 + (10 / 3600) * 2 * 0.0106 + 0.6 / 1_000_000,
  );
  assert.equal(WM_COST_RATES.memoryGb, 2);
});

test("cost estimate is never negative and ignores NaN", () => {
  assert.equal(estimateFunctionCostUsd({ wallMs: -5, cpuMs: -1, invocations: -3 }), 0);
  assert.equal(estimateFunctionCostUsd({ wallMs: NaN, cpuMs: Infinity, invocations: NaN }), 0);
  near(estimateFunctionCostUsd({ wallMs: NaN, cpuMs: 3600_000, invocations: 0 }), 0.128);
});

test("job input round trip", () => {
  assert.equal(wmJobInput("abc"), "website-monitor:abc");
  assert.equal(wmMonitorIdFromJobInput("website-monitor:abc"), "abc");
  assert.equal(wmMonitorIdFromJobInput("website-monitor:"), null);
  assert.equal(wmMonitorIdFromJobInput("upload-article:abc"), null);
  assert.equal(wmMonitorIdFromJobInput(null), null);
  assert.equal(wmMonitorIdFromJobInput(undefined), null);
});

test("Bangkok day key rolls over at 17:00 UTC", () => {
  assert.equal(bangkokDayKey(new Date("2026-12-10T16:59:59Z")), "20261210");
  assert.equal(bangkokDayKey(new Date("2026-12-10T17:00:00Z")), "20261211");
  assert.equal(bangkokDayKey(new Date("2026-12-31T20:00:00Z")), "20270101");
});

test("cost row ids", () => {
  assert.equal(scanCostJobId("s1"), "wmscan_s1");
  assert.equal(uptimeCostJobId("m1", new Date("2026-12-10T17:00:00Z")), "wmup_m1_20261211");
});

test("splitUsage shares equally and handles no parts", () => {
  assert.deepEqual(splitUsage({ wallMs: 100, cpuMs: 40, invocations: 1 }, 4), { wallMs: 25, cpuMs: 10, invocations: 0.25 });
  assert.deepEqual(splitUsage({ wallMs: 100, cpuMs: 40, invocations: 1 }, 0), { wallMs: 0, cpuMs: 0, invocations: 0 });
  assert.deepEqual(splitUsage({ wallMs: 100, cpuMs: 40, invocations: 1 }, -2), { wallMs: 0, cpuMs: 0, invocations: 0 });
});

test("cost meter measures wall and CPU time", async () => {
  const meter = startCostMeter();
  const until = Date.now() + 30;
  while (Date.now() < until) { /* burn CPU */ }
  const r = meter.stop();
  assert.ok(r.wallMs >= 25, `wall ${r.wallMs}`);
  assert.ok(r.cpuMs > 0 && r.cpuMs < 5000, `cpu ${r.cpuMs}`);
});
