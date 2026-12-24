import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_RETRY } from "@/lib/line-tracking/enums";
import { dueEventFilter, pickFairly } from "./conversionRetry";
import { conversionSeconds, conversionTime } from "./senderRuntime";

const NOW = new Date("2026-12-24T10:00:00.000Z");
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000);

test("failed events wait longer after each try and stop at the retry limit", () => {
  const filter = dueEventFilter(NOW);
  assert.deepEqual(filter[0], { status: "PENDING", retryCount: { lt: MAX_RETRY } });
  const retries = filter.slice(1) as { status: string; retryCount: number; createdAt: { gte: Date }; updatedAt: { lte: Date } }[];
  assert.deepEqual(retries.map((r) => r.retryCount), [1, 2]);
  assert.ok(retries.every((r) => r.status === "FAILED"));
  assert.deepEqual(retries.map((r) => r.updatedAt.lte), [ago(15), ago(120)]);
  assert.ok(retries.every((r) => r.createdAt.gte.getTime() === ago(48 * 60).getTime()));
});

test("a long backlog in one project does not use up the run", () => {
  const row = (projectId: string, id: number) => ({ projectId, id });
  const rows = [row("a", 1), row("a", 2), row("a", 3), row("a", 4), row("b", 5), row("c", 6)];
  assert.deepEqual(pickFairly(rows, 4).map((r) => r.id), [1, 5, 6, 2]);
  assert.deepEqual(pickFairly(rows, 50).map((r) => r.id), [1, 5, 6, 2, 3, 4]);
  assert.deepEqual(pickFairly(rows, 0), []);
  assert.deepEqual(pickFairly([], 5), []);
});

test("an event keeps the time it happened, within what the platforms accept", () => {
  assert.equal(conversionTime({}, NOW), NOW);
  assert.deepEqual(conversionTime({ occurredAt: ago(60) }, NOW), ago(60));
  assert.equal(conversionTime({ occurredAt: ago(73 * 60) }, NOW), NOW);
  assert.equal(conversionTime({ occurredAt: ago(-5) }, NOW), NOW);
  assert.equal(conversionSeconds({ occurredAt: ago(60) }, NOW), ago(60).getTime() / 1000);
});
