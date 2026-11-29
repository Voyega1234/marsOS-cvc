/** Run: npx tsx src/lib/website-builder/net.test.ts  (no network: only IP literals and bad schemes are used) */
import test from "node:test";
import assert from "node:assert/strict";
import { assertWpUrlAllowed, basicAuthHeader, isLocalDevWpAllowed, wbWpFetch } from "./net";
import { WbError } from "./util";

const env = process.env as Record<string, string | undefined>;
const saved = { NODE_ENV: env.NODE_ENV, WB_ALLOW_LOCAL_WP: env.WB_ALLOW_LOCAL_WP };
function setEnv(nodeEnv: string | undefined, flag: string | undefined) {
  if (nodeEnv === undefined) delete env.NODE_ENV; else env.NODE_ENV = nodeEnv;
  if (flag === undefined) delete env.WB_ALLOW_LOCAL_WP; else env.WB_ALLOW_LOCAL_WP = flag;
}
test.afterEach(() => setEnv(saved.NODE_ENV, saved.WB_ALLOW_LOCAL_WP));

async function rejects(url: string): Promise<string> {
  try {
    await assertWpUrlAllowed(url);
  } catch (e) {
    assert.ok(e instanceof WbError);
    assert.equal(e.status, 400);
    return e.message;
  }
  assert.fail(`expected ${url} to be rejected`);
}

test("isLocalDevWpAllowed needs non-production and the flag", () => {
  setEnv("development", undefined);
  assert.equal(isLocalDevWpAllowed(), false);
  setEnv("development", "1");
  assert.equal(isLocalDevWpAllowed(), true);
  setEnv("development", "0");
  assert.equal(isLocalDevWpAllowed(), false);
  setEnv("production", "1");
  assert.equal(isLocalDevWpAllowed(), false);
  setEnv(undefined, "1");
  assert.equal(isLocalDevWpAllowed(), true);
});

test("flag off: http, credentials, private and loopback addresses are rejected", async () => {
  setEnv("development", undefined);
  await rejects("http://example.com");
  await rejects("http://127.0.0.1:8081");
  await rejects("https://127.0.0.1");
  await rejects("https://localhost");
  await rejects("https://user:pw@example.com");
  await rejects("https://10.0.0.5");
  await rejects("https://192.168.1.10");
  await rejects("https://172.16.0.1");
  await rejects("https://169.254.169.254");
  await rejects("https://100.64.0.1");
  await rejects("https://[::1]");
  await rejects("https://printer.local");
  await rejects("ftp://example.com");
  await rejects("not a url");
});

test("flag on: only 127.0.0.1 and localhost may use http", async () => {
  setEnv("development", "1");
  await assertWpUrlAllowed("http://127.0.0.1:8081");
  await assertWpUrlAllowed("http://localhost:8081");
  await assertWpUrlAllowed("https://127.0.0.1:8443");
  await rejects("http://10.0.0.5");
  await rejects("http://192.168.1.10:8080");
  await rejects("http://example.com");
  await rejects("http://127.0.0.2");
  await rejects("http://user:pw@127.0.0.1:8081");
});

test("flag on but production: no exception", async () => {
  setEnv("production", "1");
  await rejects("http://127.0.0.1:8081");
});

test("basic auth header drops whitespace in the application password", () => {
  const h = basicAuthHeader("admin", "ab cd  ef");
  assert.equal(h, `Basic ${Buffer.from("admin:abcdef").toString("base64")}`);
});

test("wbWpFetch rejects bad paths and never leaks the password in errors", async () => {
  setEnv("development", undefined);
  const conn = { siteUrl: "https://10.0.0.5", username: "admin", appPassword: "super secret pw" };
  await assert.rejects(() => wbWpFetch(conn, "/../x"), (e: unknown) => e instanceof WbError);
  await assert.rejects(() => wbWpFetch(conn, "http://evil"), (e: unknown) => e instanceof WbError);
  await assert.rejects(
    () => wbWpFetch(conn, "/"),
    (e: unknown) => e instanceof WbError && !e.message.includes("supersecretpw") && !e.message.includes("super secret pw"),
  );
});

test("wbWpFetch local-dev exception does not follow redirects", async () => {
  setEnv("development", "1");
  const http = await import("node:http");
  const server = http.createServer((_req, res) => {
    res.statusCode = 302;
    res.setHeader("Location", "http://127.0.0.1:1/elsewhere");
    res.end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    const port = (server.address() as { port: number }).port;
    const res = await wbWpFetch({ siteUrl: `http://127.0.0.1:${port}`, username: "a", appPassword: "b" }, "/");
    assert.equal(res.status, 302); // returned as is, not followed
  } finally {
    server.close();
  }
});
