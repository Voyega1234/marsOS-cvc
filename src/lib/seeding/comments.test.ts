import { test } from "node:test";
import assert from "node:assert/strict";
import { countPeople, parseCommentRequest, readProblem } from "./comments";
import { SdError } from "./util";
import { COMMENT_BATCH, DEFAULT_COMMENTS_PER_POST } from "./types";
import type { PostRead } from "./normalize-comments";

const read = (over: Partial<PostRead> = {}): PostRead => ({ comments: [], total: null, body: null, answered: false, ...over });
const one = { externalId: "1", authorKey: "a", text: "x", likes: null, isReply: false, postedAt: null };

test("parseCommentRequest: defaults, dedupe and reread flag", () => {
  assert.deepEqual(parseCommentRequest({ ids: ["a", "b", "a"] }), { ids: ["a", "b"], perPost: DEFAULT_COMMENTS_PER_POST, reread: false });
  assert.deepEqual(parseCommentRequest({ ids: ["a"], perPost: 100, reread: true }), { ids: ["a"], perPost: 100, reread: true });
  assert.equal(parseCommentRequest({ ids: ["a"], reread: "yes" }).reread, false);
});

test("parseCommentRequest rejects bad ids and bad perPost with a 400", () => {
  const bad: Array<Record<string, unknown>> = [
    {},
    { ids: "a" },
    { ids: [] },
    { ids: [""] },
    { ids: [1] },
    { ids: Array.from({ length: COMMENT_BATCH + 1 }, (_, i) => "id" + i) },
    { ids: ["a"], perPost: 7 },
    { ids: ["a"], perPost: "50" },
    { ids: ["a"], perPost: null },
  ];
  for (const b of bad) {
    assert.throws(() => parseCommentRequest(b), (e) => e instanceof SdError && e.status === 400, JSON.stringify(b));
  }
  assert.equal(parseCommentRequest({ ids: Array.from({ length: COMMENT_BATCH }, (_, i) => "id" + i) }).ids.length, COMMENT_BATCH);
});

test("readProblem: own error first, then ok when comments exist", () => {
  assert.equal(readProblem(read({ comments: [one] }), "own", null), "own");
  assert.equal(readProblem(read({ comments: [one] }), null, "batch"), null);
});

test("readProblem: answered with no comments is fine unless the post says it has some", () => {
  assert.equal(readProblem(read({ answered: true }), null, "batch"), null);
  assert.match(readProblem(read({ answered: true, total: 12 }), null, null) ?? "", /12/);
});

test("readProblem: no answer gives the batch reason or a default", () => {
  assert.equal(readProblem(undefined, null, "batch reason"), "batch reason");
  assert.ok((readProblem(undefined, null, null) ?? "").length > 0);
  assert.ok((readProblem(read(), null, null) ?? "").length > 0);
});

test("countPeople: distinct keys, each unknown writer counts as one person", () => {
  assert.equal(countPeople([]), 0);
  assert.equal(countPeople([{ authorKey: "a" }, { authorKey: "a" }, { authorKey: "b" }]), 2);
  assert.equal(countPeople([{ authorKey: null }, { authorKey: null }, { authorKey: "a" }]), 3);
});
