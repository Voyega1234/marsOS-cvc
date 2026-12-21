import assert from "node:assert/strict";
import { TOLERANCE, sliceAt } from "./layout";

// Fits on one page
assert.deepEqual(sliceAt(500, 700, [], []), [0, 500]);
// Between two cards when there is a gap in reach
assert.deepEqual(sliceAt(1200, 700, [], [600]), [0, 600, 1200]);
// The gap nearest an equal share wins
assert.deepEqual(sliceAt(1300, 700, [], [400, 650]), [0, 650, 1300]);
// No gap: never through a row
const rows = Array.from({ length: 30 }, (_, i) => ({ top: i * 50, bottom: i * 50 + 50 }));
const cuts = sliceAt(1500, 720, rows, []);
assert.ok(cuts.slice(1, -1).every((y) => y % 50 === 0 || !rows.some((r) => r.top < y - 0.5 && r.bottom > y + 0.5)));
assert.ok(cuts.every((y, i) => i === 0 || (y > cuts[i - 1] && y - cuts[i - 1] <= 720 * TOLERANCE)));
// A little taller than the page: whole, not a page with a thin strip after it
assert.deepEqual(sliceAt(830, 700, [], []), [0, 830]);
// One block taller than the page still ends, in equal pieces
assert.deepEqual(sliceAt(1500, 700, [{ top: 0, bottom: 1500 }], []), [0, 750, 1500]);
// A chart beside other text leaves no free place: up to 1.6 pages the card stays whole, it is never cut through the chart
assert.deepEqual(sliceAt(1000, 700, [{ top: 0, bottom: 90 }, { top: 95, bottom: 960 }], []), [0, 1000]);
// The narrow strip between a title and its chart loses to the wide strip above the title
assert.deepEqual(sliceAt(1200, 700, [{ top: 0, bottom: 540 }, { top: 580, bottom: 598 }, { top: 604, bottom: 1200 }], []), [0, 560, 1200]);

console.log("snapshot: ok");
