/** Run: npx tsx --test src/lib/website-monitor/stats.test.ts */
import test from "node:test";
import assert from "node:assert/strict";
import { downtimeInWindow, hourlyBars, mtbfSec, uptimePct, windowStats } from "./stats";

const H = 3600000;
const NOW = Date.UTC(2026, 0, 10, 12, 30, 0);
const d = (ms: number) => new Date(ms);

test("downtime is clipped to the window and open incidents run to now", () => {
  const inc = [{ startedAt: d(NOW - 5 * H), resolvedAt: d(NOW - 3 * H) }];
  assert.equal(downtimeInWindow(inc, NOW - 4 * H, NOW, NOW), 3600);
  assert.equal(downtimeInWindow(inc, NOW - 10 * H, NOW, NOW), 7200);
  const open = [{ startedAt: d(NOW - H), resolvedAt: null }];
  assert.equal(downtimeInWindow(open, NOW - 24 * H, NOW, NOW), 3600);
  assert.equal(downtimeInWindow(open, NOW - 24 * H, NOW - 2 * H, NOW), 0);
});

test("overlapping incidents are not double counted", () => {
  const inc = [
    { startedAt: d(NOW - 4 * H), resolvedAt: d(NOW - 2 * H) },
    { startedAt: d(NOW - 3 * H), resolvedAt: d(NOW - H) },
  ];
  assert.equal(downtimeInWindow(inc, NOW - 24 * H, NOW, NOW), 3 * 3600);
});

test("uptime clips the window start to creation", () => {
  assert.equal(uptimePct(0, NOW - 24 * H, NOW, NOW - 24 * H), 100);
  assert.equal(uptimePct(3600, NOW - 24 * H, NOW, NOW - 2 * H), 50);
  assert.equal(uptimePct(0, NOW - H, NOW, NOW), null);
  assert.equal(uptimePct(0, NOW - H, NOW, NOW + H), null);
});

test("hourly bars: nodata, up, partial, down", () => {
  const created = NOW - 3 * H;
  const inc = [
    { startedAt: d(Date.UTC(2026, 0, 10, 10, 0)), resolvedAt: d(Date.UTC(2026, 0, 10, 11, 0)) },
    { startedAt: d(Date.UTC(2026, 0, 10, 11, 10)), resolvedAt: d(Date.UTC(2026, 0, 10, 11, 20)) },
  ];
  const bars = hourlyBars(inc, created, NOW);
  assert.equal(bars.length, 24);
  assert.equal(bars[0].state, "nodata");
  assert.equal(bars[23].state, "up"); // 12:00 hour
  assert.equal(bars[22].state, "partial"); // 11:00 hour
  assert.equal(bars[22].downSec, 600);
  assert.equal(bars[21].state, "down"); // 10:00 hour
  assert.equal(bars[20].state, "up"); // 09:00 hour, created at 09:30 so it still has data
});

test("mtbf", () => {
  assert.equal(mtbfSec(1000, 0, 0), null);
  assert.equal(mtbfSec(1000, 200, 4), 200);
});

test("windowStats", () => {
  const inc = [{ startedAt: d(NOW - 2 * 86400000), resolvedAt: d(NOW - 2 * 86400000 + 86400) }];
  const w = windowStats(inc, 7, NOW - 30 * 86400000, NOW);
  assert.equal(w.days, 7);
  assert.equal(w.incidents, 1);
  assert.equal(w.downSec, 86);
  assert.ok(w.uptime !== null && w.uptime < 100 && w.uptime > 99.9);
});
