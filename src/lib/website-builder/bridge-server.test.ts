/** Run: npx tsx src/lib/website-builder/bridge-server.test.ts */
import test from "node:test";
import assert from "node:assert/strict";
import { BridgeError } from "./bridge/client";
import {
  assertCorePath, bridgePathFromUrl, coreFetchWith, makeBridgeFetch, mediaPathFromUrl, resolveConnectionAuth, scrubBridgeError,
  type ConnectionRow, type WpFetchFn,
} from "./bridge-server";
import { WbError } from "./util";

const SITE = "https://client.example/";
const PASSWORD = "AbCd EfGh 1234 Zq9X Secret";
const AUTH_B64 = Buffer.from(`admin:${PASSWORD.replace(/\s+/g, "")}`).toString("base64");

interface Seen { auth: unknown; path: string; init: Record<string, unknown> }
function fakeWp(status = 200, body = "{}"): { fn: WpFetchFn; seen: Seen[] } {
  const seen: Seen[] = [];
  const fn: WpFetchFn = async (auth, path, init) => {
    seen.push({ auth, path, init: { ...(init ?? {}) } });
    return new Response(body, { status, headers: { "Content-Type": "application/json" } });
  };
  return { fn, seen };
}

const row = (over: Partial<ConnectionRow> = {}): ConnectionRow => ({ id: "c1", siteUrl: "https://client.example", username: "admin", status: "CONNECTED", appPasswordEnc: "enc", ...over });

test("adapter passes a correct bridge URL through wbWpFetch with the path under /wp-json", async () => {
  const w = fakeWp(200, '{"ok":true}');
  const f = makeBridgeFetch(SITE, { username: "admin", appPassword: PASSWORD }, w.fn);
  const res = await f("https://client.example/wp-json/marsos-bridge/v1/import", {
    method: "POST", headers: { Authorization: "Basic zzz", "Idempotency-Key": "k1", "Content-Type": "application/json" }, body: "{}", timeoutMs: 30_000,
  });
  assert.equal(res.status, 200);
  assert.equal(w.seen.length, 1);
  assert.equal(w.seen[0]!.path, "/marsos-bridge/v1/import");
  assert.equal(w.seen[0]!.init.method, "POST");
  assert.equal(w.seen[0]!.init.timeoutMs, 30_000);
  const h = w.seen[0]!.init.headers as Headers;
  assert.equal(h.get("Idempotency-Key"), "k1");
  assert.equal(h.get("Authorization"), null); // wbWpFetch adds its own
});

test("adapter refuses a URL outside the bridge prefix and another host", async () => {
  const w = fakeWp();
  const f = makeBridgeFetch(SITE, { username: "admin", appPassword: PASSWORD }, w.fn);
  for (const url of [
    "https://client.example/wp-json/wp/v2/media",
    "https://client.example/wp-json/marsos-bridge/v1", // no trailing route slash
    "https://evil.example/wp-json/marsos-bridge/v1/import",
    "https://client.example.evil.example/wp-json/marsos-bridge/v1/import",
    "http://client.example/wp-json/marsos-bridge/v1/import",
    "https://client.example/wp-json/marsos-bridge/v1/../../wp/v2/users",
    "https://client.example/wp-json/marsos-bridge/v1/%2e%2e/x",
    "https://client.example/wp-json/marsos-bridge/v1/https://evil.example/",
  ]) {
    await assert.rejects(() => f(url, { method: "GET" }), (e: unknown) => e instanceof WbError && e.status === 400, url);
  }
  assert.equal(w.seen.length, 0);
});

test("bridgePathFromUrl keeps a query string", () => {
  assert.equal(bridgePathFromUrl("https://client.example", "https://client.example/wp-json/marsos-bridge/v1/import/abc?x=1"), "/marsos-bridge/v1/import/abc?x=1");
});

