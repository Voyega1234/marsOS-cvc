import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanCompetitors, cleanKeywords, mergeSettings, newestDoneSearchIds, sortPosts } from "./projects";
import { MAX_COMPETITORS, type PostDTO } from "./types";
import { makePost } from "./test-post";

test("cleanCompetitors trims, drops empty names and duplicates", () => {
  const out = cleanCompetitors([
    { name: "  Anessa ", aliases: [" อเนสซ่า ", "anessa", "", "อเนสซ่า"] },
    { name: "ANESSA" },
    { name: "   " },
    { aliases: ["x"] },
    "Biore",
    null,
    42,
  ]);
  assert.deepEqual(out, [
    { name: "Anessa", aliases: ["อเนสซ่า"] },
    { name: "Biore", aliases: [] },
  ]);
});

test("cleanCompetitors caps counts and lengths and accepts junk", () => {
  assert.deepEqual(cleanCompetitors(undefined), []);
  assert.deepEqual(cleanCompetitors("x"), []);
  assert.deepEqual(cleanCompetitors({}), []);
  const many = Array.from({ length: MAX_COMPETITORS + 10 }, (_, i) => ({ name: "c" + i }));
  assert.equal(cleanCompetitors(many).length, MAX_COMPETITORS);
  const one = cleanCompetitors([{ name: "n".repeat(300), aliases: Array.from({ length: 30 }, (_, i) => "a" + i) }])[0];
  assert.equal(one.name.length, 100);
  assert.equal(one.aliases.length, 10);
  assert.deepEqual(cleanCompetitors([{ name: "A", aliases: "nope" }]), [{ name: "A", aliases: [] }]);
});

test("cleanKeywords collapses spaces and drops empty and duplicate keywords", () => {
  assert.deepEqual(cleanKeywords(["  ครีม   กันแดด ", "ครีม กันแดด", "Sun Screen", "sun screen", "", "  ", 5, null]), ["ครีม กันแดด", "Sun Screen"]);
  assert.deepEqual(cleanKeywords("x"), []);
});

test("only the newest done search per keyword and language counts", () => {
  const d = (n: number) => new Date(2026, 11, n);
  const ids = newestDoneSearchIds([
    { id: "a1", keyword: "Sunscreen", language: "th", status: "done", createdAt: d(1) },
    { id: "a2", keyword: "sunscreen", language: "th", status: "done", createdAt: d(3) },
    { id: "a3", keyword: "sunscreen", language: "th", status: "failed", createdAt: d(5) },
    { id: "a4", keyword: "sunscreen", language: "th", status: "running", createdAt: d(6) },
    { id: "b1", keyword: "sunscreen", language: "en", status: "done", createdAt: d(2) },
    { id: "c1", keyword: "other", language: "th", status: "queued", createdAt: d(2) },
  ]);
  assert.deepEqual(Array.from(ids).sort(), ["a2", "b1"]);
});

function p(id: string, answerable: boolean, ranks: number[], score = 0): PostDTO {
  return makePost({
    id, url: "https://x.test/" + id, platform: "web", kind: "web", answerable, title: id, domain: "x.test", commentHint: null, score,
    ranks: ranks.map((rank) => ({ searchId: "s", keyword: "k", rank })),
  });
}

test("posts: answerable first, then score, then best rank, then posts without a rank", () => {
  const out = sortPosts([
    p("none", true, [], 10),
    p("web1", false, [1], 99),
    p("r9", true, [9], 50),
    p("r2", true, [2, 5], 50),
    p("hi", true, [30], 80),
    p("none2", false, []),
  ]);
  assert.deepEqual(out.map((x) => x.id), ["hi", "r2", "r9", "none", "web1", "none2"]);
});

test("sorting is stable for equal keys and does not change the input", () => {
  const input = [p("a", true, [3], 40), p("b", true, [3], 40), p("c", true, [3], 40)];
  const copy = input.slice();
  assert.deepEqual(sortPosts(input).map((x) => x.id), ["a", "b", "c"]);
  assert.deepEqual(input, copy);
});

test("saving the weights keeps the links and saving the links keeps the weights", () => {
  const links = [{ url: "https://example.com/a", label: "A" }];
  const weights = { rank: 10, comments: 20, competitor: 30 };
  assert.deepEqual(mergeSettings({ ...weights, links }, { weights: { rank: 1, comments: 1, competitor: 1 } }), { rank: 1, comments: 1, competitor: 1, links });
  assert.deepEqual(mergeSettings(weights, { links }), { ...weights, links });
  assert.deepEqual(mergeSettings(null, { links }), { links });
});
