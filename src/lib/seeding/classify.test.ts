import { test } from "node:test";
import assert from "node:assert/strict";
import { buildHits, classifyUrl, commentHintOf, isGoogleGoto } from "./classify";

function key(u: string) {
  const c = classifyUrl(u);
  assert.ok(c, u);
  return c.postKey;
}
function post(u: string, platform: string, k: string) {
  const c = classifyUrl(u);
  assert.ok(c, u);
  assert.equal(c.platform, platform, u);
  assert.equal(c.kind, "post", u);
  assert.equal(c.answerable, true, u);
  assert.equal(c.postKey, k, u);
}
function collection(u: string, platform: string) {
  const c = classifyUrl(u);
  assert.ok(c, u);
  assert.equal(c.platform, platform, u);
  assert.equal(c.kind, "collection", u);
  assert.equal(c.answerable, false, u);
}

test("pantip topics, with and without a suffix, share one key", () => {
  post("https://pantip.com/topic/42575600", "pantip", "pantip:42575600");
  post("https://m.pantip.com/topic/42575600/desktop", "pantip", "pantip:42575600");
  post("https://pantip.com/topic/42575600/comment5", "pantip", "pantip:42575600");
  assert.equal(key("https://pantip.com/topic/1?utm_source=x#c3"), "pantip:1");
});

test("pantip tag, forum, profile and home are collections", () => {
  for (const p of ["/tag/ครีมกันแดด", "/forum/beauty", "/profile/123", "/", "/topic/abc"]) collection("https://pantip.com" + p, "pantip");
});

test("facebook post shapes", () => {
  post("https://www.facebook.com/somepage/posts/123456789", "facebook", "facebook:123456789");
  post("https://m.facebook.com/somepage/posts/123456789?ref=x", "facebook", "facebook:123456789");
  post("https://th-th.facebook.com/somepage/posts/123456789", "facebook", "facebook:123456789");
  post("https://www.facebook.com/somepage/videos/some-title/555", "facebook", "facebook:555");
  post("https://www.facebook.com/groups/g1/posts/777/", "facebook", "facebook:777");
  post("https://www.facebook.com/groups/g1/permalink/778", "facebook", "facebook:778");
  post("https://www.facebook.com/reel/999", "facebook", "facebook:999");
  post("https://www.facebook.com/watch?v=111", "facebook", "facebook:111");
  post("https://www.facebook.com/photo?fbid=222&set=a.1", "facebook", "facebook:222");
  post("https://www.facebook.com/photo.php?fbid=223", "facebook", "facebook:223");
  post("https://www.facebook.com/page/photos/a.1/333", "facebook", "facebook:333");
  post("https://www.facebook.com/permalink.php?story_fbid=444&id=9", "facebook", "facebook:444");
  post("https://www.facebook.com/story.php?story_fbid=445&id=9", "facebook", "facebook:445");
});

test("facebook without a numeric id falls back to the lower-case path", () => {
  const k = key("https://www.facebook.com/TidReview/posts/pfbidABC");
  assert.equal(k, "facebook:tidreview/posts/pfbidabc");
  post("https://www.facebook.com/share/p/AbC123/", "facebook", "facebook:share/p/abc123");
  post("https://www.facebook.com/share/v/xyz", "facebook", "facebook:share/v/xyz");
  post("https://www.facebook.com/share/r/xyz", "facebook", "facebook:share/r/xyz");
});

test("facebook pages, groups, hashtags and events are collections", () => {
  for (const p of ["/somepage", "/groups/g1", "/public/ครีม", "/hashtag/sunscreen", "/events/123", "/"]) collection("https://www.facebook.com" + p, "facebook");
});

test("tiktok", () => {
  post("https://www.tiktok.com/@user/video/7123456789", "tiktok", "tiktok:7123456789");
  post("https://www.tiktok.com/@user/photo/7123456780", "tiktok", "tiktok:7123456780");
  post("https://vt.tiktok.com/ZSabc123/", "tiktok", "tiktok:short/ZSabc123");
  post("https://www.tiktok.com/t/ZSabc123", "tiktok", "tiktok:short/ZSabc123");
  for (const p of ["/discover/ครีม", "/tag/sunscreen", "/@user"]) collection("https://www.tiktok.com" + p, "tiktok");
});

test("youtube keeps the case of the video id", () => {
  post("https://www.youtube.com/watch?v=hc6Iu6PA41E", "youtube", "youtube:hc6Iu6PA41E");
  post("https://m.youtube.com/watch?v=hc6Iu6PA41E&t=5s", "youtube", "youtube:hc6Iu6PA41E");
  post("https://youtu.be/hc6Iu6PA41E?si=x", "youtube", "youtube:hc6Iu6PA41E");
  post("https://www.youtube.com/shorts/AbCdEf", "youtube", "youtube:AbCdEf");
  post("https://www.youtube.com/live/AbCdEf", "youtube", "youtube:AbCdEf");
  assert.notEqual(key("https://youtu.be/aaa"), key("https://youtu.be/AAA"));
  for (const p of ["/@channel", "/channel/UC1", "/playlist?list=PL1", "/results?search_query=x"]) collection("https://www.youtube.com" + p, "youtube");
});