test("assertCorePath: only /wp-json/wp/v2/users/me and below", () => {
  assert.equal(assertCorePath("/wp-json/wp/v2/users/me"), "/wp/v2/users/me");
  assert.equal(assertCorePath("/wp-json/wp/v2/users/me?context=edit"), "/wp/v2/users/me?context=edit");
  assert.equal(assertCorePath("/wp-json/wp/v2/users/me/application-passwords/introspect"), "/wp/v2/users/me/application-passwords/introspect");
  assert.equal(assertCorePath("/wp-json/wp/v2/users/me/application-passwords/0d6a1b2c-1111-2222-3333-444455556666"), "/wp/v2/users/me/application-passwords/0d6a1b2c-1111-2222-3333-444455556666");
  for (const bad of [
    "/wp-json/wp/v2/users",
    "/wp-json/wp/v2/users/meow",
    "/wp-json/wp/v2/users/1",
    "/wp-json/wp/v2/media",
    "/wp-json/marsos-bridge/v1/import",
    "/wp-json/wp/v2/users/me/../../posts",
    "/wp-json/wp/v2/users/me/%2e%2e/posts",
    "/wp-json/wp/v2/users/me?x=https://evil",
    "/wp/v2/users/me",
    "https://evil.example/wp-json/wp/v2/users/me",
    "",
  ]) {
    assert.throws(() => assertCorePath(bad), (e: unknown) => e instanceof WbError && e.status === 400, bad);
  }
});

test("coreFetchWith: guards, reads the body (capped, JSON or null) and only allows GET/DELETE", async () => {
  const auth = { siteUrl: "https://client.example", username: "admin", appPassword: PASSWORD };
  const w = fakeWp(200, '{"id":7}');
  const r = await coreFetchWith(auth, "/wp-json/wp/v2/users/me", { method: "DELETE", timeoutMs: 5000 }, w.fn);
  assert.deepEqual(r, { status: 200, body: { id: 7 } });
  assert.equal(w.seen[0]!.path, "/wp/v2/users/me");
  assert.equal(w.seen[0]!.init.method, "DELETE");
  const w2 = fakeWp(401, "<html>nope</html>");
  assert.deepEqual(await coreFetchWith(auth, "/wp-json/wp/v2/users/me", undefined, w2.fn), { status: 401, body: null });
  await assert.rejects(() => coreFetchWith(auth, "/wp-json/wp/v2/posts", undefined, w.fn), (e: unknown) => e instanceof WbError);
  await assert.rejects(() => coreFetchWith(auth, "/wp-json/wp/v2/users/me", { method: "POST" as never }, w.fn), (e: unknown) => e instanceof WbError);
  const big = fakeWp(200, "x".repeat(256 * 1024 + 1));
  await assert.rejects(() => coreFetchWith(auth, "/wp-json/wp/v2/users/me", undefined, big.fn), (e: unknown) => e instanceof WbError);
});

test("resolveConnectionAuth: 404 when missing, 409 when revoked / no password / undecryptable, ok otherwise", () => {
  const dec = (s: string) => (s === "bad" ? (() => { throw new Error("x"); })() : "pw");
  assert.throws(() => resolveConnectionAuth(null, dec), (e: unknown) => e instanceof WbError && e.status === 404);
  assert.throws(() => resolveConnectionAuth(row({ status: "REVOKED" }), dec), (e: unknown) => e instanceof WbError && e.status === 409);
  assert.throws(() => resolveConnectionAuth(row({ appPasswordEnc: "" }), dec), (e: unknown) => e instanceof WbError && e.status === 409);
  assert.throws(() => resolveConnectionAuth(row({ appPasswordEnc: "bad" }), dec), (e: unknown) => e instanceof WbError && e.status === 409);
  assert.deepEqual(resolveConnectionAuth(row(), dec), { siteUrl: "https://client.example", username: "admin", appPassword: "pw" });
});

