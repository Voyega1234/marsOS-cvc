/** Run: npx tsx --test src/lib/local-seo/usage.test.ts */
import test from "node:test";
import assert from "node:assert/strict";

// usage.ts imports @/lib/prisma (a PrismaClient is built lazily, nothing connects) and settings/logAIJob.
// Only the pure functions are exercised here; no query is ever sent.
import { bucketUsage, toBudget } from "./usage";

const NOW = new Date("2026-12-09T05:00:00.000Z"); // Wed 12:00 Bangkok
const row = (kind: string, calls: number, costUsd: number, iso: string) => ({ kind, calls, costUsd, createdAt: new Date(iso) });

test("bucketUsage: empty input gives zeroed, correctly sized tables", () => {
  const b = bucketUsage([], NOW, 7);
  assert.deepEqual(b.month, { costUsd: 0, calls: 0 });
  assert.deepEqual(b.byKind, []);
  assert.equal(b.months.length, 6);
  assert.deepEqual(b.months.map((m) => m.key), ["2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"]);
  assert.equal(b.daily.length, 7);
  assert.deepEqual(b.daily.map((d) => d.key), ["2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06", "2026-12-07", "2026-12-08", "2026-12-09"]);
  assert.ok([...b.months, ...b.daily].every((x) => x.costUsd === 0 && x.calls === 0));
});

test("bucketUsage: groups the current month by kind, strongest cost first", () => {
  const b = bucketUsage(
    [
      row("maps_queue", 10, 0.012, "2026-12-02T03:00:00.000Z"),
      row("maps_queue", 5, 0.006, "2026-12-08T03:00:00.000Z"),
      row("maps_live", 3, 0.006, "2026-12-09T01:00:00.000Z"),
      row("ai", 1, 0.5, "2026-12-09T02:00:00.000Z"),
      row("place_search", 1, 0.002, "2026-11-20T03:00:00.000Z"), // last month: not in byKind / month
    ],
    NOW,
    7,
  );
  assert.deepEqual(b.byKind, [
    { kind: "ai", calls: 1, costUsd: 0.5 },
    { kind: "maps_queue", calls: 15, costUsd: 0.018 },
    { kind: "maps_live", calls: 3, costUsd: 0.006 },
  ]);
  assert.deepEqual(b.month, { costUsd: 0.524, calls: 19 });
});

test("bucketUsage: groups by Bangkok day, not by UTC day", () => {
  const b = bucketUsage(
    [
      row("maps_live", 1, 0.002, "2026-12-08T16:59:59.999Z"), // 23:59 Bangkok on the 8th
      row("maps_live", 2, 0.004, "2026-12-08T17:00:00.000Z"), // 00:00 Bangkok on the 9th
      row("maps_live", 4, 0.008, "2026-12-09T16:59:59.999Z"), // still the 9th in Bangkok
      row("maps_live", 8, 0.016, "2026-12-09T17:00:00.000Z"), // the 10th: after the table's last day
      row("maps_live", 16, 0.032, "2026-11-01T00:00:00.000Z"), // before the table
    ],
    NOW,
    7,
  );
  const day = (k: string) => b.daily.find((d) => d.key === k)!;
  assert.deepEqual(day("2026-12-08"), { key: "2026-12-08", costUsd: 0.002, calls: 1 });
  assert.deepEqual(day("2026-12-09"), { key: "2026-12-09", costUsd: 0.012, calls: 6 });
  assert.equal(b.daily.reduce((s, d) => s + d.calls, 0), 7);
});

test("bucketUsage: groups by Bangkok month across the month boundary", () => {
  const b = bucketUsage(
    [
      row("maps_queue", 1, 0.001, "2026-11-30T16:59:59.999Z"), // 23:59 on 30 Nov, Bangkok
      row("maps_queue", 2, 0.002, "2026-11-30T17:00:00.000Z"), // 1 Dec, Bangkok
      row("maps_queue", 4, 0.004, "2026-07-31T16:59:59.999Z"), // July
      row("maps_queue", 8, 0.008, "2026-06-30T16:59:59.999Z"), // June: outside the six months
    ],
    NOW,
    7,
  );
  const m = (k: string) => b.months.find((x) => x.key === k)!;
  assert.deepEqual(m("2026-11"), { key: "2026-11", costUsd: 0.001, calls: 1 });
  assert.deepEqual(m("2026-12"), { key: "2026-12", costUsd: 0.002, calls: 2 });
  assert.deepEqual(m("2026-07"), { key: "2026-07", costUsd: 0.004, calls: 4 });
  assert.equal(b.months.reduce((s, x) => s + x.calls, 0), 7);
  assert.deepEqual(b.month, { costUsd: 0.002, calls: 2 });
});

test("bucketUsage: float sums are rounded to 6 decimals", () => {
  const rows = Array.from({ length: 10 }, () => row("maps_live", 1, 0.1, "2026-12-09T01:00:00.000Z"));
  const b = bucketUsage(rows, NOW, 7);
  assert.equal(b.month.costUsd, 1);
  assert.equal(b.byKind[0].costUsd, 1);
  assert.equal(b.daily[6].costUsd, 1);
});

test("toBudget: remaining is never negative", () => {
  assert.deepEqual(toBudget(10, 4), { budgetUsd: 10, usedUsd: 4, remainingUsd: 6, usedShare: 0.4 });
  const over = toBudget(10, 12.5);
  assert.equal(over.remainingUsd, 0);
  assert.equal(over.usedShare, 1.25);
});

test("toBudget: usedShare is finite when the budget is 0", () => {
  for (const b of [toBudget(0, 0), toBudget(0, 3), toBudget(-1, 3)]) {
    assert.ok(Number.isFinite(b.usedShare));
    assert.equal(b.usedShare, 0);
    assert.equal(b.remainingUsd, 0);
  }
});
