import test from "node:test";
import assert from "node:assert/strict";
import {
  filterPosts,
  formatAliasList,
  formatCompetitorLines,
  isSafeHttpUrl,
  parseAliasList,
  parseCompetitorLines,
  parseKeywordLines,
  parseWeight,
  planCommentRead,
  planImage,
  planReply,
  platformCounts,
  viewCounts,
} from "./filters";
import type { PostDTO } from "@/lib/seeding/types";
import { makePost } from "@/lib/seeding/test-post";

function post(over: Partial<PostDTO> & { id: string }): PostDTO {
  return makePost({
    url: `https://example.com/${over.id}`,
    title: `title ${over.id}`,
    domain: "example.com",
    commentHint: null,
    selected: false,
    ranks: [],
    ...over,
  });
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

test("aliases accept Thai and full-width commas and drop duplicates", () => {
  assert.deepEqual(parseAliasList(" Foo ,ฟู，foo、 bar  x \n,"), ["Foo", "ฟู", "bar x"]);
  assert.equal(formatAliasList(["Foo", "ฟู"]), "Foo, ฟู");
  assert.equal(parseAliasList("a,b,c", 2).length, 2);
});

test("weights are kept between 0 and 100", () => {
  assert.deepEqual(["", "abc", "-5", "40.6", "250", "0"].map(parseWeight), [null, null, 0, 41, 100, 0]);
});

test("reading comments: only posts that can be read now are sent, grouped by platform", () => {
  const list = [
    post({ id: "p1" }),
    post({ id: "p2", commentStatus: "done", commentReadAt: "2026-01-01T00:00:00.000Z" }),
    post({ id: "p3", commentStatus: "running" }),
    // Read once, then a re-read failed: may be tried again without the "read again" box.
    post({ id: "p4", commentStatus: "failed", commentReadAt: "2026-01-01T00:00:00.000Z" }),
    post({ id: "f1", platform: "facebook" }),
    post({ id: "x1", platform: "x" }),
    post({ id: "w1", platform: "web", kind: "web", answerable: false }),
  ];
  const plan = planCommentRead(list, { perPost: 50, reread: false, apifyReady: true });
  assert.deepEqual(plan.groups.map((g) => [g.platform, g.ids]).sort(), [["facebook", ["f1"]], ["pantip", ["p1", "p4"]]]);
  assert.deepEqual([plan.readCount, plan.alreadyRead, plan.running, plan.unsupported, plan.noApify], [3, 1, 1, 1, 0]);
  assert.equal(plan.groups.find((g) => g.platform === "pantip")?.maxUsd, 0);
  assert.ok(plan.totalUsd > 0);

  const again = planCommentRead(list, { perPost: 50, reread: true, apifyReady: false });
  assert.deepEqual(again.groups.map((g) => g.ids), [["p1", "p2", "p4"]]);
  assert.equal(again.noApify, 1);
  assert.equal(again.totalUsd, 0);
});

test("replies: a post that has one is only written again when asked", () => {
  const list = [post({ id: "n" }), post({ id: "d", replyStatus: "done" }), post({ id: "r", replyStatus: "running" }), post({ id: "w", answerable: false })];
  assert.deepEqual(planReply(list, false).ids, ["n"]);
  assert.deepEqual(planReply(list, true).ids, ["n", "d"]);
  assert.equal(planReply(list, false).hasResult, 1);
});

test("pictures need a reply first", () => {
  const list = [post({ id: "n" }), post({ id: "d", replyStatus: "done" }), post({ id: "i", replyStatus: "done", imageId: "img" })];
  const plan = planImage(list, false);
  assert.deepEqual([plan.ids, plan.needsReply, plan.hasResult], [["d"], 1, 1]);
  assert.deepEqual(planImage(list, true).ids, ["d", "i"]);
});
