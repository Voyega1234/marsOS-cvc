/** Run: npx tsx --test src/lib/local-seo/dfs-maps.test.ts */
import test from "node:test";
import assert from "node:assert/strict";
import { findRank, parseMapsItems } from "./dfs-maps";

const full = (over: Record<string, unknown> = {}) => ({
  type: "maps_search",
  rank_group: 1,
  rank_absolute: 1,
  title: "Shop A",
  place_id: "place-a",
  cid: "1111",
  rating: { value: 4.5, votes_count: 120 },
  latitude: 13.7,
  longitude: 100.5,
  category: "Cafe",
  additional_categories: ["Bakery", "Coffee shop"],
  is_claimed: true,
  total_photos: 42,
  domain: "shop-a.example.com",
  url: "https://shop-a.example.com/",
  phone: "+66000000000",
  address: "1 Example Road",
  work_hours: { timetable: { monday: [] } },
  main_image: "https://img.example.com/a.jpg",
  rating_distribution: { "1": 1, "2": 2, "3": 3, "4": 4, "5": 5 },
  ...over,
});

test("a full item is normalised", () => {
  const [i] = parseMapsItems([full()]);
  assert.deepEqual(i, {
    rank: 1,
    placeId: "place-a",
    cid: "1111",
    title: "Shop A",
    address: "1 Example Road",
    lat: 13.7,
    lng: 100.5,
    category: "Cafe",
    additionalCategories: ["Bakery", "Coffee shop"],
    rating: 4.5,
    votesCount: 120,
    ratingDistribution: { "1": 1, "2": 2, "3": 3, "4": 4, "5": 5 },
    totalPhotos: 42,
    isClaimed: true,
    phone: "+66000000000",
    domain: "shop-a.example.com",
    url: "https://shop-a.example.com/",
    workHours: { timetable: { monday: [] } },
    mainImage: "https://img.example.com/a.jpg",
  });
});

test("non maps_search items are ignored", () => {
  const r = parseMapsItems([full({ type: "paid" }), full({ type: undefined }), full({ place_id: "place-b", rank_group: 2 })]);
  assert.equal(r.length, 1);
  assert.equal(r[0].placeId, "place-b");
});

test("missing optional fields become null", () => {
  const [i] = parseMapsItems([{ type: "maps_search", rank_group: 4, title: "Shop B" }]);
  assert.equal(i.rank, 4);
  assert.equal(i.title, "Shop B");
  for (const k of ["placeId", "cid", "address", "lat", "lng", "category", "additionalCategories", "rating", "votesCount",
    "ratingDistribution", "totalPhotos", "isClaimed", "phone", "domain", "url", "workHours", "mainImage"] as const) {
    assert.equal(i[k], null, k);
  }
});

test("rank falls back to rank_absolute; items without a rank or a title are dropped", () => {
  const r = parseMapsItems([
    { type: "maps_search", rank_absolute: 7, title: "Shop C" },
    { type: "maps_search", title: "No rank" },
    { type: "maps_search", rank_group: 2, title: "   " },
    { type: "maps_search", rank_group: 3 },
  ]);
  assert.deepEqual(r.map((x) => [x.rank, x.title]), [[7, "Shop C"]]);
});

test("blank strings become null, wrong types become null", () => {
  const [i] = parseMapsItems([full({ place_id: "  ", cid: 5, phone: "", rating: "4", latitude: "13.7", is_claimed: "yes", additional_categories: [], rating_distribution: { a: "x", "5": 2 } })]);
  assert.equal(i.placeId, null);
  assert.equal(i.cid, null);
  assert.equal(i.phone, null);
  assert.equal(i.rating, null);
  assert.equal(i.votesCount, null);
  assert.equal(i.lat, null);
  assert.equal(i.isClaimed, null);
  assert.equal(i.additionalCategories, null);
  assert.deepEqual(i.ratingDistribution, { "5": 2 });
});

test("results are sorted by rank and junk entries are skipped", () => {
  const r = parseMapsItems([full({ rank_group: 3, title: "C" }), null, "x", 5, full({ rank_group: 1, title: "A" }), full({ rank_group: 2, title: "B" })]);
  assert.deepEqual(r.map((x) => x.title), ["A", "B", "C"]);
});

test("empty and non-array input", () => {
  assert.deepEqual(parseMapsItems([]), []);
  assert.deepEqual(parseMapsItems(undefined), []);
  assert.deepEqual(parseMapsItems(null), []);
  assert.deepEqual(parseMapsItems({}), []);
});

test("findRank: by placeId, fallback by cid, not found is null", () => {
  const items = parseMapsItems([
    full({ rank_group: 1, title: "Shop A", place_id: "place-a", cid: "1" }),
    full({ rank_group: 2, title: "Shop B", place_id: "place-b", cid: "2" }),
    full({ rank_group: 3, title: "Shop C", place_id: null, cid: "3" }),
  ]);
  assert.equal(findRank(items, { placeId: "place-b" }), 2);
  assert.equal(findRank(items, { placeId: "place-b", cid: "1" }), 2); // place id wins over cid
  assert.equal(findRank(items, { placeId: "place-zzz", cid: "3" }), 3); // cid fallback
  assert.equal(findRank(items, { placeId: "place-zzz", cid: null }), null);
  assert.equal(findRank(items, { placeId: "place-zzz" }), null);
  assert.equal(findRank(items, { placeId: "place-zzz", cid: "999" }), null);
});

test("findRank: empty list", () => {
  assert.equal(findRank([], { placeId: "place-a", cid: "1" }), null);
});
