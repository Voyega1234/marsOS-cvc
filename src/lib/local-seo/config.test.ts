/** Run: npx tsx --test src/lib/local-seo/config.test.ts */
import test from "node:test";
import assert from "node:assert/strict";
import { GRID_SIZES, LS_COST, QUEUE_GET_BILLED, estimateScanUsd, gridPointCount, pointCostUsd, rankBand } from "./config";

const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} vs ${b}`);

test("pointCostUsd per mode", () => {
  assert.equal(pointCostUsd("live"), LS_COST.mapsLive);
  close(pointCostUsd("queue"), LS_COST.mapsQueuePost + (QUEUE_GET_BILLED ? LS_COST.mapsQueueGet : 0));
});

test("estimateScanUsd = grid points x keywords x per-point price", () => {
  for (const mode of ["queue", "live"] as const) {
    for (const size of GRID_SIZES) {
      for (const kw of [1, 3, 5]) {
        const e = estimateScanUsd(size, kw, mode);
        assert.equal(e.points, gridPointCount(size) * kw);
        close(e.costUsd, e.points * pointCostUsd(mode));
      }
    }
  }
  assert.equal(estimateScanUsd(9, 2, "live").points, 98);
  close(estimateScanUsd(9, 2, "live").costUsd, 98 * 0.002);
});

test("estimateScanUsd with zero or negative keywords costs nothing", () => {
  assert.deepEqual(estimateScanUsd(9, 0, "live"), { points: 0, costUsd: 0 });
  assert.deepEqual(estimateScanUsd(9, -3, "queue"), { points: 0, costUsd: 0 });
});

test("rankBand boundaries", () => {
  assert.equal(rankBand(1), "top3");
  assert.equal(rankBand(3), "top3");
  assert.equal(rankBand(4), "top10");
  assert.equal(rankBand(10), "top10");
  assert.equal(rankBand(11), "top20");
  assert.equal(rankBand(20), "top20");
  assert.equal(rankBand(21), "out");
  assert.equal(rankBand(null), "out");
  assert.equal(rankBand(undefined), "out");
});
