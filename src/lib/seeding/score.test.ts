import { test } from "node:test";
import assert from "node:assert/strict";
import { commentsPart, competitorPart, parseWeights, rankPart, scorePost, weightsOf } from "./score";
import { DEFAULT_WEIGHTS, type MentionEntry, type MentionSummary, type ScoreWeights } from "./types";

const none: MentionSummary = { competitors: [], own: null };
const e = (signals: MentionEntry["signals"]): MentionEntry => ({ name: "X", count: 1, people: 1, inPost: false, signals, sample: null });
const named: MentionSummary = { competitors: [e([])], own: null };
const seeding: MentionSummary = { competitors: [e(["promo"])], own: null };
const score = (o: { rank?: number | null; people?: number | null; mentions?: MentionSummary; weights?: ScoreWeights }) =>
  scorePost({ rank: o.rank ?? null, people: o.people ?? null, mentions: o.mentions ?? none, weights: o.weights ?? DEFAULT_WEIGHTS });

test("a better rank never lowers the score", () => {
  let prev = -1;
  for (const r of [100, 50, 20, 10, 5, 3, 2, 1]) {
    const s = score({ rank: r, people: 10 });
    assert.ok(s >= prev, `rank ${r}`);
    prev = s;
  }
  assert.equal(rankPart(1), 100);
});

test("more people never lower the score", () => {
  let prev = -1;
  for (const n of [0, 1, 2, 5, 10, 50, 100, 1000]) {
    const s = score({ rank: 5, people: n });
    assert.ok(s >= prev, `people ${n}`);
    prev = s;
  }
  assert.equal(commentsPart(100), 100);
});

test("a competitor never lowers the score; seeding is worth more than a bare mention", () => {
  const a = score({ rank: 5, people: 10, mentions: none });
  const b = score({ rank: 5, people: 10, mentions: named });
  const c = score({ rank: 5, people: 10, mentions: seeding });
  assert.ok(a <= b && b <= c);
  assert.ok(a < c);
  assert.equal(competitorPart(none), 0);
  assert.equal(competitorPart(named), 70);
  assert.equal(competitorPart(seeding), 100);
});

test("the score is a whole number from 0 to 100", () => {
  for (const rank of [null, 0, -3, 1, 7, 101, 5000, Number.NaN, Number.POSITIVE_INFINITY])
    for (const people of [null, 0, -1, 3, 1e9, Number.NaN])
      for (const mentions of [none, named, seeding]) {
        const s = score({ rank, people, mentions });
        assert.ok(Number.isInteger(s) && s >= 0 && s <= 100, `${rank} ${people} -> ${s}`);
      }
  assert.equal(score({ rank: 1, people: 100, mentions: seeding }), 100);
  assert.equal(score({}), 0);
});

test("null or invalid rank and people give 0 for that part", () => {
  assert.equal(rankPart(null), 0);
  assert.equal(rankPart(0), 0);
  assert.equal(rankPart(Number.NaN), 0);
  assert.equal(commentsPart(null), 0);
  assert.equal(commentsPart(0), 0);
  assert.equal(commentsPart(-4), 0);
});

test("a zero weight removes that part", () => {
  const w: ScoreWeights = { rank: 100, comments: 0, competitor: 0 };
  assert.equal(score({ rank: 1, people: 0, mentions: none, weights: w }), 100);
  assert.equal(score({ rank: 1, people: 999, mentions: seeding, weights: w }), 100);
  assert.equal(score({ rank: null, weights: { rank: 0, comments: 0, competitor: 5 }, mentions: seeding }), 100);
});

test("all weights zero gives 0 and no NaN", () => {
  assert.equal(score({ rank: 1, people: 100, mentions: seeding, weights: { rank: 0, comments: 0, competitor: 0 } }), 0);
});

test("parseWeights accepts whole numbers 0 to 100 that are not all zero", () => {
  assert.deepEqual(parseWeights({ rank: 10, comments: 20, competitor: 30 }), { rank: 10, comments: 20, competitor: 30 });
  assert.deepEqual(parseWeights({ rank: 0, comments: 0, competitor: 1 }), { rank: 0, comments: 0, competitor: 1 });
  assert.deepEqual(parseWeights({ rank: 10.4, comments: 20.6, competitor: 0 }), { rank: 10, comments: 21, competitor: 0 });
});

test("parseWeights rejects invalid input", () => {
  for (const v of [
    null, undefined, 5, "x", [],
    {},
    { rank: 10, comments: 20 },
    { rank: -1, comments: 20, competitor: 30 },
    { rank: 101, comments: 20, competitor: 30 },
    { rank: "10", comments: 20, competitor: 30 },
    { rank: Number.NaN, comments: 20, competitor: 30 },
    { rank: Number.POSITIVE_INFINITY, comments: 20, competitor: 30 },
    { rank: 0, comments: 0, competitor: 0 },
  ])
    assert.equal(parseWeights(v), null, JSON.stringify(v));
});

test("weightsOf falls back to the defaults", () => {
  assert.deepEqual(weightsOf(null), DEFAULT_WEIGHTS);
  assert.deepEqual(weightsOf({ rank: 0, comments: 0, competitor: 0 }), DEFAULT_WEIGHTS);
  assert.deepEqual(weightsOf({ rank: 1, comments: 2, competitor: 3 }), { rank: 1, comments: 2, competitor: 3 });
});
