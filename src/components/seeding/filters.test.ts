import test from "node:test";
import assert from "node:assert/strict";
import { filterPosts, formatCompetitorLines, isSafeHttpUrl, parseCompetitorLines, parseKeywordLines, platformCounts, viewCounts } from "./filters";
import type { PostDTO } from "@/lib/seeding/types";

function post(over: Partial<PostDTO> & { id: string }): PostDTO {
  return {
    url: `https://example.com/${over.id}`,
    platform: "pantip",
    kind: "post",
    answerable: true,
    title: `title ${over.id}`,
    description: null,
    domain: "example.com",
    commentHint: null,
    selected: false,
    workStatus: "todo",
    assignee: null,
    note: null,
    ranks: [],
    ...over,
  };
}

const posts = [
  post({ id: "a", ranks: [{ searchId: "s1", keyword: "k1", rank: 3 }] }),
  post({ id: "b", platform: "facebook", selected: true, ranks: [{ searchId: "s2", keyword: "k2", rank: 1 }] }),
  post({ id: "c", platform: "web", kind: "web", answerable: false, title: "Hello" }),
];

test("default view shows only answerable posts", () => {
  const r = filterPosts(posts, { view: "answerable", keyword: "", platform: "all", query: "" });
  assert.deepEqual(r.map((p) => p.id), ["a", "b"]);
});

test("filters by keyword, platform and search text", () => {
  assert.deepEqual(filterPosts(posts, { view: "all", keyword: "k2", platform: "all", query: "" }).map((p) => p.id), ["b"]);
  assert.deepEqual(filterPosts(posts, { view: "all", keyword: "", platform: "web", query: "" }).map((p) => p.id), ["c"]);
  assert.deepEqual(filterPosts(posts, { view: "all", keyword: "", platform: "all", query: "HELLO" }).map((p) => p.id), ["c"]);
  assert.deepEqual(filterPosts(posts, { view: "selected", keyword: "", platform: "all", query: "" }).map((p) => p.id), ["b"]);
});

test("platform counts ignore the platform filter", () => {
  const m = platformCounts(posts, { view: "answerable", keyword: "", platform: "web", query: "" });
  assert.equal(m.get("pantip"), 1);
  assert.equal(m.get("facebook"), 1);
  assert.equal(m.get("web"), undefined);
  assert.deepEqual(viewCounts(posts), { answerable: 2, selected: 1, all: 3 });
});

test("keyword lines are trimmed and de-duplicated", () => {
  assert.deepEqual(parseKeywordLines("  a  b \n\nA B\nc\r\nd"), ["a b", "c", "d"]);
});

test("competitor lines round trip", () => {
  const list = parseCompetitorLines("Foo, ฟู, foo th\n\n , x\nBar");
  assert.deepEqual(list, [{ name: "Foo", aliases: ["ฟู", "foo th"] }, { name: "Bar", aliases: [] }]);
  assert.equal(formatCompetitorLines(list), "Foo, ฟู, foo th\nBar");
});

test("only http and https links are safe", () => {
  assert.equal(isSafeHttpUrl("https://a.com/x"), true);
  assert.equal(isSafeHttpUrl("javascript:alert(1)"), false);
  assert.equal(isSafeHttpUrl("not a url"), false);
});