test("lemon8", () => {
  post("https://www.lemon8-app.com/@someone/7123456789", "lemon8", "lemon8:7123456789");
  post("https://www.lemon8-app.com/someone/7123456789?region=th", "lemon8", "lemon8:7123456789");
  for (const p of ["/experience/abc", "/topic/xyz", "/discover/x", "/@someone"]) collection("https://www.lemon8-app.com" + p, "lemon8");
});

test("reddit", () => {
  post("https://www.reddit.com/r/Thailand/comments/abc123/some_title/", "reddit", "reddit:abc123");
  post("https://old.reddit.com/r/Thailand/comments/abc123", "reddit", "reddit:abc123");
  post("https://www.reddit.com/comments/abc123", "reddit", "reddit:abc123");
  post("https://redd.it/abc123", "reddit", "reddit:abc123");
  post("https://www.reddit.com/r/Thailand/s/CODE9", "reddit", "reddit:CODE9");
  for (const p of ["/r/Thailand", "/user/someone", "/"]) collection("https://www.reddit.com" + p, "reddit");
});

test("instagram", () => {
  post("https://www.instagram.com/p/CxYz_12/", "instagram", "instagram:CxYz_12");
  post("https://www.instagram.com/someuser/p/CxYz_12/", "instagram", "instagram:CxYz_12");
  post("https://www.instagram.com/reel/AbC/", "instagram", "instagram:AbC");
  post("https://www.instagram.com/reels/AbC/", "instagram", "instagram:AbC");
  post("https://www.instagram.com/tv/AbC/", "instagram", "instagram:AbC");
  assert.notEqual(key("https://www.instagram.com/p/abc"), key("https://www.instagram.com/p/ABC"));
  for (const p of ["/popular/sunscreen", "/explore/tags/x", "/someuser", "/reels/"]) collection("https://www.instagram.com" + p, "instagram");
});

test("x and threads", () => {
  post("https://x.com/user/status/123", "x", "x:123");
  post("https://twitter.com/user/status/123?s=20", "x", "x:123");
  post("https://mobile.twitter.com/user/status/123", "x", "x:123");
  collection("https://x.com/user", "x");
  assert.equal(key("https://twitter.com/user"), key("https://x.com/user"));
  post("https://www.threads.net/@user/post/Cabc", "threads", "threads:Cabc");
  post("https://www.threads.com/@user/post/Cabc", "threads", "threads:Cabc");
  collection("https://www.threads.net/@user", "threads");
});

test("ordinary websites keep the query minus tracking and drop the www", () => {
  const c = classifyUrl("https://www.Example.com/blog/post/?id=5&utm_source=a&fbclid=b&gclid=c&srsltid=d");
  assert.deepEqual(c, { platform: "web", kind: "web", answerable: false, postKey: "web:example.com/blog/post?id=5", domain: "example.com" });
  assert.equal(key("https://example.com/a/"), key("https://www.example.com/a"));
  assert.notEqual(key("https://example.com/a?id=1"), key("https://example.com/a?id=2"));
});

test("hostile hosts are ordinary websites", () => {
  for (const u of [
    "https://pantip.com.evil.com/topic/1",
    "https://evilpantip.com/topic/1",
    "https://facebook.com.evil.com/page/posts/1",
    "https://notyoutube.com/watch?v=abc",
    "https://evil.com/?u=https://pantip.com/topic/1",
    "https://youtube.com@evil.com/watch?v=abc",
  ]) {
    const c = classifyUrl(u);
    assert.equal(c?.platform, "web", u);
    assert.equal(c?.answerable, false, u);
  }
});

test("not a URL gives null", () => {
  for (const u of ["", "not a url", "ftp://pantip.com/topic/1", "javascript:alert(1)", "mailto:a@b.c"]) assert.equal(classifyUrl(u), null, u);
});

test("percent-encoding: variants of one URL agree and bad encoding does not throw", () => {
  const a = key("https://example.com/%E0%B8%84%E0%B8%A3%E0%B8%B5%E0%B8%A1");
  const b = key("https://example.com/ครีม");
  assert.equal(a, b);
  assert.doesNotThrow(() => classifyUrl("https://example.com/%E0%A4%A"));
  assert.doesNotThrow(() => classifyUrl("https://www.facebook.com/page/posts/%zz"));
  assert.ok(classifyUrl("https://pantip.com/topic/%E0%A4%A"));
});

