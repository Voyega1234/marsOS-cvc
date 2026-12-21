import { test, afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { htmlToText, readCommentBatch } from "./comment-sources";
import type { PostRef } from "./normalize-comments";

const realFetch = globalThis.fetch;
const realToken = process.env.APIFY_TOKEN;
const TOKEN = "apify_api_DUMMYTOKEN123";
let calls: Array<{ url: string; method: string; auth: string | null }> = [];

function stub(handler: (url: string, method: string) => { status?: number; json?: unknown; text?: string }) {
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const headers = new Headers(init?.headers);
    calls.push({ url, method, auth: headers.get("authorization") });
    const r = handler(url, method);
    const body = r.text ?? JSON.stringify(r.json ?? null);
    return new Response(body, { status: r.status ?? 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
}

beforeEach(() => {
  calls = [];
  process.env.APIFY_TOKEN = TOKEN;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  if (realToken === undefined) delete process.env.APIFY_TOKEN;
  else process.env.APIFY_TOKEN = realToken;
});

const hostOf = (u: string) => new URL(u).hostname;
const pantipPost: PostRef = { id: "p1", url: "https://pantip.com/topic/12345", postKey: "pantip:12345" };

const pantipComment = (n: number) => ({ _id: String(n), message: `<p>comment ${n}</p>`, user: { mid: "m" + n }, reply_count: 0 });

test("htmlToText turns tags and breaks into text", () => {
  assert.equal(htmlToText("a<br>b<br/>c").split("\n").join("|"), "a|b|c");
  assert.ok(htmlToText("<p>one</p><p>two</p>").includes("one\ntwo"));
  assert.equal(htmlToText(""), "");
  assert.ok(!htmlToText("x<script>alert(1)</script>y<style>p{}</style>").includes("alert"));
});

test("htmlToText keeps the address of an outside link but not of a Pantip link", () => {
  assert.ok(htmlToText('<a href="https://shop.example.com/x">ซื้อที่นี่</a>').includes("https://shop.example.com/x"));
  assert.ok(!htmlToText('<a href="https://pantip.com/topic/1">กระทู้</a>').includes("pantip.com"));
  assert.equal(htmlToText('<a href="javascript:alert(1)">x</a>'), "x");
});

test("pantip: one page", async () => {
  stub((url) => {
    if (url.includes("render_comments")) return { json: { count: 2, comments: [pantipComment(1), pantipComment(2)] } };
    return { text: '<html><div class="display-post-story">เนื้อหาโพสต์</div></html>' };
  });
  const r = await readCommentBatch({ platform: "pantip", posts: [pantipPost], perPost: 50, salt: "s" });
  assert.equal(r.error, null);
  assert.equal(r.paid, false);
  assert.equal(r.costUsd, 0);
  const read = r.reads.get("p1")!;
  assert.deepEqual(read.comments.map((c) => c.text), ["comment 1", "comment 2"]);
  assert.equal(read.total, 2);
  assert.equal(read.body, "เนื้อหาโพสต์");
  assert.equal(calls.filter((c) => c.url.includes("render_comments")).length, 1);
  assert.ok(calls.every((c) => c.auth === null));
});

test("pantip: two pages when the total says there are more", async () => {
  stub((url) => {
    if (url.includes("render_comments")) {
      return url.includes("param=page2") ? { json: { count: 3, comments: [pantipComment(3)] } } : { json: { count: 3, comments: [pantipComment(1), pantipComment(2)] } };
    }
    return { text: "<html></html>" };
  });
  const r = await readCommentBatch({ platform: "pantip", posts: [pantipPost], perPost: 50, salt: "s" });
  assert.deepEqual(r.reads.get("p1")!.comments.map((c) => c.text), ["comment 1", "comment 2", "comment 3"]);
  assert.equal(calls.filter((c) => c.url.includes("render_comments")).length, 2);
});

test("pantip: a repeated page does not loop and stops", async () => {
  stub((url) => (url.includes("render_comments") ? { json: { count: 99, comments: [pantipComment(1)] } } : { text: "" }));
  const r = await readCommentBatch({ platform: "pantip", posts: [pantipPost], perPost: 50, salt: "s" });
  assert.equal(r.reads.get("p1")!.comments.length, 1);
  assert.ok(calls.filter((c) => c.url.includes("render_comments")).length <= 2);
});

test("pantip: HTTP 403 gives an error that names Pantip and nothing is read", async () => {
  stub((url) => (url.includes("render_comments") ? { status: 403, text: "forbidden" } : { status: 403, text: "" }));
  const r = await readCommentBatch({ platform: "pantip", posts: [pantipPost], perPost: 50, salt: "s" });
  assert.equal(r.reads.size, 0);
  assert.match(r.errors.get("p1") ?? "", /Pantip/);
  assert.equal(r.paid, false);
});

test("pantip: a thrown network error gives a Pantip error", async () => {
  globalThis.fetch = (async () => {
    throw new Error("socket hang up");
  }) as typeof fetch;
  const r = await readCommentBatch({ platform: "pantip", posts: [pantipPost], perPost: 50, salt: "s" });
  assert.match(r.errors.get("p1") ?? "", /Pantip/);
});

test("pantip: a bad link is an error for that post only, with no request", async () => {
  stub(() => ({ json: { count: 0, comments: [] } }));
  const bad: PostRef = { id: "bad", url: "https://pantip.com/forum/x", postKey: "weird" };
  const r = await readCommentBatch({ platform: "pantip", posts: [bad], perPost: 50, salt: "s" });
  assert.ok(r.errors.get("bad"));
  assert.equal(calls.length, 0);
});

test("pantip: no request goes to any host other than pantip.com, and no token is sent", async () => {
  stub((url) => (url.includes("render_comments") ? { json: { count: 1, comments: [{ ...pantipComment(1), message: '<a href="https://evil.example.net/x">x</a>' }] } } : { text: "<html></html>" }));
  await readCommentBatch({ platform: "pantip", posts: [pantipPost, { id: "p2", url: "https://pantip.com/topic/777", postKey: "pantip:777" }], perPost: 50, salt: "s" });
  assert.ok(calls.length >= 2);
  for (const c of calls) {
    assert.equal(hostOf(c.url), "pantip.com", c.url);
    assert.equal(c.auth, null);
  }
});

const fbPost: PostRef = { id: "f1", url: "https://www.facebook.com/page/posts/111", postKey: "facebook:111" };

test("apify: an accepted run goes to api.apify.com, is paid and costs more than zero", async () => {
  stub((url, method) => {
    if (method === "POST" && url.includes("/runs")) return { json: { data: { id: "run1", status: "SUCCEEDED", defaultDatasetId: "ds1", usageTotalUsd: 0.004 } } };
    if (url.includes("/datasets/ds1/items")) return { json: [{ inputUrl: fbPost.url, id: "c1", author: { id: "u1" }, commentText: "hello" }] };
    return { status: 404, json: null };
  });
  const r = await readCommentBatch({ platform: "facebook", posts: [fbPost], perPost: 30, salt: "s" });
  assert.equal(r.error, null);
  assert.equal(r.paid, true);
  assert.ok(r.costUsd > 0);
  assert.equal(r.reads.get("f1")!.comments[0].text, "hello");
  assert.ok(calls.length >= 2);
  for (const c of calls) assert.equal(hostOf(c.url), "api.apify.com", c.url);
  assert.ok(calls[0].url.includes("maxTotalChargeUsd="));
  assert.equal(calls[0].auth, `Bearer ${TOKEN}`);
});

test("apify: a refused run is free, and the token never shows in the error", async () => {
  stub(() => ({ status: 401, json: { error: { type: "user-or-token-not-found", message: `bad token ${TOKEN}` } } }));
  const r = await readCommentBatch({ platform: "facebook", posts: [fbPost], perPost: 30, salt: "s" });
  assert.equal(r.paid, false);
  assert.equal(r.costUsd, 0);
  assert.ok(r.error);
  assert.ok(!JSON.stringify([r.error, Array.from(r.errors.values())]).includes(TOKEN));
  assert.equal(r.reads.size, 0);
});

test("apify: a run that fails after it was accepted still counts as paid", async () => {
  stub((url, method) => {
    if (method === "POST" && url.includes("/runs")) return { json: { data: { id: "run1", status: "FAILED", defaultDatasetId: "ds1", usageTotalUsd: 0.002 } } };
    return { json: [] };
  });
  const r = await readCommentBatch({ platform: "facebook", posts: [fbPost], perPost: 30, salt: "s" });
  assert.equal(r.paid, true);
  assert.match(r.error ?? "", /FAILED/);
  assert.ok(!(r.error ?? "").includes(TOKEN));
});
