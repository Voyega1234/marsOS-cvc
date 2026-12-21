import assert from "node:assert/strict";
import { test } from "node:test";
import { logoFit } from "./logoFit";

const N = 32;
type Px = [number, number, number, number];
const paint = (at: (x: number, y: number) => Px) => {
  const out: number[] = [];
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) out.push(...at(x, y));
  return out;
};
const BLUE: Px = [20, 40, 230, 255];
const WHITE: Px = [255, 255, 255, 255];
const CLEAR: Px = [0, 0, 0, 0];

test("a square logo on a colour fills the circle", () => {
  assert.deepEqual(logoFit(paint(() => BLUE), N, 1), { fill: true, background: null });
});

test("an app icon with rounded, see-through corners fills the circle", () => {
  const corner = (x: number, y: number) => Math.min(x, N - 1 - x) + Math.min(y, N - 1 - y) < 4;
  assert.equal(logoFit(paint((x, y) => (corner(x, y) ? CLEAR : BLUE)), N, 1).fill, true);
});

test("a square logo on white or on nothing is shown whole", () => {
  const middle = (x: number, y: number) => x > 6 && x < 26 && y > 6 && y < 26;
  assert.deepEqual(logoFit(paint((x, y) => (middle(x, y) ? BLUE : WHITE)), N, 1), { fill: false, background: null });
  assert.deepEqual(logoFit(paint((x, y) => (middle(x, y) ? BLUE : CLEAR)), N, 1), { fill: false, background: null });
});

test("a wide logo is never cropped, the frame takes its background", () => {
  assert.deepEqual(logoFit(paint(() => BLUE), N, 3), { fill: false, background: "rgb(20, 40, 230)" });
  assert.deepEqual(logoFit(paint(() => WHITE), N, 3), { fill: false, background: null });
  assert.deepEqual(logoFit(paint((x) => (x < 16 ? BLUE : [230, 30, 30, 255])), N, 3), { fill: false, background: null });
});
