/** Run: npx tsx --test src/lib/local-seo/reviews-analysis.test.ts */
import test from "node:test";
import assert from "node:assert/strict";
import { isNetworkError, parseReviewTime, pickSamples, topicsOf } from "./reviews";
import { parseAnalysis, toAnalysisDTO } from "./analysis";
import type { LsAnalysis } from "@prisma/client";

const rev = (id: string, rating: number | null, text: string | null, day: number, highlights: unknown = null) => ({
  reviewId: id, rating, text, language: "th", reviewedAt: new Date(Date.UTC(2026, 10, day)), ownerAnswer: null, highlights,
});

test("parseReviewTime reads the DataForSEO timestamp format", () => {
  assert.equal(parseReviewTime("2026-11-30 08:15:22 +00:00")?.toISOString(), "2026-11-30T08:15:22.000Z");
  assert.equal(parseReviewTime("2026-11-30 15:15:22 +07:00")?.toISOString(), "2026-11-30T08:15:22.000Z");
  assert.equal(parseReviewTime("not a date"), null);
  assert.equal(parseReviewTime(null), null);
});

test("pickSamples returns at most 8, prefers text, mixes low and high ratings, newest first", () => {
  const list = Array.from({ length: 20 }, (_, i) => rev(`r${i}`, (i % 5) + 1, i % 4 === 0 ? null : `text ${i}`, i + 1));
  const out = pickSamples(list);
  assert.equal(out.length, 8);
  assert.ok(out.every((r) => r.text));
  assert.ok(out.some((r) => r.rating === 1) && out.some((r) => r.rating === 5));
  for (let i = 1; i < out.length; i++) assert.ok(out[i - 1].reviewedAt!.getTime() >= out[i].reviewedAt!.getTime());
  assert.equal(pickSamples([rev("a", 5, null, 1)]).length, 1);
});

test("topicsOf groups highlights by feature with a 1-5 average", () => {
  const h = (feature: string, assessment: string) => [{ feature, assessment }];
  const out = topicsOf([rev("a", 5, "x", 1, h("service", "positive")), rev("b", 1, "y", 2, h("service", "negative")), rev("c", 3, "z", 3, [])]);
  assert.deepEqual(out, [{ topic: "service", count: 2, avg: 3 }]);
});

test("parseAnalysis strips fences, caps arrays and fixes bad levels", () => {
  const raw = "```json\n" + JSON.stringify({
    summary: "สรุป",
    competitorStrengths: Array.from({ length: 9 }, (_, i) => ({ title: `t${i}`, detail: "d", who: ["a"] })),
    gaps: [{ title: "g", detail: "d", evidence: "e" }],
    actions: [{ title: "a", detail: "d", impact: "huge", effort: "low" }],
    sentiment: [{ place: "Shop", positive: ["ดี"], negative: [] }],
  }) + "\n```";
  const r = parseAnalysis(raw, "Shop")!;
  assert.equal(r.competitorStrengths.length, 5);
  assert.equal(r.actions[0].impact, "medium");
  assert.equal(r.actions[0].effort, "low");
  assert.equal(r.sentiment[0].isUs, true);
});

test("parseAnalysis returns null for unusable replies", () => {
  assert.equal(parseAnalysis("sorry, no", "Shop"), null);
  assert.equal(parseAnalysis("{}", "Shop"), null);
  assert.equal(parseAnalysis("{not json}", "Shop"), null);
});

test("isNetworkError tells a timeout from an error DataForSEO answered", () => {
  const timeout = Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
  assert.equal(isNetworkError(timeout), true);
  assert.equal(isNetworkError(new TypeError("fetch failed")), true);
  assert.equal(isNetworkError(new Error("DFS HTTP 500")), false);
  assert.equal(isNetworkError(new Error("Invalid Field: 'place_id'")), false);
  assert.equal(isNetworkError(null), false);
});

test("toAnalysisDTO keeps a fresh RUNNING row running and shows an old one as failed", () => {
  const now = Date.UTC(2026, 11, 9, 10, 0, 0);
  const row = (status: string, ageMs: number) =>
    ({ id: "a", organizationId: "o", locationId: "l", scanId: "s", keywordId: null, status, model: "m", result: null, costUsd: 0, tokens: null, error: null, createdById: "u", createdAt: new Date(now - ageMs) }) as LsAnalysis;
  assert.equal(toAnalysisDTO(row("RUNNING", 30_000), now).status, "RUNNING");
  const stale = toAnalysisDTO(row("RUNNING", 10 * 60_000), now);
  assert.equal(stale.status, "FAILED");
  assert.ok(stale.error);
  assert.equal(toAnalysisDTO(row("DONE", 10 * 60_000), now).status, "DONE");
  assert.equal(toAnalysisDTO(row("FAILED", 1000), now).status, "FAILED");
});
