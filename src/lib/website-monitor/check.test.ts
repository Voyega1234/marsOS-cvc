/** Run: npx tsx --test src/lib/website-monitor/check.test.ts (no network: only IP literals and localhost are used) */
import test from "node:test";
import assert from "node:assert/strict";
import { blockedNote, botChallenge, classifyError, describeHttp, isBlockedAddress, runCheck } from "./check";

test("isBlockedAddress blocks private, loopback, link-local and metadata addresses", () => {
  for (const ip of [
    "10.1.2.3", "127.0.0.1", "169.254.169.254", "172.16.0.1", "172.31.255.255", "192.168.1.1",
    "100.64.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255", "198.18.0.1",
    "::1", "::", "fe80::1", "fc00::1", "fd12::1", "ff02::1", "64:ff9b::1",
    "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:10.0.0.1", "::ffff:169.254.169.254", "[::1]",
    "not-an-ip",
  ]) {
    assert.equal(isBlockedAddress(ip), true, ip);
  }
});

test("isBlockedAddress allows public addresses", () => {
  for (const ip of ["1.1.1.1", "8.8.8.8", "172.32.0.1", "2606:4700:4700::1111", "::ffff:8.8.8.8"]) {
    assert.equal(isBlockedAddress(ip), false, ip);
  }
});

test("classifyError", () => {
  assert.equal(classifyError({ code: "ETIMEDOUT" }).cause, "timeout");
  assert.equal(classifyError({ code: "ENOTFOUND" }).cause, "dns");
  assert.equal(classifyError({ code: "EAI_AGAIN" }).cause, "dns");
  assert.equal(classifyError({ code: "ECONNREFUSED" }).cause, "refused");
  assert.equal(classifyError({ code: "ECONNRESET" }).cause, "reset");
  assert.equal(classifyError({ code: "EPIPE" }).cause, "reset");
  assert.equal(classifyError(new Error("socket hang up")).cause, "reset");
  assert.equal(classifyError({ code: "CERT_HAS_EXPIRED" }).cause, "tls");
  assert.equal(classifyError({ code: "UNABLE_TO_VERIFY_LEAF_SIGNATURE" }).cause, "tls");
  assert.equal(classifyError({ code: "DEPTH_ZERO_SELF_SIGNED_CERT" }).cause, "tls");
  assert.equal(classifyError({ code: "ERR_TLS_CERT_ALTNAME_INVALID" }).cause, "tls");
  assert.equal(classifyError({ code: "EBLOCKED" }).cause, "blocked_target");
  assert.equal(classifyError(new Error("boom")).cause, "unknown");
  assert.ok(classifyError({ code: "ECONNREFUSED" }).detail.length > 0);
});

test("describeHttp", () => {
  assert.equal(describeHttp(522), "HTTP 522 (Cloudflare: Connection Timed Out)");
  assert.equal(describeHttp(521), "HTTP 521 (Cloudflare: Web Server Is Down)");
  assert.equal(describeHttp(404), "HTTP 404 (Not Found)");
  assert.equal(describeHttp(599), "HTTP 599");
});

test("runCheck refuses blocked IP literals and localhost without connecting", async () => {
  for (const url of ["http://127.0.0.1:1/", "http://169.254.169.254/latest/meta-data", "http://[::1]/", "http://localhost/", "http://[::ffff:7f00:1]/"]) {
    const r = await runCheck({ url, timeoutMs: 3000, keyword: null, keywordMode: "present" });
    assert.equal(r.ok, false, url);
    assert.equal(r.cause, "blocked_target", url);
  }
});

test("botChallenge recognises a block page of a bot-protection layer, not a real 403", () => {
  assert.equal(botChallenge(403, { "cf-mitigated": "challenge" }), "Cloudflare bot challenge");
  assert.equal(botChallenge(503, { "cf-mitigated": "Challenge" }), "Cloudflare bot challenge");
  assert.equal(botChallenge(403, { "x-datadome": "protected", "x-dd-b": "1" }), "DataDome bot challenge");
  // A site behind DataDome that answers 403 by itself carries no block marker: still a real failure.
  assert.equal(botChallenge(403, { "x-datadome": "protected" }), null);
  assert.equal(botChallenge(500, { "x-datadome": "protected", "x-dd-b": "1" }), null);
  assert.equal(botChallenge(404, { "cf-mitigated": "challenge" }), null);
  assert.equal(botChallenge(403, {}), null);
  assert.equal(botChallenge(200, { "x-datadome": "protected" }), null);
});

test("blockedNote: a site that answers 401, 403 or 429 refuses the monitor, it is not down", () => {
  // The case that started this rule: Cloudflare answers the monitor a plain 403, with no challenge header.
  assert.equal(blockedNote(403, { server: "cloudflare" }), "Monitor blocked: HTTP 403 (Forbidden), server cloudflare");
  assert.equal(blockedNote(403, {}), "Monitor blocked: HTTP 403 (Forbidden)");
  assert.equal(blockedNote(401, { server: "nginx/1.24.0" }), "Monitor blocked: HTTP 401 (Unauthorized), server nginx/1.24.0");
  assert.equal(blockedNote(429, { server: ["a", "b"] }), "Monitor blocked: HTTP 429 (Too Many Requests), server ab");
  // A recognised challenge keeps its own note.
  assert.equal(blockedNote(403, { "cf-mitigated": "challenge", server: "cloudflare" }), "Cloudflare bot challenge");
  assert.equal(blockedNote(503, { "cf-mitigated": "challenge" }), "Cloudflare bot challenge");
  // The server header comes from the checked site: markup is stripped and the length is capped.
  assert.equal(blockedNote(403, { server: "<b>x</b>&y" }), "Monitor blocked: HTTP 403 (Forbidden), server bx/by");
  assert.equal(blockedNote(403, { server: "s".repeat(200) }), `Monitor blocked: HTTP 403 (Forbidden), server ${"s".repeat(40)}`);
  // Everything else is judged as before: real failures stay failures, a normal page carries no note.
  for (const s of [400, 404, 410, 500, 502, 503, 520, 522]) assert.equal(blockedNote(s, { server: "cloudflare" }), null, `status ${s}`);
  for (const s of [200, 204, 301]) assert.equal(blockedNote(s, { server: "cloudflare" }), null, `status ${s}`);
});
