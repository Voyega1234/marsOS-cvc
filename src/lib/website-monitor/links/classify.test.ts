import test from "node:test";
import assert from "node:assert/strict";
import { classify, isNotFound, isTransient } from "./classify";

test("404, 410 and other 4xx are broken, except 401/403/429", () => {
  for (const s of [404, 410, 400, 405, 451]) assert.equal(classify(s, null), "broken", String(s));
  for (const s of [401, 403, 406, 429]) assert.equal(classify(s, null), "blocked", String(s));
});

test("5xx and network failures are broken", () => {
  for (const s of [500, 502, 503, 504, 522]) assert.equal(classify(s, null), "broken", String(s));
  for (const e of ["timeout", "dns", "refused", "reset", "tls", "network", "too_many_redirects"]) assert.equal(classify(null, e), "broken", e);
});

test("2xx, 3xx, bot challenges, private addresses and odd statuses are not reported", () => {
  for (const s of [200, 204, 301, 304]) assert.equal(classify(s, null), "ok", String(s));
  assert.equal(classify(403, "challenge"), "blocked");
  assert.equal(classify(503, "challenge"), "blocked");
  assert.equal(classify(null, "blocked_address"), "blocked");
  assert.equal(classify(999, null), "blocked");
});

test("only 5xx, 408 / 425 and network failures are retried", () => {
  assert.equal(isTransient(503, null), true);
  assert.equal(isTransient(408, null), true);
  assert.equal(isTransient(425, null), true);
  assert.equal(isTransient(400, null), false);
  assert.equal(isTransient(null, "timeout"), true);
  assert.equal(isTransient(404, null), false);
  assert.equal(isTransient(200, null), false);
  assert.equal(isTransient(503, "challenge"), false);
  assert.equal(isTransient(null, "blocked_address"), false);
  assert.equal(isTransient(null, "too_many_redirects"), false);
});

test("isNotFound", () => {
  assert.equal(isNotFound(404), true);
  assert.equal(isNotFound(410), true);
  assert.equal(isNotFound(500), false);
  assert.equal(isNotFound(null), false);
});
