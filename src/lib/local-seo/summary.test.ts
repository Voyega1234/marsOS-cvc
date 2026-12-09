/** Run: npx tsx --test src/lib/local-seo/summary.test.ts */
import test from "node:test";
import assert from "node:assert/strict";
import type { MapsItem } from "./dfs-maps";
import { aggregateCompetitors, readTopPairs, summarizeScan, topPairs, type TopPairs } from "./summary";

const item = (rank: number, placeId: string | null): MapsItem => ({
  rank, placeId, cid: null, title: `Shop ${rank}`, address: null, lat: null, lng: null, category: null,
  additionalCategories: null, rating: null, votesCount: null, ratingDistribution: null, totalPhotos: null,
  isClaimed: null, phone: null, domain: null, url: null, workHours: null, mainImage: null,
});

test("topPairs keeps ranked places up to the limit and drops items without a place id", () => {
  const items = [item(1, "place-a"), item(2, null), item(3, "place-b"), item(21, "place-c"), item(20, "place-d")];
  assert.deepEqual(topPairs(items), [["place-a", 1], ["place-b", 3], ["place-d", 20]]);
  assert.deepEqual(topPairs(items, 3), [["place-a", 1], ["place-b", 3]]);
  assert.deepEqual(topPairs([]), []);
});

test("topPairs -> JSON -> readTopPairs round trip", () => {
  const pairs = topPairs([item(1, "place-a"), item(2, "place-b")]);
  assert.deepEqual(readTopPairs(JSON.parse(JSON.stringify(pairs))), pairs);
});

test("readTopPairs tolerates bad input", () => {
  assert.deepEqual(readTopPairs(null), []);
  assert.deepEqual(readTopPairs(undefined), []);
  assert.deepEqual(readTopPairs("x"), []);
  assert.deepEqual(readTopPairs({ 0: ["a", 1] }), []);
  assert.deepEqual(readTopPairs(42), []);
  assert.deepEqual(readTopPairs([null, "a", [1, "a"], ["a"], ["a", "1"], ["a", 2, "extra"], ["b", 3]]), [["a", 2], ["b", 3]]);
});

test("summarizeScan: per keyword and overall", () => {
  const s = summarizeScan([
    { keywordId: "k1", keyword: "cafe", rank: 1 },
    { keywordId: "k1", keyword: "cafe", rank: 5 },
    { keywordId: "k1", keyword: "cafe", rank: null },
    { keywordId: "k1", keyword: "cafe", rank: 30 },
    { keywordId: "k2", keyword: "bakery", rank: 12 },
    { keywordId: "k2", keyword: "bakery", rank: 3 },
  ]);
  assert.deepEqual(s.keywords.map((k) => k.keywordId), ["k1", "k2"]);
  assert.deepEqual(s.keywords[0], {
    keywordId: "k1", keyword: "cafe", points: 4, found: 3, avgRank: 12, bestRank: 1, top3: 1, top10: 2, top20: 2,
  });
  assert.deepEqual(s.keywords[1], {
    keywordId: "k2", keyword: "bakery", points: 2, found: 2, avgRank: 7.5, bestRank: 3, top3: 1, top10: 1, top20: 2,
  });
  assert.equal(s.overall.keywordId, "");
  assert.equal(s.overall.keyword, "");
  assert.equal(s.overall.points, 6);
  assert.equal(s.overall.found, 5);
  assert.equal(s.overall.avgRank, 10.2); // (1+5+30+12+3)/5
  assert.equal(s.overall.bestRank, 1);
  assert.equal(s.overall.top3, 2);
  assert.equal(s.overall.top10, 3);
  assert.equal(s.overall.top20, 4);
});

test("summarizeScan: all-null ranks give null averages, never NaN", () => {
  const s = summarizeScan([
    { keywordId: "k1", keyword: "cafe", rank: null },
    { keywordId: "k1", keyword: "cafe", rank: null },
  ]);
  for (const g of [s.keywords[0], s.overall]) {
    assert.equal(g.points, 2);
    assert.equal(g.found, 0);
    assert.equal(g.avgRank, null);
    assert.equal(g.bestRank, null);
    assert.equal(g.top3 + g.top10 + g.top20, 0);
  }
});

test("summarizeScan: empty input", () => {
  const s = summarizeScan([]);
  assert.deepEqual(s.keywords, []);
  assert.equal(s.overall.points, 0);
  assert.equal(s.overall.avgRank, null);
  assert.equal(s.overall.bestRank, null);
});

test("summarizeScan: keyword order follows first appearance", () => {
  const s = summarizeScan([
    { keywordId: "b", keyword: "B", rank: 1 },
    { keywordId: "a", keyword: "A", rank: 1 },
    { keywordId: "b", keyword: "B", rank: 2 },
  ]);
  assert.deepEqual(s.keywords.map((k) => k.keywordId), ["b", "a"]);
});

test("aggregateCompetitors: appearances, share, avgRank, bestRank, top3, score, order", () => {
  const tops: TopPairs[] = [
    [["place-a", 1], ["place-b", 2], ["place-c", 5]],
    [["place-a", 2], ["place-c", 1]],
    [["place-b", 4], ["place-a", 3]],
    [],
  ];
  const r = aggregateCompetitors(tops);
  const get = (id: string) => r.find((x) => x.placeId === id);
  assert.deepEqual(get("place-a"), { placeId: "place-a", appearances: 3, share: 0.75, avgRank: 2, bestRank: 1, top3: 3, score: 20 + 19 + 18 });
  assert.deepEqual(get("place-b"), { placeId: "place-b", appearances: 2, share: 0.5, avgRank: 3, bestRank: 2, top3: 1, score: 19 + 17 });
  assert.deepEqual(get("place-c"), { placeId: "place-c", appearances: 2, share: 0.5, avgRank: 3, bestRank: 1, top3: 1, score: 16 + 20 });
  assert.deepEqual(r.map((x) => x.placeId), ["place-a", "place-b", "place-c"]); // b and c tie on score 36, placeId breaks the tie
});

test("aggregateCompetitors: duplicates in one point count once, out-of-range ranks ignored, ties by placeId", () => {
  const r = aggregateCompetitors([
    [["place-b", 1], ["place-b", 2], ["place-a", 1], ["place-x", 0], ["place-y", 21]],
  ]);
  assert.deepEqual(r.map((x) => x.placeId), ["place-a", "place-b"]);
  assert.equal(r[1].appearances, 1);
  assert.equal(r[1].bestRank, 1);
  assert.equal(r[1].score, 20);
});

test("aggregateCompetitors: empty input", () => {
  assert.deepEqual(aggregateCompetitors([]), []);
  assert.deepEqual(aggregateCompetitors([[], []]), []);
});
