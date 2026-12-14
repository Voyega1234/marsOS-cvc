/** Run: npx tsx --test src/lib/website-monitor/cost.test.ts */
import test from "node:test";
import assert from "node:assert/strict";
import {
  WM_COST_RATES, WM_JOB_SCAN, WM_JOB_UPTIME, bangkokMonthKey, buildCostHistory, groupCostSites, historyStart,
  lastBangkokMonths, sumCostSites, bangkokDayKey, estimateFunctionCostUsd, scanCostJobId, splitUsage, startCostMeter,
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

test("groupCostSites groups per monitor, splits the two parts and sorts by total", () => {
  const sites = groupCostSites([
    { input: "website-monitor:a", jobType: WM_JOB_UPTIME, count: 3, costUsd: 0.01, calls: 30 },
    { input: "website-monitor:b", jobType: WM_JOB_SCAN, count: 2, costUsd: 0.5, calls: 7 },
    { input: "website-monitor:a", jobType: WM_JOB_SCAN, count: 1, costUsd: 0.1, calls: 4 },
    { input: "other:zzz", jobType: WM_JOB_SCAN, count: 9, costUsd: 9, calls: 9 },
    { input: null, jobType: WM_JOB_UPTIME, count: 1, costUsd: 1, calls: 1 },
    { input: "website-monitor:c", jobType: "SOMETHING_ELSE", count: 1, costUsd: 5, calls: 1 },
    { input: "website-monitor:d", jobType: WM_JOB_UPTIME, count: 1, costUsd: null, calls: undefined },
  ]);
  // "d" has a zero-cost row: it stays listed, last.
  assert.deepEqual(sites.map((s) => s.monitorId), ["b", "a", "d"]);
  const a = sites.find((s) => s.monitorId === "a")!;
  near(a.uptimeUsd, 0.01);
  assert.equal(a.uptimeRuns, 30);
  near(a.scanUsd, 0.1);
  assert.equal(a.scanCount, 1);
  assert.equal(a.scanCalls, 4);
  near(a.totalUsd, 0.11);
  const t = sumCostSites(sites);
  near(t.uptimeUsd, 0.01);
  near(t.scanUsd, 0.6);
  near(t.totalUsd, 0.61);
  assert.equal(t.uptimeRuns, 30);
  assert.equal(t.scanCount, 3);
});

test("sumCostSites of nothing is zeros", () => {
  assert.deepEqual(sumCostSites([]), { uptimeUsd: 0, scanUsd: 0, uptimeRuns: 0, scanCount: 0, totalUsd: 0 });
});

test("Bangkok months are listed oldest first across a year boundary", () => {
  assert.deepEqual(lastBangkokMonths(new Date("2026-12-14T03:00:00Z")), [
    "2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12",
  ]);
  assert.deepEqual(lastBangkokMonths(new Date("2026-02-10T00:00:00Z"), 4), ["2025-11", "2025-12", "2026-01", "2026-02"]);
  // 2026-11-30 18:00 UTC is already 2026-12-01 in Bangkok.
  assert.equal(bangkokMonthKey(new Date("2026-11-30T18:00:00Z")), "2026-12");
  assert.equal(bangkokMonthKey(new Date("2026-11-30T16:59:59Z")), "2026-11");
  assert.equal(historyStart(new Date("2026-12-14T03:00:00Z")).toISOString(), "2026-06-30T17:00:00.000Z");
});

test("buildCostHistory fills six months, zeros for empty ones, total and per site", () => {
  const now = new Date("2026-12-14T03:00:00Z");
  const rows = [
    { input: "website-monitor:a", jobType: WM_JOB_UPTIME, costUsd: 0.02, createdAt: new Date("2026-12-01T00:00:00Z") },
    { input: "website-monitor:a", jobType: WM_JOB_SCAN, costUsd: 0.3, createdAt: new Date("2026-12-02T00:00:00Z") },
    { input: "website-monitor:b", jobType: WM_JOB_SCAN, costUsd: 0.4, createdAt: new Date("2026-10-15T00:00:00Z") },
    // Bangkok already sees this as December.
    { input: "website-monitor:b", jobType: WM_JOB_UPTIME, costUsd: 0.05, createdAt: new Date("2026-11-30T18:00:00Z") },
    // Outside the window, another job type and a foreign input are ignored.
    { input: "website-monitor:a", jobType: WM_JOB_SCAN, costUsd: 9, createdAt: new Date("2026-06-30T16:00:00Z") },
    { input: "website-monitor:a", jobType: "OTHER", costUsd: 9, createdAt: new Date("2026-12-03T00:00:00Z") },
    { input: "x:a", jobType: WM_JOB_SCAN, costUsd: 9, createdAt: new Date("2026-12-03T00:00:00Z") },
    { input: "website-monitor:a", jobType: WM_JOB_UPTIME, costUsd: null, createdAt: new Date("2026-12-04T00:00:00Z") },
  ];
  const h = buildCostHistory(rows, now);
  assert.deepEqual(h.total.map((m) => m.month), ["2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"]);
  assert.equal(h.total.length, 6);
  [0, 1, 2, 4].forEach((i) => assert.deepEqual(h.total[i], { month: h.total[i].month, uptimeUsd: 0, scanUsd: 0, totalUsd: 0 }));
  near(h.total[3].scanUsd, 0.4);
  near(h.total[3].totalUsd, 0.4);
  near(h.total[5].uptimeUsd, 0.07);
  near(h.total[5].scanUsd, 0.3);
  near(h.total[5].totalUsd, 0.37);
  assert.deepEqual(Object.keys(h.bySite).sort(), ["a", "b"]);
  near(h.bySite.a[5].totalUsd, 0.32);
  near(h.bySite.b[5].totalUsd, 0.05);
  near(h.bySite.b[3].totalUsd, 0.4);
  assert.equal(h.bySite.a.length, 6);
});

test("buildCostHistory with no rows gives six zero months", () => {
  const h = buildCostHistory([], new Date("2026-12-14T03:00:00Z"));
  assert.equal(h.total.length, 6);
  assert.ok(h.total.every((m) => m.totalUsd === 0));
  assert.deepEqual(h.bySite, {});
});
