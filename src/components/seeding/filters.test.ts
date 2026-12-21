import test from "node:test";
import assert from "node:assert/strict";
import {
  boardColumns,
  filterPosts,
  initials,
  moveTo,
  nextBatch,
  reasonFor,
  replyText,
  stageOf,
  verdict,
  youtubeThumb,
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

test("stageOf puts a post in its board column", () => {
  assert.equal(stageOf(post({ id: "a", answerable: false })), null);
  assert.equal(stageOf(post({ id: "a", workStatus: "skip" })), null);
  assert.equal(stageOf(post({ id: "a", workStatus: "done", suggestedReply: "x" })), "done");
  assert.equal(stageOf(post({ id: "a", suggestedReply: "x" })), "choose");
  assert.equal(stageOf(post({ id: "a", finalReply: " y " })), "choose");
  assert.equal(stageOf(post({ id: "a", workStatus: "ready", finalReply: "y" })), "ready");
  assert.equal(stageOf(post({ id: "a", commentReadAt: "2026-01-01" })), "reply");
  assert.equal(stageOf(post({ id: "a", platform: "x" })), "reply");
  assert.equal(stageOf(post({ id: "a" })), "found");
});

test("moveTo: the hand moves only the team's own status", () => {
  const written = { id: "a", suggestedReply: "x", commentReadAt: "2026-01-01" };
  assert.deepEqual(moveTo(post(written), "ready"), { workStatus: "ready" });
  assert.deepEqual(moveTo(post(written), "done"), { workStatus: "done" });
  assert.deepEqual(moveTo(post({ ...written, workStatus: "ready", finalReply: "x" }), "choose"), { workStatus: "todo" });
  assert.deepEqual(moveTo(post({ ...written, workStatus: "done" }), "found"), { workStatus: "todo" });
  assert.deepEqual(moveTo(post({ id: "a", workStatus: "done" }), "found"), { workStatus: "todo" });
  assert.ok("error" in moveTo(post({ id: "a" }), "ready"));
  assert.ok("error" in moveTo(post({ id: "a" }), "reply"));
  assert.ok("error" in moveTo(post(written), "found"));
  assert.ok("error" in moveTo(post(written), "reply"));
});

test("boardColumns sorts by score then rank and keeps the input", () => {
  const input = [
    post({ id: "a", score: 50, ranks: [{ searchId: "s", keyword: "k", rank: 5 }] }),
    post({ id: "b", score: 50, ranks: [{ searchId: "s", keyword: "k", rank: 2 }] }),
    post({ id: "c", score: 50, ranks: [] }),
    post({ id: "d", score: 70, ranks: [] }),
    post({ id: "e", workStatus: "done" }),
  ];
  const copy = input.map((p) => p.id);
  const cols = boardColumns(input);
  assert.deepEqual(cols.found.map((p) => p.id), ["d", "b", "a", "c"]);
  assert.deepEqual(cols.done.map((p) => p.id), ["e"]);
  assert.deepEqual(input.map((p) => p.id), copy);
});

test("nextBatch takes the ticked posts, else the first ones", () => {
  const col = ["a", "b", "c"].map((id) => post({ id, selected: false }));
  assert.deepEqual(nextBatch(col, 2).map((p) => p.id), ["a", "b"]);
  col[2] = post({ id: "c", selected: true });
  assert.deepEqual(nextBatch(col, 2).map((p) => p.id), ["c"]);
});

test("replyText prefers the final reply", () => {
  assert.equal(replyText(post({ id: "a", finalReply: "mine", suggestedReply: "ai" })), "mine");
  assert.equal(replyText(post({ id: "a", finalReply: "  ", suggestedReply: "ai" })), "ai");
  assert.equal(replyText(post({ id: "a" })), "");
});

test("youtubeThumb reads the id of known youtube links only", () => {
  const id = "dQw4w9WgXcQ";
  const want = `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
  assert.equal(youtubeThumb(`https://www.youtube.com/watch?v=${id}`), want);
  assert.equal(youtubeThumb(`https://m.youtube.com/watch?v=${id}&t=3`), want);
  assert.equal(youtubeThumb(`https://youtu.be/${id}?si=x`), want);
  assert.equal(youtubeThumb(`https://youtube.com/shorts/${id}`), want);
  assert.equal(youtubeThumb(`https://www.youtube.com/live/${id}`), want);
  assert.equal(youtubeThumb(`https://www.youtube.com/embed/${id}`), want);
  assert.equal(youtubeThumb(`https://evil.com/watch?v=${id}`), null);
  assert.equal(youtubeThumb(`https://www.youtube.com/watch?v=short`), null);
  assert.equal(youtubeThumb("not a url"), null);
});

test("initials", () => {
  assert.equal(initials("Somchai Jaidee"), "SJ");
  assert.equal(initials("Mint"), "Mi");
  assert.equal(initials("เอกชัย ใจดี"), "อจ");
  assert.equal(initials("เอก"), "อก");
  assert.equal(initials("  "), "");
});

test("verdict", () => {
  assert.equal(verdict(post({ id: "a", answerable: false })).label, "ตอบไม่ได้");
  assert.equal(verdict(post({ id: "a", workStatus: "done" })).label, "ตอบแล้ว");
  assert.equal(verdict(post({ id: "a", workStatus: "skip" })).label, "ข้าม");
  assert.deepEqual(verdict(post({ id: "a", scoreProvisional: true })), { label: "อ่าน comment ก่อน", tone: "warn" });
  assert.equal(verdict(post({ id: "a", scoreProvisional: false, score: 60 })).label, "ควรไปตอบก่อน");
  assert.equal(verdict(post({ id: "a", scoreProvisional: false, score: 40 })).label, "น่าไปตอบ");
  assert.equal(verdict(post({ id: "a", scoreProvisional: false, score: 10 })).label, "ไว้ทีหลัง");
  assert.equal(verdict(post({ id: "a", platform: "x", scoreProvisional: true, score: 70 })).label, "ควรไปตอบก่อน");
});

test("reasonFor", () => {
  const comp = (name: string, count: number, signals: ("promo")[] = []) => ({ name, count, people: 1, inPost: false, signals, sample: null });
  assert.equal(reasonFor(post({ id: "a", answerable: false })), "");
  assert.equal(reasonFor(post({ id: "a", commentHint: 20, ranks: [{ searchId: "s", keyword: "k", rank: 2 }] })), "อันดับ Google 2 · comment ประมาณ 20");
  const read = post({
    id: "a",
    ranks: [{ searchId: "s", keyword: "k", rank: 2 }],
    commentReadAt: "2026-01-01",
    commenters: 12,
    mentions: { competitors: [comp("A", 1), comp("B", 5, ["promo"]), comp("C", 3)], own: null },
  });
  assert.equal(
    reasonFor(read),
    "อันดับ Google 2 · คนคุย 12 คน · พูดถึง B 5 ครั้ง · พูดถึง C 3 ครั้ง · น่าจะมีคู่แข่งมา seeding · ยังไม่มีใครพูดถึงเรา",
  );
  const own = post({ id: "a", ranks: [{ searchId: "s", keyword: "k", rank: 2 }], commentReadAt: "2026-01-01", commenters: null, mentions: { competitors: [], own: comp("Me", 2) } });
  assert.equal(reasonFor(own), "อันดับ Google 2 · คนคุย 0 คน · มีคนพูดถึงเราแล้ว");
});
