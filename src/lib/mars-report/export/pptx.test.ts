/** npx tsx src/lib/mars-report/export/pptx.test.ts */
import assert from "node:assert/strict";
import { chunk, fitBox } from "./pptx";

assert.deepEqual(fitBox(1000, 500, 500, 500), { w: 500, h: 250 }); // wide: width decides
assert.deepEqual(fitBox(500, 1000, 500, 500), { w: 250, h: 500 }); // tall: height decides
assert.deepEqual(fitBox(100, 100, 400, 200), { w: 200, h: 200 });
assert.deepEqual(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
assert.deepEqual(chunk([], 3), []);
console.log("pptx: ok");
