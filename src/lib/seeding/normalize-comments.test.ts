import { test } from "node:test";
import assert from "node:assert/strict";
import { authorKeyOf, cleanText, matcher, normalizePantip, normalizeRows, toDate, toInt, type PostRef } from "./normalize-comments";

const SALT = "proj1";
const post = (id: string, url: string, postKey: string): PostRef => ({ id, url, postKey });
const html = (v: string) => v.replace(/<[^>]+>/g, "");

test("toInt reads numbers and counts like 1.2K", () => {
  assert.equal(toInt(5), 5);
  assert.equal(toInt("1,204"), 1204);
  assert.equal(toInt("1.2K"), 1200);
  assert.equal(toInt("2m"), 2_000_000);
  assert.equal(toInt("20+"), 20);
  for (const v of [-1, Number.NaN, "abc", "", null, undefined, {}]) assert.equal(toInt(v), null, String(v));
});

test("toDate reads seconds, milliseconds and ISO, and refuses nonsense", () => {
  assert.equal(toDate(1_700_000_000)?.toISOString(), "2023-11-14T22:13:20.000Z");
  assert.equal(toDate(1_700_000_000_000)?.toISOString(), "2023-11-14T22:13:20.000Z");
  assert.equal(toDate("2026-12-01T10:00:00Z")?.toISOString(), "2026-12-01T10:00:00.000Z");
  for (const v of [0, -5, "yesterday", "9999-01-01", null, "2026-99-99"]) assert.equal(toDate(v), null, String(v));
});

test("cleanText removes NUL, lone surrogates, extra blank lines and caps", () => {
  assert.equal(cleanText("a\u0000b"), "ab");
  assert.equal(cleanText("a\uD83Db"), "ab");
  assert.equal(cleanText("😀 ok"), "😀 ok");
  assert.equal(cleanText("a\r\n\r\n\r\n\r\nb"), "a\n\nb");
  assert.equal(cleanText("x".repeat(5000)).length, 3000);
  assert.equal(cleanText(null), "");
});

test("author keys are one-way, stable per project and platform, and never contain the name", () => {
  const k = authorKeyOf(SALT, "facebook", "Somchai Jaidee");
  assert.ok(k && /^[0-9a-f]{24}$/.test(k));
  assert.ok(!k.includes("somchai"));
  assert.equal(authorKeyOf(SALT, "facebook", "  SOMCHAI JAIDEE "), k);
  assert.notEqual(authorKeyOf("other", "facebook", "Somchai Jaidee"), k);
  assert.notEqual(authorKeyOf(SALT, "tiktok", "Somchai Jaidee"), k);
  assert.equal(authorKeyOf(SALT, "facebook", ""), null);
  assert.equal(authorKeyOf(SALT, "reddit", "[deleted]"), null);
  assert.equal(authorKeyOf(SALT, "reddit", undefined), null);
});

test("matcher: by URL variant, by post key, and a single post owns every row", () => {
  const a = post("a", "https://www.facebook.com/page/posts/111", "facebook:111");
  const b = post("b", "https://www.tiktok.com/@u/video/222", "tiktok:222");
  const m = matcher([a, b]);
  assert.equal(m("http://facebook.com/page/posts/111/")?.id, "a");
  assert.equal(m("https://m.facebook.com/page/posts/111")?.id, "a");
  assert.equal(m("https://WWW.TIKTOK.com/@u/video/222")?.id, "b");
  assert.equal(m("", undefined, "https://www.tiktok.com/@u/video/222")?.id, "b");
  assert.equal(m("https://example.com/other"), null);
  assert.equal(m(), null);
  assert.equal(matcher([a])("https://example.com/other")?.id, "a");
});

