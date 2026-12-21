/** npx tsx src/lib/mars-report/export/pptx.test.ts */
import assert from "node:assert/strict";
import { fitBox, isBeside, pairs, placeRow, spread, textLines } from "./layout";

assert.deepEqual(fitBox(1000, 500, 500, 500), { w: 500, h: 250 }); // wide: width decides
assert.deepEqual(fitBox(500, 1000, 500, 500), { w: 250, h: 500 }); // tall: height decides
assert.deepEqual(fitBox(100, 100, 400, 200), { w: 200, h: 200 });
assert.deepEqual(spread([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
assert.deepEqual(spread([], 3), []);
assert.deepEqual(spread([1, 2, 3, 4, 5, 6, 7], 6).map((x) => x.length), [4, 3]); // never a page with one row left over

const size = (width: number, height: number) => ({ width, height });
// Narrow pieces share a page, wide ones do not
assert.deepEqual(pairs([size(560, 600), size(560, 600), size(560, 300), size(1100, 600)]).map((x) => x.length), [2, 1, 1]);
// Alone: centred. Two: same scale, inside the box, not over each other
const box = { x: 10, y: 20, w: 1000, h: 500 };
assert.deepEqual(placeRow([size(500, 500)], box), [{ x: 260, y: 20, w: 500, h: 500 }]);
const [a, b] = placeRow([size(500, 600), size(500, 300)], box, 20);
assert.ok(a.x >= 10 && a.x + a.w + 19.9 <= b.x && b.x + b.w <= 1010.1 && a.h <= 500.1 && Math.abs(a.w - b.w) < 0.1);
assert.equal(placeRow([size(100, 100)], box, 0, 1.15)[0].w.toFixed(1), "115.0"); // a small card is not blown up
// A tall card goes next to the text, a wide one under it
assert.ok(isBeside(size(560, 600), { w: 690, h: 600 }, { w: 1110, h: 420 }));
assert.ok(!isBeside(size(1100, 400), { w: 690, h: 600 }, { w: 1110, h: 420 }));
assert.equal(textLines("กำลังที่นี่", 10, 1000), 1);
assert.ok(textLines("ก".repeat(100), 16, 400) > textLines("ก่".repeat(50), 16, 400));
console.log("pptx: ok");