test("scrubBridgeError: no secret, no details, no header value leaks from a crafted error", () => {
  const crafted = new BridgeError(
    "E_DRIFT",
    `Authorization: Basic ${AUTH_B64} user admin password ${PASSWORD} Idempotency-Key: key-secret-123`,
    409,
    { password: PASSWORD, header: `Basic ${AUTH_B64}`, key: "key-secret-123" },
  );
  const out = scrubBridgeError(crafted);
  const text = JSON.stringify(out);
  for (const secret of [PASSWORD, PASSWORD.replace(/\s+/g, ""), AUTH_B64, "key-secret-123", "Authorization", "admin", "password"]) {
    assert.ok(!text.includes(secret), `leaked ${secret}`);
  }
  assert.equal(out.code, "E_DRIFT");
  assert.equal(out.status, 409);
  assert.equal(out.network, false);
  assert.equal(out.retryAfterMs, null);
  assert.deepEqual(Object.keys(out).sort(), ["code", "message", "network", "retryAfterMs", "status"]);
});

test("scrubBridgeError: odd code is replaced, 429 keeps retryAfterMs, network and WbError and unknown are summarised", () => {
  assert.equal(scrubBridgeError(new BridgeError("bad code with secret " + PASSWORD, "m", 500)).code, "E_UNKNOWN");
  const rl = scrubBridgeError(new BridgeError("E_RATE_LIMIT", "x", 429, undefined, { retryAfterMs: 60_000 }));
  assert.equal(rl.retryAfterMs, 60_000);
  assert.equal(rl.status, 429);
  const net = scrubBridgeError(new BridgeError("E_NETWORK", `Network error: ${PASSWORD}`, 0, undefined, { network: true }));
  assert.equal(net.network, true);
  assert.equal(net.status, null);
  assert.ok(!JSON.stringify(net).includes(PASSWORD));
  const wb = scrubBridgeError(new WbError(`เชื่อมต่อเว็บไม่ได้ (${PASSWORD})`, 502));
  assert.equal(wb.network, true);
  assert.ok(!JSON.stringify(wb).includes(PASSWORD));
  const unk = scrubBridgeError(new Error(PASSWORD));
  assert.equal(unk.code, "E_UNKNOWN");
  assert.ok(!JSON.stringify(unk).includes(PASSWORD));
  assert.equal(scrubBridgeError("string").code, "E_UNKNOWN");
});

test("adapter lets the two media upload calls through, POST only, and nothing near them", async () => {
  const w = fakeWp(201, '{"id":7}');
  const f = makeBridgeFetch(SITE, { username: "admin", appPassword: PASSWORD }, w.fn);
  await f("https://client.example/wp-json/wp/v2/media", { method: "POST", headers: { Authorization: "Basic zzz", "Content-Type": "image/png" }, body: "x" });
  await f("https://client.example/wp-json/wp/v2/media/7", { method: "POST", body: "{}" });
  assert.deepEqual(w.seen.map((s) => s.path), ["/wp/v2/media", "/wp/v2/media/7"]);
  assert.equal((w.seen[0]!.init.headers as Headers).get("Authorization"), null);
  for (const [url, method] of [
    ["https://client.example/wp-json/wp/v2/media", "GET"],
    ["https://client.example/wp-json/wp/v2/media/7", "DELETE"],
    ["https://client.example/wp-json/wp/v2/media/7?force=true", "POST"],
    ["https://client.example/wp-json/wp/v2/media/7/post-process", "POST"],
    ["https://client.example/wp-json/wp/v2/media/../users", "POST"],
    ["https://client.example/wp-json/wp/v2/mediax", "POST"],
    ["https://client.example/wp-json/wp/v2/users", "POST"],
    ["https://evil.example/wp-json/wp/v2/media", "POST"],
  ] as const) {
    assert.equal(mediaPathFromUrl(SITE, url, method), null, `${method} ${url}`);
    await assert.rejects(() => f(url, { method }), (e: unknown) => e instanceof WbError && e.status === 400, `${method} ${url}`);
  }
  assert.equal(w.seen.length, 2);
});
