import { test } from "node:test";
import assert from "node:assert/strict";
import { paginate } from "./pagination";

const items = Array.from({ length: 120 }, (_, i) => i + 1);

test("paginate: 50 rows a page with the shown range", () => {
  const first = paginate(items, undefined);
  assert.deepEqual([first.page, first.pages, first.from, first.to, first.rows.length], [1, 3, 1, 50, 50]);
  const last = paginate(items, "3");
  assert.deepEqual([last.page, last.from, last.to, last.rows[0]], [3, 101, 120, 101]);
});

test("paginate: a bad or too large page number stays inside the list", () => {
  for (const bad of ["0", "-2", "1.5", "abc", ""]) assert.equal(paginate(items, bad).page, 1);
  assert.equal(paginate(items, "99").page, 3);
});

test("paginate: an empty list", () => {
  assert.deepEqual(paginate([], "2"), { rows: [], page: 1, pages: 1, from: 0, to: 0 });
});
