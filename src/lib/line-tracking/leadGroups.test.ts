import { test } from "node:test";
import assert from "node:assert/strict";
import { foldByStatus, foldClicks, type LeadGroupRow } from "./leadGroups";

const row = (channelGroup: string | null, status: string, count: number): LeadGroupRow => ({
  channelGroup,
  status,
  _count: count,
});

test("foldByStatus merges channels into one row per status, in first-seen order", () => {
  const out = foldByStatus([
    row("google", "NEW", 3),
    row("facebook", "WON", 2),
    row(null, "NEW", 1),
    row("facebook", "NEW", 4),
  ]);
  assert.deepEqual(out, [
    { status: "NEW", _count: 8 },
    { status: "WON", _count: 2 },
  ]);
});

test("foldByStatus does not mutate its input rows", () => {
  const input = [row("a", "NEW", 1), row("b", "NEW", 1)];
  foldByStatus(input);
  assert.deepEqual(input, [row("a", "NEW", 1), row("b", "NEW", 1)]);
});

test("foldByStatus and foldClicks return empty totals for no rows", () => {
  assert.deepEqual(foldByStatus([]), []);
  assert.deepEqual(foldClicks([]), { _all: 0, lineClickedAt: 0 });
});

test("foldClicks sums every channel", () => {
  assert.deepEqual(
    foldClicks([{ _count: { _all: 10, lineClickedAt: 4 } }, { _count: { _all: 5, lineClickedAt: 0 } }]),
    { _all: 15, lineClickedAt: 4 },
  );
});