test("a key longer than 500 characters is shortened with a hash and stays unique", () => {
  const long = "https://example.com/" + "a".repeat(600);
  const k1 = key(long);
  const k2 = key(long + "b");
  assert.ok(k1.length <= 500);
  assert.equal(k1.length, 440 + 1 + 40);
  assert.notEqual(k1, k2);
  assert.equal(k1, key(long));
});

test("comment hints", () => {
  const cases: Array<[string, number | null]> = [
    ["20+ comments", 20],
    ["1.2K comments", 1200],
    ["1,234 comments", 1234],
    ["430+ reactions", null],
    ["430+ reactions · 20 comments", 20],
    ["15 ความคิดเห็น", 15],
    ["ความคิดเห็น 15 รายการ", 15],
    ["มากกว่า 30 ความคิดเห็น", 30],
    ["12 คำตอบ", 12],
    ["8 answers", 8],
    ["no numbers here", null],
  ];
  for (const [t, want] of cases) assert.equal(commentHintOf(t), want, t);
  assert.equal(commentHintOf(null, undefined, "7 comments", "9 comments"), 7);
  assert.equal(commentHintOf(undefined, null), null);
});

test("buildHits: order, best rank per post, fallbacks and caps", () => {
  const hits = buildHits([
    { rank_group: 3, url: "https://pantip.com/topic/1", title: "A", description: "5 ความคิดเห็น" },
    { rank_absolute: 7, url: "https://example.com/x", title: "", description: "" },
    { url: "https://www.youtube.com/watch?v=abc", title: "Y" },
    { rank_group: 1, url: "https://m.pantip.com/topic/1/desktop", title: "A again" },
    { rank_group: 9, url: "mailto:a@b.c", title: "bad" },
    { rank_group: 10, url: null, title: "none" },
    { rank_group: 11, url: "https://example.com/long", title: "t".repeat(900), description: "d".repeat(2000) },
  ]);
  assert.deepEqual(hits.map((h) => h.postKey), ["pantip:1", "web:example.com/x", "youtube:abc", "web:example.com/long"]);
  assert.equal(hits[0].rank, 1);
  assert.equal(hits[0].title, "A again");
  assert.equal(hits[0].commentHint, 5);
  assert.equal(hits[1].rank, 7);
  assert.equal(hits[1].title, "https://example.com/x");
  assert.equal(hits[1].description, null);
  assert.equal(hits[2].rank, 3);
  assert.equal(hits[3].title.length, 500);
  assert.equal(hits[3].description?.length, 1000);
});

test("buildHits: the comment count is read from the breadcrumb, where Google prints it", () => {
  const [a, b, c] = buildHits([
    { rank_group: 1, url: "https://pantip.com/topic/11", title: "A", breadcrumb: "20+ comments" },
    { rank_group: 2, url: "https://www.reddit.com/r/x/comments/abc/t/", title: "B", breadcrumb: "1.2K+ comments · 3 years ago", description: "5 comments" },
    { rank_group: 3, url: "https://pantip.com/topic/12", title: "C", breadcrumb: "https://pantip.com › topic", description: "15 ความคิดเห็น" },
  ]);
  assert.equal(a.commentHint, 20);
  assert.equal(b.commentHint, 1200);
  assert.equal(c.commentHint, 15);
});

test("a Google redirect that was not resolved is never saved as a post", () => {
  assert.equal(isGoogleGoto("https://google.com/goto?url=CAESabc"), true);
  assert.equal(isGoogleGoto("https://www.google.co.th/goto?url=CAESabc"), true);
  assert.equal(isGoogleGoto("https://support.google.com/goto"), false);
  assert.equal(isGoogleGoto("https://www.google.com/maps"), false);
  assert.equal(isGoogleGoto("nope"), false);
  const hits = buildHits([
    { rank_group: 1, url: "https://google.com/goto?url=CAESabc", title: "A" },
    { rank_group: 2, url: "https://pantip.com/topic/9", title: "B" },
  ]);
  assert.deepEqual(hits.map((h) => h.postKey), ["pantip:9"]);
});

test("a rounded Thai comment count is read, reactions and views are not", () => {
  const hint = (breadcrumb: string) => buildHits([{ rank_group: 1, url: "https://pantip.com/topic/9", title: "B", breadcrumb }])[0].commentHint;
  assert.equal(hint("ความคิดเห็นกว่า 30 รายการ · 1 ปีที่แล้ว"), 30);
  assert.equal(hint("การโต้ตอบกว่า 750 รายการ · 1 ปีที่แล้ว"), null);
  assert.equal(hint("ยอดดูกว่า 18.3K ครั้ง · 2 ปีที่แล้ว"), null);
});