test("facebook rows", () => {
  const a = post("a", "https://www.facebook.com/page/posts/111", "facebook:111");
  const b = post("b", "https://www.facebook.com/page/posts/222", "facebook:222");
  const out = normalizeRows(
    "facebook",
    [
      { inputUrl: a.url, id: "c1", author: { id: "u1", name: "Somchai" }, commentText: "ดีมาก", reactionsCount: 3, timestamp: 1_700_000_000 },
      { inputUrl: a.url, id: "c1", author: { id: "u1", name: "Somchai" }, commentText: "duplicate id" },
      { inputUrl: a.url, id: "c2", author: { name: "Mali" }, commentText: "   " },
      { inputUrl: b.url, id: "c3", author: { id: "u2" }, commentText: "ok" },
      { inputUrl: "https://example.com/unrelated", id: "c4", commentText: "lost" },
      { inputUrl: b.url, error: "boom" },
    ],
    [a, b],
    SALT,
  );
  assert.equal(out.get("a")?.comments.length, 1);
  const c = out.get("a")!.comments[0];
  assert.equal(c.text, "ดีมาก");
  assert.equal(c.likes, 3);
  assert.equal(c.isReply, false);
  assert.ok(c.postedAt instanceof Date);
  assert.equal(out.get("b")?.comments.length, 1);
  assert.equal(out.get("b")?.comments[0].text, "ok");
  assert.ok(!JSON.stringify(Array.from(out.values())).includes("Somchai"));
});

test("a row for an unknown post is not attributed to another post when several posts are asked", () => {
  const a = post("a", "https://www.facebook.com/page/posts/111", "facebook:111");
  const b = post("b", "https://www.facebook.com/page/posts/222", "facebook:222");
  const out = normalizeRows("facebook", [{ inputUrl: "https://www.facebook.com/page/posts/999", id: "x", commentText: "stray", author: { id: "u" } }], [a, b], SALT);
  assert.equal(out.size, 0);
});

test("tiktok rows with replies", () => {
  const a = post("a", "https://www.tiktok.com/@u/video/222", "tiktok:222");
  const out = normalizeRows(
    "tiktok",
    [
      { submittedVideoUrl: a.url, cid: "1", uid: "u1", text: "top", diggCount: 9, createTimeISO: "2026-12-01T10:00:00Z" },
      { submittedVideoUrl: a.url, cid: "2", uniqueId: "bob", text: "reply", repliesToId: "1" },
    ],
    [a],
    SALT,
  );
  const cs = out.get("a")!.comments;
  assert.deepEqual(cs.map((c) => [c.text, c.isReply, c.likes]), [["top", false, 9], ["reply", true, null]]);
});

test("instagram rows", () => {
  const a = post("a", "https://www.instagram.com/p/AbC/", "instagram:AbC");
  const out = normalizeRows("instagram", [{ postUrl: a.url, id: "9", text: "nice", ownerUsername: "bob", likesCount: 2 }], [a], SALT);
  assert.equal(out.get("a")!.comments[0].text, "nice");
  assert.equal(out.get("a")!.comments[0].likes, 2);
  assert.ok(out.get("a")!.comments[0].authorKey);
});

test("youtube rows: total, replies, rows without cid ignored", () => {
  const a = post("a", "https://www.youtube.com/watch?v=VID", "youtube:VID");
  const out = normalizeRows(
    "youtube",
    [
      { pageUrl: a.url, cid: "c1", comment: "first", author: "@bob", voteCount: "1.2K", commentsCount: 340 },
      { pageUrl: a.url, cid: "c2", comment: "re", author: "@amy", replyToCid: "c1" },
      { pageUrl: a.url, comment: "no cid" },
    ],
    [a],
    SALT,
  );
  const r = out.get("a")!;
  assert.equal(r.total, 340);
  assert.equal(r.comments.length, 2);
  assert.equal(r.comments[0].likes, 1200);
  assert.equal(r.comments[1].isReply, true);
});

