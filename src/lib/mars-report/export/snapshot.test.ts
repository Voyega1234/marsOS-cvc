import assert from "node:assert/strict";
import { sliceAt } from "./snapshot";

// Fits on one page
assert.deepEqual(sliceAt(500, 700, [], []), [0, 500]);
// Between two cards when there is a gap in reach
assert.deepEqual(sliceAt(1200, 700, [], [600]), [0, 600, 1200]);
// The gap nearest the page end wins
assert.deepEqual(sliceAt(1300, 700, [], [400, 650]), [0, 650, 1300]);
// No gap: never through a row
const rows = Array.from({ length: 30 }, (_, i) => ({ top: i * 50, bottom: i * 50 + 50 }));
const cuts = sliceAt(1500, 720, rows, []);
assert.ok(cuts.slice(1, -1).every((y) => y % 50 === 0 || !rows.some((r) => r.top < y - 0.5 && r.bottom > y + 0.5)));
assert.ok(cuts.every((y, i) => i === 0 || (y > cuts[i - 1] && y - cuts[i - 1] <= 720)));
// One block taller than the page still ends
assert.deepEqual(sliceAt(1500, 700, [{ top: 0, bottom: 1500 }], []), [0, 700, 1400, 1500]);
console.log("snapshot: ok");
