import { test } from "node:test";
import assert from "node:assert/strict";
import { planSlices } from "./image-slice-logic";

function check(p: NonNullable<ReturnType<typeof planSlices>>) {
  let y = 0;
  for (const s of p.slices) {
    assert.equal(s.y, y);
    assert.ok(Number.isInteger(s.y) && Number.isInteger(s.height) && s.height > 0);
    y += s.height;
  }
  assert.equal(y, p.height);
}

test("1900x6079 becomes 1000 wide and three slices", () => {
  const p = planSlices(1900, 6079);
  assert.ok(p);
  assert.equal(p.width, 1000);
  assert.ok(p.height === 3199 || p.height === 3200);
  assert.equal(p.slices.length, 3);
  assert.ok(p.slices.every((s) => s.height <= 1300));
  check(p);
});

test("a small image is one slice at scale 1", () => {
  const p = planSlices(800, 600);
  assert.ok(p);
  assert.equal(p.scale, 1);
  assert.deepEqual([p.width, p.height], [800, 600]);
  assert.deepEqual(p.slices, [{ y: 0, height: 600 }]);
});

test("a very tall image is scaled down to exactly maxSlices slices", () => {
  const p = planSlices(1000, 20000);
  assert.ok(p);
  assert.equal(p.slices.length, 5);
  assert.equal(p.height, 6500);
  assert.equal(p.width, 325);
  assert.ok(p.scale < 1);
  assert.ok(p.slices.every((s) => s.height === 1300));
  check(p);
});

test("options are honoured", () => {
  const p = planSlices(2000, 4000, { targetWidth: 500, maxSliceHeight: 400, maxSlices: 10 });
  assert.ok(p);
  assert.equal(p.width, 500);
  assert.equal(p.height, 1000);
  assert.equal(p.slices.length, 3);
  check(p);
});

test("bad input returns null", () => {
  assert.equal(planSlices(0, 100), null);
  assert.equal(planSlices(100, -1), null);
  assert.equal(planSlices(NaN, 100), null);
  assert.equal(planSlices(100, Infinity), null);
  assert.equal(planSlices(100, 100, { maxSlices: 0 }), null);
});
