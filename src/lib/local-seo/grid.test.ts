/** Run: npx tsx --test src/lib/local-seo/grid.test.ts */
import test from "node:test";
import assert from "node:assert/strict";
import { buildGrid, distanceKm } from "./grid";
import { GRID_SIZES, gridPointCount } from "./config";

// An arbitrary centre (northern hemisphere, east of Greenwich).
const LAT = 13.75;
const LNG = 100.5;

test("point counts per grid size", () => {
  const expected: Record<number, number> = { 5: 13, 7: 29, 9: 49, 11: 81, 13: 113, 15: 149 };
  for (const size of GRID_SIZES) {
    assert.equal(buildGrid(LAT, LNG, 2, size).length, expected[size], `size ${size}`);
  }
});

test("gridPointCount agrees with buildGrid for every size", () => {
  for (const size of GRID_SIZES) {
    assert.equal(gridPointCount(size), buildGrid(LAT, LNG, 3, size).length, `size ${size}`);
  }
});

test("every point is within the radius of the centre (1% tolerance for the flat-earth step)", () => {
  for (const radius of [1, 2, 5, 10]) {
    for (const size of GRID_SIZES) {
      for (const p of buildGrid(LAT, LNG, radius, size)) {
        const d = distanceKm(LAT, LNG, p.lat, p.lng);
        assert.ok(d <= radius * 1.01, `size ${size} radius ${radius} idx ${p.idx}: ${d} km`);
      }
    }
  }
});

test("points are within the radius at the strict tolerance of 0.1%", () => {
  for (const size of GRID_SIZES) {
    for (const p of buildGrid(LAT, LNG, 5, size)) {
      assert.ok(distanceKm(LAT, LNG, p.lat, p.lng) <= 5 * 1.001);
    }
  }
});

test("the centre point exists", () => {
  for (const size of GRID_SIZES) {
    const g = buildGrid(LAT, LNG, 2, size);
    const k = (size - 1) / 2;
    const c = g.find((p) => p.row === k && p.col === k);
    assert.ok(c, `size ${size}`);
    assert.equal(c.lat, LAT);
    assert.equal(c.lng, LNG);
  }
});

test("row 0 is the north edge and col 0 the west edge", () => {
  const g = buildGrid(LAT, LNG, 2, 9);
  const maxLat = Math.max(...g.map((p) => p.lat));
  const minLat = Math.min(...g.map((p) => p.lat));
  const maxLng = Math.max(...g.map((p) => p.lng));
  const minLng = Math.min(...g.map((p) => p.lng));
  assert.ok(g.filter((p) => p.row === 0).every((p) => p.lat === maxLat));
  assert.ok(g.filter((p) => p.col === 0).every((p) => p.lng === minLng));
  assert.ok(g.some((p) => p.row === 8 && p.lat === minLat));
  assert.ok(g.some((p) => p.col === 8 && p.lng === maxLng));
  const first = g[0];
  assert.equal(first.row, 0);
  assert.ok(first.lat > LAT);
  // a larger row index is always further south, a larger col further east
  for (const a of g) for (const b of g) {
    if (a.row < b.row) assert.ok(a.lat > b.lat);
    if (a.col < b.col) assert.ok(a.lng < b.lng);
  }
});

test("idx values are unique and consecutive from 0", () => {
  for (const size of GRID_SIZES) {
    const g = buildGrid(LAT, LNG, 2, size);
    assert.deepEqual(g.map((p) => p.idx), g.map((_, i) => i));
  }
});

test("no NaN in any field", () => {
  for (const size of GRID_SIZES) {
    for (const p of buildGrid(LAT, LNG, 2, size)) {
      for (const v of [p.idx, p.row, p.col, p.lat, p.lng]) assert.ok(Number.isFinite(v));
    }
  }
});

test("size 1 gives only the centre; non-finite centre gives no points", () => {
  assert.deepEqual(buildGrid(LAT, LNG, 2, 1), [{ idx: 0, row: 0, col: 0, lat: LAT, lng: LNG }]);
  assert.deepEqual(buildGrid(NaN, LNG, 2, 9), []);
  assert.deepEqual(buildGrid(LAT, Infinity, 2, 9), []);
});

test("distanceKm basics", () => {
  assert.equal(distanceKm(LAT, LNG, LAT, LNG), 0);
  // one degree of latitude on the 6371 km sphere
  assert.ok(Math.abs(distanceKm(0, 0, 1, 0) - 111.19) < 0.05);
});