test("reddit rows: post gives body and total, comments give replies, removed ones are dropped", () => {
  const a = post("a", "https://www.reddit.com/r/x/comments/abc/title/", "reddit:abc");
  const out = normalizeRows(
    "reddit",
    [
      { kind: "post", url: a.url, num_comments: 12, body: "the post text" },
      { kind: "comment", postUrl: a.url, id: "c1", author: "u1", body: "top", score: 4, depth: 0, created_utc: 1_700_000_000 },
      { kind: "comment", postUrl: a.url, id: "c2", author: "u2", body: "reply", depth: 1 },
      { kind: "comment", postUrl: a.url, id: "c3", author: "[deleted]", body: "[removed]", is_deleted_or_removed: true },
      { kind: "comment", postUrl: a.url, id: "c4", author: "[deleted]", body: "no author", depth: 0 },
    ],
    [a],
    SALT,
  );
  const r = out.get("a")!;
  assert.equal(r.total, 12);
  assert.equal(r.body, "the post text");
  assert.deepEqual(r.comments.map((c) => [c.text, c.isReply]), [["top", false], ["reply", true], ["no author", false]]);
  assert.equal(r.comments[2].authorKey, null);
});

test("lemon8 rows with nested replies", () => {
  const a = post("a", "https://www.lemon8-app.com/@u/123", "lemon8:123");
  const out = normalizeRows(
    "lemon8",
    [{ postUrl: a.url, commentCount: "5", content: "caption", allComments: [{ content: "c1", author: "x", likes: 2, replies: [{ content: "r1", author: "y" }] }, { text: "c2", author: "z" }] }],
    [a],
    SALT,
  );
  const r = out.get("a")!;
  assert.equal(r.total, 5);
  assert.equal(r.body, "caption");
  assert.deepEqual(r.comments.map((c) => [c.text, c.isReply]), [["c1", false], ["r1", true], ["c2", false]]);
});

test("junk rows do not throw", () => {
  const a = post("a", "https://www.facebook.com/page/posts/111", "facebook:111");
  for (const platform of ["facebook", "tiktok", "instagram", "youtube", "reddit", "lemon8"] as const) {
    const out = normalizeRows(platform, [{}, { inputUrl: 5, author: "str", reactions: null }, { kind: 3, allComments: "x", comment: {} }] as never, [a], SALT);
    assert.ok(out instanceof Map);
  }
});

test("a row with only an error does not mark the post answered", () => {
  const a = post("a", "https://www.facebook.com/page/posts/111", "facebook:111");
  const out = normalizeRows("facebook", [{ inputUrl: a.url, error: "no access" }], [a], SALT);
  assert.equal(out.get("a")?.answered ?? false, false);
});

test("pantip page: top level comments, replies, total, Thai-time dates, hashed authors", () => {
  const page = {
    count: 7,
    comments: [
      {
        _id: "100", message: "<p>ครีม <b>ดี</b></p>", point: 3, data_utime: "03/13/2024 09:34:37",
        user: { mid: "m1", name: "สมชาย" }, reply_count: 2,
        replies: [
          { reply_id: "1", message: "ตอบ 1", user: { name: "มาลี" } },
          { reply_id: "2", message: "   ", user: { name: "x" } },
        ],
      },
      { comment_id: "101", message: "อีกอัน", emotion: { sum: 4 }, user: {} },
    ],
  };
  const r = normalizePantip(page, SALT, html);
  assert.equal(r.topLevel, 2);
  assert.equal(r.replies, 2);
  assert.equal(r.total, 7);
  assert.deepEqual(r.comments.map((c) => [c.externalId, c.text, c.isReply, c.likes]), [
    ["c100", "ครีม ดี", false, 3],
    ["r1", "ตอบ 1", true, null],
    ["c101", "อีกอัน", false, 4],
  ]);
  assert.equal(r.comments[0].postedAt?.toISOString(), "2024-03-13T02:34:37.000Z");
  assert.equal(r.comments[2].authorKey, null);
  assert.ok(!JSON.stringify(r).includes("สมชาย") && !JSON.stringify(r).includes("มาลี"));
});

test("pantip junk pages", () => {
  for (const v of [null, undefined, 5, "x", [], {}, { comments: "no" }, { comments: [null, 3, {}] }]) {
    const r = normalizePantip(v, SALT, html);
    assert.deepEqual(r.comments, []);
  }
});
