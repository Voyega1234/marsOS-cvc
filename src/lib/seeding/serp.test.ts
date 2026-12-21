import { test } from "node:test";
import assert from "node:assert/strict";
import { readSerpResponse, serpTask } from "./serp";
import { SEARCH_MAX_USD } from "./types";

const org = { type: "organic", rank_group: 1, url: "https://pantip.com/topic/1" };

test("20000 keeps only organic rows and the billed cost", () => {
  const r = readSerpResponse({
    cost: 0.0123,
    tasks: [{ status_code: 20000, result: [{ items: [org, { type: "paid" }, { type: "people_also_ask" }, null as never] }] }],
  });
  assert.equal(r.ok, true);
  if (r.ok) {
    assert.equal(r.items.length, 1);
    assert.equal(r.costUsd, 0.0123);
  }
});

test("20000 without a cost falls back to the highest price", () => {
  const r = readSerpResponse({ tasks: [{ status_code: 20000, result: [{ items: [org] }] }] });
  assert.equal(r.ok, true);
  assert.equal(r.costUsd, SEARCH_MAX_USD);
});

test("20000 with a null result is an empty success", () => {
  const r = readSerpResponse({ cost: 0.01, tasks: [{ status_code: 20000, result: null }] });
  assert.deepEqual(r, { ok: true, items: [], costUsd: 0.01 });
});

test("40102 (no results) is an empty success, billed as reported", () => {
  assert.deepEqual(readSerpResponse({ cost: 0.002, tasks: [{ status_code: 40102 }] }), { ok: true, items: [], costUsd: 0.002 });
  assert.deepEqual(readSerpResponse({ tasks: [{ status_code: 40102 }] }), { ok: true, items: [], costUsd: 0 });
});

test("a task error fails with its message and the billed cost", () => {
  const r = readSerpResponse({ cost: 0.005, tasks: [{ status_code: 40501, status_message: "Invalid Field" }] });
  assert.deepEqual(r, { ok: false, error: "Invalid Field", costUsd: 0.005 });
});

test("empty or missing tasks fail without throwing", () => {
  for (const resp of [{ tasks: [] }, {}, { tasks: undefined }]) {
    const r = readSerpResponse(resp);
    assert.equal(r.ok, false);
    assert.equal(r.costUsd, 0);
  }
});

test("the paid call asks for real addresses, not google.com/goto links", () => {
  assert.deepEqual(serpTask({ keyword: "k", language: "th", depth: 50 }), {
    keyword: "k",
    location_code: 2764,
    language_code: "th",
    depth: 50,
    resolve_goto_urls: true,
  });
});
