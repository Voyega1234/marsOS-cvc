/** Run: npx tsx src/lib/website-builder/bridge/client.test.ts */
import test from "node:test";
import assert from "node:assert/strict";
import { EXAMPLE_TREE } from "../tree/fixtures/example-tree";
import { compileSite } from "../elementor/site";
import { partRequestBody, planParts } from "../elementor/package";
import { EXAMPLE_ASSETS, EXAMPLE_CAPS, EXAMPLE_DESIGN_SYSTEM, EXAMPLE_LINKS } from "../elementor/fixtures";
import type { SiteInput, SitePackage } from "../elementor/site-types";
import { BridgeError, createBridgeClient, mapCapabilities, packageParts } from "./client";
import { readCapped } from "../net";
import { WbError } from "../util";
import type { BridgeClientOptions, PackageForPush } from "./client-types";

const PASSWORD = "AbCd EfGh 1234 Zq9X Secret";
const PASSWORD_COMPACT = PASSWORD.replace(/\s+/g, "");
const AUTH = `Basic ${Buffer.from(`admin:${PASSWORD_COMPACT}`).toString("base64")}`;
const JOB = "9c1e0d4f3a7b4c2e8d5f6a1b2c3d4e5f";

function pkg(): PackageForPush & { raw: Extract<SitePackage, { ok: true }> } {
  const input: SiteInput = {
    projectId: "proj1", packageId: "pkg1", deploymentId: "dep1", compilerVersion: "test",
    target: { siteUrl: "https://client.example", mode: "final" },
    pages: [{ doc: EXAMPLE_TREE }],
    designSystem: EXAMPLE_DESIGN_SYSTEM,
    assets: EXAMPLE_ASSETS, assetFiles: [], links: EXAMPLE_LINKS, caps: EXAMPLE_CAPS,
    designMd: "# test\n", frontPage: "cm4home0001",
  };
  const p = compileSite(input);
  assert.equal(p.ok, true, JSON.stringify(p.issues));
  if (!p.ok) throw new Error("unreachable");
  return Object.assign({ manifest: p.manifest, files: p.files }, { raw: p });
}

interface Call { method: string; url: string; headers: Record<string, string>; body: unknown; rawBody: unknown }
type Responder = (call: Call, n: number) => Response | Promise<Response> | undefined;

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });

/** A fake of the plugin that accepts the happy sequence; `over` can answer first. */
function harness(over?: Responder, terminal: { state: string; error: unknown; report: unknown } = { state: "done", error: null, report: { pages: [{ marsosPageId: "cm4home0001", wpId: 41, action: "created", url: "https://client.example/home/" }] } }, stepsBeforeEnd = 2) {
  const calls: Call[] = [];
  const sleeps: number[] = [];
  let steps = 0;
  let cancelled = false;
  const fetchImpl = async (url: string, init?: RequestInit): Promise<Response> => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const rawBody = init?.body;
    let body: unknown = rawBody;
    if (typeof rawBody === "string") { try { body = JSON.parse(rawBody); } catch { body = rawBody; } }
    const call: Call = { method: String(init?.method ?? "GET"), url, headers, body, rawBody };
    calls.push(call);
    const custom = over?.(call, calls.length);
    if (custom) return custom;
    const path = url.replace("http://127.0.0.1:9400", "");
    const b = (call.body ?? {}) as Record<string, unknown>;
    if (path.endsWith("/status")) return json(200, { bridgeVersion: "0.2.0", api: 1 });
    if (path.endsWith("/validate-package")) return json(200, { ok: true, errors: [], warnings: [], plan: { create: 1, update: 0 } });
    if (path.endsWith("/import") && call.method === "POST") {
      switch (b.action) {
        case "begin": return json(201, { jobId: JOB, state: "receiving", maxPartBytes: 1048576 });
        case "part": return json(200, { received: [b.path], missing: [] });
        case "commit": return json(202, { state: "validating" });
        case "cancel": cancelled = true; return json(202, { state: "cancelled" });
        case "step": steps += 1; return json(200, { state: steps >= stepsBeforeEnd ? terminal.state : "applying", progress: { done: steps, total: stepsBeforeEnd }, unit: "page:cm4home0001" });
      }
    }
    if (path.endsWith(`/import/${JOB}`)) {
      if (cancelled) return json(200, { jobId: JOB, kind: "import", state: "cancelled", error: null, report: null });
      return json(200, { jobId: JOB, kind: "import", state: steps >= stepsBeforeEnd ? terminal.state : "applying", error: steps >= stepsBeforeEnd ? terminal.error : null, report: steps >= stepsBeforeEnd ? terminal.report : null });
    }
    return json(404, { code: "E_NOT_FOUND", message: "no route", details: {} });
  };
  let t = 0;
  const keys: string[] = [];
  let k = 0;
  const opts: BridgeClientOptions = {
    baseUrl: "http://127.0.0.1:9400/", username: "admin", appPassword: PASSWORD, fetchImpl,
    sleep: async (ms) => { sleeps.push(ms); t += ms; },
    now: () => (t += 1),
    newKey: () => { const key = `key-${++k}`; keys.push(key); return key; },
    maxRequestsPerMinute: 100000,
  };
  return { calls, sleeps, keys, opts, client: () => createBridgeClient(opts) };
}

const actionOf = (c: Call) => (c.body as { action?: string } | null)?.action;

test("happy sequence: begin, every part, commit, step until done, then GET job; bodies match the package", async () => {
  const p = pkg();
  const h = harness();
  const progress: string[] = [];
  const res = await h.client().importPackage(p, { mode: "final", onProgress: (e) => progress.push(e.phase) });
  assert.equal(res.ok, true);
  assert.equal(res.state, "done");
  assert.equal(res.jobId, JOB);
  assert.deepEqual(res.steps, ["applying", "done"]);
  assert.equal(res.report?.pages?.[0]?.wpId, 41);
  assert.equal(res.error, null);

  const plan = planParts(p.files as never, { maxPartBytes: 1048576, maxParts: 1000 });
  assert.equal(plan.ok, true);
  if (!plan.ok) return;
  const actions = h.calls.map((c) => (c.method === "GET" ? "GET job" : actionOf(c)));
  assert.deepEqual(actions, ["begin", ...plan.parts.map(() => "part"), "commit", "step", "step", "GET job"]);

  const begin = h.calls[0]!;
  assert.equal(begin.url, "http://127.0.0.1:9400/wp-json/marsos-bridge/v1/import");
  assert.deepEqual(begin.body, { action: "begin", manifest: p.manifest, mode: "final", force: false });
  plan.parts.forEach((part, i) => assert.deepEqual(h.calls[1 + i]!.body, partRequestBody(JOB, part)));
  assert.deepEqual(h.calls[1 + plan.parts.length]!.body, { action: "commit", jobId: JOB });
  assert.deepEqual(h.calls[2 + plan.parts.length]!.body, { action: "step", jobId: JOB });
  assert.ok(h.calls[h.calls.length - 1]!.url.endsWith(`/import/${JOB}`));

  // Auth on every call; a distinct Idempotency-Key per POST and none on GET.
  for (const c of h.calls) assert.equal(c.headers.Authorization, AUTH);
  const postKeys = h.calls.filter((c) => c.method === "POST").map((c) => c.headers["Idempotency-Key"]);
  assert.ok(postKeys.every((k) => typeof k === "string" && k.length > 0));
  assert.equal(new Set(postKeys).size, postKeys.length);
  assert.equal(h.calls[h.calls.length - 1]!.headers["Idempotency-Key"], undefined);
  assert.deepEqual(progress.filter((x, i, a) => a.indexOf(x) === i), ["begin", "parts", "commit", "steps", "finished"]);
});

test("429 then success: waits as Retry-After says and reuses the Idempotency-Key", async () => {
  const h = harness((c, n) => (actionOf(c) === "begin" && n === 1 ? json(429, { code: "E_RATE_LIMIT", message: "slow down", details: {} }, { "Retry-After": "7" }) : undefined));
  const res = await h.client().importPackage(pkg(), { mode: "final" });
  assert.equal(res.ok, true);
  const begins = h.calls.filter((c) => actionOf(c) === "begin");
  assert.equal(begins.length, 2);
  assert.equal(begins[0]!.headers["Idempotency-Key"], begins[1]!.headers["Idempotency-Key"]);
  assert.equal(begins[0]!.rawBody, begins[1]!.rawBody);
  assert.deepEqual(h.sleeps, [7000]);
  // The next logical request gets a new key.
  const firstPart = h.calls.find((c) => actionOf(c) === "part")!;
  assert.notEqual(firstPart.headers["Idempotency-Key"], begins[0]!.headers["Idempotency-Key"]);
});

test("a 4xx is never retried and becomes a typed error", async () => {
  const h = harness((c) => (actionOf(c) === "begin" ? json(409, { code: "E_JOB_ACTIVE", message: "another job runs", details: { jobId: "x" } }) : undefined));
  await assert.rejects(
    () => h.client().importPackage(pkg(), { mode: "final" }),
    (e: unknown) => e instanceof BridgeError && e.code === "E_JOB_ACTIVE" && e.status === 409 && e.message === "another job runs" && (e.details as { jobId: string }).jobId === "x",
  );
  assert.equal(h.calls.length, 1);
  assert.deepEqual(h.sleeps, []);
});

test("5xx and network errors are retried a bounded number of times with the same key", async () => {
  const h = harness((c) => (c.url.endsWith("/validate-package") ? json(500, { code: "E_INTERNAL", message: "boom", details: {} }) : undefined));
  await assert.rejects(() => h.client().validatePackage(pkg()), (e: unknown) => e instanceof BridgeError && e.code === "E_INTERNAL" && e.status === 500);
  assert.equal(h.calls.length, 3); // first attempt + 2 retries
  assert.equal(new Set(h.calls.map((c) => c.headers["Idempotency-Key"])).size, 1);

  let n = 0;
  const h2 = harness((c) => { if (c.url.endsWith("/status") && ++n < 3) throw new TypeError("fetch failed"); return undefined; });
  const st = await h2.client().status();
  assert.equal(st.api, 1);
  assert.equal(h2.calls.length, 3);

  const h3 = harness(() => { throw new TypeError("fetch failed"); });
  await assert.rejects(() => h3.client().status(), (e: unknown) => e instanceof BridgeError && e.code === "E_NETWORK" && e.status === 0);
  assert.equal(h3.calls.length, 3);
});

test("a job ending rolled_back or failed is returned as a failure with the plugin's error", async () => {
  for (const state of ["rolled_back", "failed"]) {
    const error = { code: "E_VERIFY_FAILED", message: "element dropped", details: { path: "pages/cm4home0001.json" } };
    const h = harness(undefined, { state, error, report: { pages: [] } });
    const res = await h.client().importPackage(pkg(), { mode: "final" });
    assert.equal(res.ok, false);
    assert.equal(res.state, state);
    assert.equal(res.error?.code, "E_VERIFY_FAILED");
    assert.equal(res.error?.message, "element dropped");
    assert.deepEqual(res.error?.details, { path: "pages/cm4home0001.json" });
    assert.ok(res.report);
  }
});

test("a failed part cancels the job it started and rethrows", async () => {
  const h = harness((c) => (actionOf(c) === "part" ? json(422, { code: "E_PART_HASH", message: "hash differs", details: {} }) : undefined));
  await assert.rejects(() => h.client().importPackage(pkg(), { mode: "final" }), (e: unknown) => e instanceof BridgeError && e.code === "E_PART_HASH");
  assert.deepEqual(h.calls.map(actionOf), ["begin", "part", "cancel"]);
});

test("abort through the signal sends cancel and returns E_ABORTED", async () => {
  const ac = new AbortController();
  const h = harness();
  const res = await h.client().importPackage(pkg(), {
    mode: "final", signal: ac.signal,
    onProgress: (e) => { if (e.phase === "parts") ac.abort(); },
  });
  assert.equal(res.ok, false);
  assert.equal(res.error?.code, "E_ABORTED");
  assert.equal(res.state, "cancelled");
  const acts = h.calls.map((c) => (c.method === "GET" ? "GET job" : actionOf(c)));
  assert.equal(acts.filter((a) => a === "cancel").length, 1);
  assert.equal(acts.includes("commit"), false);
  const cancel = h.calls.find((c) => actionOf(c) === "cancel")!;
  assert.deepEqual(cancel.body, { action: "cancel", jobId: JOB });
  assert.ok(cancel.headers["Idempotency-Key"]);
});

test("no secret reaches thrown errors, results or progress, even when the plugin or fetch echoes it", async () => {
  const h = harness((c) => {
    if (c.url.endsWith("/status")) throw new TypeError(`connect failed with ${c.headers.Authorization} and ${PASSWORD} and ${PASSWORD_COMPACT}`);
    if (c.url.endsWith("/capabilities")) return json(403, { code: "E_FORBIDDEN", message: `user ${PASSWORD_COMPACT} lacks rights`, details: { echo: AUTH, list: [PASSWORD] } });
    return undefined;
  });
  const client = h.client();
  const seen: string[] = [];
  for (const fn of [() => client.status(), () => client.capabilities()]) {
    try { await fn(); assert.fail("must throw"); } catch (e) {
      assert.ok(e instanceof BridgeError);
      seen.push(String(e.message), e.stack ?? "", JSON.stringify({ ...e, message: e.message }), JSON.stringify(e.toInfo()), String(e));
    }
  }
  const events: unknown[] = [];
  const res = await client.importPackage(pkg(), { mode: "final", onProgress: (e) => events.push(e) });
  seen.push(JSON.stringify(res), JSON.stringify(events));
  const b64 = AUTH.slice("Basic ".length);
  for (const text of seen) {
    for (const s of [PASSWORD, PASSWORD_COMPACT, b64, "Basic "]) assert.equal(text.includes(s), false, `leaked ${s.slice(0, 6)}… in ${text.slice(0, 120)}`);
  }
});

test("mapCapabilities maps a captured /capabilities response", () => {
  const sample = JSON.parse(`{"bridge":{"version":"0.1.0","api":1,"supported":true},"wp":{"version":"7.1.5","multisite":false,"https":false,"environment":"local","locale":"en_US","blogPublic":true,"permalinks":"\\/%postname%\\/"},"php":{"version":"8.3.36","maxExecutionTime":0,"memoryLimit":"256M","postMaxSize":"2000M","uploadMaxFilesize":"2000M"},"elementor":{"active":true,"version":"4.4.2","tested":true,"features":{"container":true,"nested-elements":true},"kitId":4,"cssPrintMethod":"external","widgets":["heading","text-editor","image","button","icon","icon-box","image-box","icon-list","divider","spacer","nested-accordion","testimonial","counter","video","google_maps","social-icons","shortcode","wp-widget-nav_menu"]},"elementorPro":{"active":false,"version":null,"licenseActive":null},"theme":{"stylesheet":"hello-elementor","template":"hello-elementor","version":"3.5.2"},"yoast":{"active":true,"version":"28.9"},"formPlugins":{"contact-form-7":false,"wpforms":false,"fluentform":false},"cachePlugins":[],"user":{"id":1,"manageOptions":true,"unfilteredHtml":true},"limits":{"maxPartBytes":1048576,"maxParts":200,"maxPackageBytes":50331648,"maxPages":100,"stepBudgetMs":15000,"rateLimitPerMinute":60}}`);
  const caps = mapCapabilities(sample);
  assert.deepEqual(caps, { ...EXAMPLE_CAPS, wp: { ...EXAMPLE_CAPS.wp, version: "7.1.5", https: false, environment: "local", locale: "en_US" }, php: { ...EXAMPLE_CAPS.php, version: "8.3.36", maxExecutionTime: 0, postMaxSize: "2000M", uploadMaxFilesize: "2000M" }, elementor: { ...EXAMPLE_CAPS.elementor, kitId: 4 }, user: { id: 1, manageOptions: true, unfilteredHtml: true } });
  assert.throws(() => mapCapabilities({ nope: true }), (e: unknown) => e instanceof BridgeError && e.code === "E_CAPABILITIES");
  assert.throws(() => mapCapabilities(null), BridgeError);
});

test("capabilities() goes through GET /capabilities", async () => {
  const h = harness((c) => (c.url.endsWith("/capabilities") ? json(200, EXAMPLE_CAPS) : undefined));
  assert.deepEqual(await h.client().capabilities(), EXAMPLE_CAPS);
  assert.equal(h.calls[0]!.method, "GET");
});

test("validatePackage sends manifest, parsed json files and the asset rows", async () => {
  const p = pkg();
  const h = harness();
  const r = await h.client().validatePackage(p);
  assert.equal(r.ok, true);
  const body = h.calls[0]!.body as { manifest: unknown; files: Record<string, unknown>; assets: unknown[] };
  assert.deepEqual(body.manifest, p.manifest);
  assert.ok("pages/cm4home0001.json" in body.files);
  assert.equal("DESIGN.md" in body.files, false);
  assert.deepEqual(body.assets, []);
  assert.ok(h.calls[0]!.url.endsWith("/validate-package"));
});

test("uploadAsset posts the bytes to core media with the right headers, then sets alt", async () => {
  const h = harness((c) => {
    if (c.url.endsWith("/wp/v2/media")) return json(201, { id: 77, source_url: "http://127.0.0.1:9400/a.png" });
    if (c.url.endsWith("/wp/v2/media/77")) return json(200, { id: 77, source_url: "http://127.0.0.1:9400/a.png" });
    return undefined;
  });
  const bytes = new Uint8Array([1, 2, 3, 4]);
  const up = await h.client().uploadAsset({ bytes, filename: "my pic/..png", mime: "image/png", alt: "alt text" });
  assert.equal(up.attachmentId, 77);
  assert.match(up.sha256, /^sha256:[0-9a-f]{64}$/);
  const [first, second] = h.calls;
  assert.equal(first!.headers["Content-Type"], "image/png");
  assert.equal(first!.headers["Content-Disposition"], "attachment; filename=my_pic_..png");
  assert.equal(first!.headers["Idempotency-Key"], undefined);
  assert.deepEqual(second!.body, { alt_text: "alt text" });
});

test("getJob and cancel use the bodies of BRIDGE_API §3", async () => {
  const h = harness();
  const client = h.client();
  const job = await client.getJob(JOB);
  assert.equal(job.jobId, JOB);
  await client.cancel(JOB);
  const bodies = h.calls.filter((c) => c.method === "POST").map((c) => c.body);
  assert.deepEqual(bodies, [{ action: "cancel", jobId: JOB }]);
});

const ROLLED_BACK = { jobId: JOB, state: "rolled_back", rolledBackAt: "2026-11-29T08:00:00Z", forced: false, restored: { pages: [41, 42], createdPagesTrashed: [43], kit: true, options: true, attachments: 1 } };

test("rollback is one POST /rollback with importJobId and force, and maps the answer", async () => {
  const h = harness((c) => (c.url.endsWith("/rollback") ? json(200, ROLLED_BACK) : undefined));
  const client = h.client();
  const rb = await client.rollback({ importJobId: JOB, force: true });
  assert.deepEqual(rb, ROLLED_BACK);
  const again = await client.rollback({ importJobId: JOB });
  assert.deepEqual(again, ROLLED_BACK);
  const posts = h.calls.filter((c) => c.method === "POST");
  assert.deepEqual(posts.map((c) => c.body), [{ importJobId: JOB, force: true }, { importJobId: JOB, force: false }]);
  assert.ok(posts.every((c) => c.url.endsWith("/wp-json/marsos-bridge/v1/rollback")));
  assert.equal(posts[0]!.headers["Idempotency-Key"], "key-1");
  assert.equal(posts[1]!.headers["Idempotency-Key"], "key-2");
});

test("rollback refusals keep the plugin's code, status and details; the password never appears", async () => {
  for (const [code, status] of [["E_ROLLBACK_SUPERSEDED", 409], ["E_ROLLBACK_DRIFT", 409], ["E_SNAPSHOT_EXPIRED", 410], ["E_SNAPSHOT_MISSING", 410]] as const) {
    const h = harness((c) => (c.url.endsWith("/rollback") ? json(status, { code, message: `refused ${PASSWORD_COMPACT}`, details: { newerJobId: JOB } }) : undefined));
    await assert.rejects(h.client().rollback({ importJobId: JOB }), (e: unknown) => {
      assert.ok(e instanceof BridgeError);
      assert.equal(e.code, code);
      assert.equal(e.status, status);
      assert.ok(!e.message.includes(PASSWORD_COMPACT));
      assert.deepEqual(e.details, { newerJobId: JOB });
      return true;
    });
    assert.equal(h.calls.length, 1, "a 4xx is not retried");
  }
});

test("rollback rejects an answer that is not a rolled_back job", async () => {
  const h = harness((c) => (c.url.endsWith("/rollback") ? json(200, { jobId: JOB, state: "snapshotting" }) : undefined));
  await assert.rejects(h.client().rollback({ importJobId: JOB }), (e: unknown) => e instanceof BridgeError && e.code === "E_BAD_RESPONSE");
});

const DISCONNECTED = {
  disconnected: true, appPasswordUuid: "uuid-1", userId: 3,
  removed: { jobs: 4, snapshots: 9, stagedParts: 12, options: ["marsos_bridge_settings", "marsos_bridge_lock"], transients: 6, bookkeepingMeta: { requested: false, pages: 0, attachments: 0 } },
  kept: { managedPages: 2, bookkeepingMeta: true }, deactivated: true, pluginFilesRemoved: false, next: "Delete the plugin in wp-admin.",
};

test("disconnect sends the confirmation (meta flag only when asked), maps the report and does not retry", async () => {
  const h = harness((c) => (c.url.endsWith("/disconnect") ? json(200, DISCONNECTED) : undefined));
  const client = h.client();
  assert.deepEqual(await client.disconnect(), DISCONNECTED);
  const withMeta = { ...DISCONNECTED, removed: { ...DISCONNECTED.removed, bookkeepingMeta: { requested: true, pages: 2, attachments: 1 } }, kept: { managedPages: 2, bookkeepingMeta: false } };
  const h2 = harness((c) => (c.url.endsWith("/disconnect") ? json(200, withMeta) : undefined));
  assert.deepEqual(await h2.client().disconnect({ removeBookkeepingMeta: true }), withMeta);
  assert.deepEqual(h.calls[0]!.body, { confirm: "DISCONNECT" });
  assert.deepEqual(h2.calls[0]!.body, { confirm: "DISCONNECT", removeBookkeepingMeta: true });
  assert.equal(h.calls[0]!.headers["Idempotency-Key"], "key-1");
});

test("disconnect: a lost connection is not retried (the plugin may already be inactive), a 404 afterwards is a BridgeError", async () => {
  let n = 0;
  const net = harness(() => { n += 1; throw new Error("socket hang up"); });
  await assert.rejects(net.client().disconnect(), (e: unknown) => e instanceof BridgeError && e.code === "E_NETWORK");
  assert.equal(n, 1);
  const gone = harness((c) => (c.url.endsWith("/disconnect") ? json(404, { code: "rest_no_route", message: "No route was found matching the URL and request method.", data: { status: 404 } }) : undefined));
  await assert.rejects(gone.client().disconnect(), (e: unknown) => e instanceof BridgeError && e.status === 404 && e.code === "rest_no_route");
  assert.equal(gone.calls.length, 1);
});

test("disconnect refuses while a job runs (E_JOB_ACTIVE) and without confirmation text from the plugin side (E_CONFIRM)", async () => {
  for (const [code, status] of [["E_JOB_ACTIVE", 409], ["E_CONFIRM", 400]] as const) {
    const h = harness((c) => (c.url.endsWith("/disconnect") ? json(status, { code, message: "no", details: {} }) : undefined));
    await assert.rejects(h.client().disconnect(), (e: unknown) => e instanceof BridgeError && e.code === code && e.status === status);
  }
});

const STATUS_020 = {
  bridgeVersion: "0.2.0", api: 1,
  pages: [
    { wpId: 41, marsosPageId: "cm4home0001", status: "publish", state: "unchanged", pushedSha256: "sha256:a", currentSha256: "sha256:a", drift: false, modifiedAt: "2026-11-29T08:00:00Z" },
    { wpId: 42, marsosPageId: "cm4about001", status: "publish", state: "changed", pushedSha256: "sha256:b", currentSha256: "sha256:c", drift: true },
    { wpId: 44, marsosPageId: "cm4new00001", status: "draft", state: "unknown", pushedSha256: null, currentSha256: "sha256:d", drift: false },
  ],
  deletedPages: [{ wpId: 45, marsosPageId: "cm4gone0001", status: null, state: "deleted" }],
  driftSummary: { changed: 1, deleted: 1, unchanged: 1, unknown: 1 },
  kit: { id: 4, pushedSha256: "sha256:k", currentSha256: "sha256:k", state: "unchanged", drift: false },
};

test("drift() reads GET /status per page: unchanged, changed, unknown and deleted; read-only (one GET)", async () => {
  const h = harness((c) => (c.url.endsWith("/status") ? json(200, STATUS_020) : undefined));
  const d = await h.client().drift();
  assert.deepEqual(d.pages.map((p) => [p.marsosPageId, p.state]), [["cm4home0001", "unchanged"], ["cm4about001", "changed"], ["cm4new00001", "unknown"], ["cm4gone0001", "deleted"]]);
  assert.deepEqual(d.summary, { changed: 1, deleted: 1, unchanged: 1, unknown: 1 });
  assert.deepEqual(d.kit, { state: "unchanged" });
  assert.equal(d.anyDrift, true);
  assert.equal(d.pages[0]!.modifiedAt, "2026-11-29T08:00:00Z");
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0]!.method, "GET");
  assert.equal(h.calls[0]!.headers["Idempotency-Key"], undefined);
});

test("drift(): clean site is anyDrift false; a 0.1.0 bridge (only the drift boolean) is understood; kit change counts", async () => {
  const clean = harness((c) => (c.url.endsWith("/status") ? json(200, { bridgeVersion: "0.2.0", api: 1, pages: [STATUS_020.pages[0]], deletedPages: [], kit: STATUS_020.kit }) : undefined));
  assert.equal((await clean.client().drift()).anyDrift, false);
  const old = harness((c) => (c.url.endsWith("/status") ? json(200, { bridgeVersion: "0.1.0", api: 1, pages: [{ wpId: 1, marsosPageId: "a", status: "publish", drift: true }, { wpId: 2, marsosPageId: "b", status: "publish", drift: false }], kit: { id: 4, drift: true } }) : undefined));
  const od = await old.client().drift();
  assert.deepEqual(od.pages.map((p) => p.state), ["changed", "unchanged"]);
  assert.deepEqual(od.kit, { state: "changed" });
  assert.equal(od.anyDrift, true);
  const kitOnly = harness((c) => (c.url.endsWith("/status") ? json(200, { bridgeVersion: "0.2.0", api: 1, pages: [], kit: { id: 4, state: "changed", drift: true } }) : undefined));
  assert.equal((await kitOnly.client().drift()).anyDrift, true);
});

/* ---------- single-step calls (resumable push) ---------- */

test("importBegin: POST /import, caller's Idempotency-Key, body {action, manifest, mode, force}; typed result", async () => {
  const p = pkg();
  const h = harness((c) => (actionOf(c) === "begin" ? json(201, { jobId: JOB, state: "receiving", maxPartBytes: 500000, expect: ["a.json", "b.json"] }) : undefined));
  const r = await h.client().importBegin({ manifest: p.manifest, mode: "preview", force: true }, "caller-key-1");
  assert.deepEqual(r, { jobId: JOB, state: "receiving", maxPartBytes: 500000, expect: ["a.json", "b.json"] });
  assert.equal(h.calls.length, 1);
  const c = h.calls[0]!;
  assert.equal(c.method, "POST");
  assert.equal(c.url, "http://127.0.0.1:9400/wp-json/marsos-bridge/v1/import");
  assert.equal(c.headers["Idempotency-Key"], "caller-key-1");
  assert.deepEqual(c.body, { action: "begin", manifest: p.manifest, mode: "preview", force: true });
  assert.deepEqual(h.keys, []); // newKey() was not used
});

test("importPart: body is partRequestBody(jobId, part), caller's key; returns received/missing", async () => {
  const p = pkg();
  const parts = packageParts(p);
  assert.ok(parts.length > 0);
  const h = harness((c) => (actionOf(c) === "part" ? json(200, { received: ["x"], missing: ["y"] }) : undefined));
  const r = await h.client().importPart(JOB, parts[0]!, "caller-key-2");
  assert.deepEqual(r, { received: ["x"], missing: ["y"] });
  const c = h.calls[0]!;
  assert.equal(c.headers["Idempotency-Key"], "caller-key-2");
  assert.equal(c.url, "http://127.0.0.1:9400/wp-json/marsos-bridge/v1/import");
  assert.deepEqual(c.body, partRequestBody(JOB, parts[0]!));
});

test("importCommit: body {action:'commit', jobId}, caller's key", async () => {
  const h = harness();
  const r = await h.client().importCommit(JOB, "caller-key-3");
  assert.deepEqual(r, { state: "validating" });
  const c = h.calls[0]!;
  assert.equal(c.method, "POST");
  assert.equal(c.headers["Idempotency-Key"], "caller-key-3");
  assert.deepEqual(c.body, { action: "commit", jobId: JOB });
});

test("importStep: body {action:'step', jobId}, caller's key; terminal flag follows the job state", async () => {
  const h = harness(undefined, { state: "done", error: null, report: null }, 2);
  const c1 = h.client();
  const a = await c1.importStep(JOB, "caller-key-4");
  assert.equal(a.state, "applying");
  assert.equal(a.terminal, false);
  assert.deepEqual(a.progress, { done: 1, total: 2 });
  assert.equal(a.unit, "page:cm4home0001");
  assert.equal(a.error, null);
  const b = await c1.importStep(JOB, "caller-key-5");
  assert.equal(b.state, "done");
  assert.equal(b.terminal, true);
  assert.deepEqual(h.calls[0]!.body, { action: "step", jobId: JOB });
  assert.equal(h.calls[0]!.headers["Idempotency-Key"], "caller-key-4");
  assert.equal(h.calls[1]!.headers["Idempotency-Key"], "caller-key-5");
});

test("a retry of a step call reuses the caller's key (5xx then ok)", async () => {
  const h = harness((c, n) => (actionOf(c) === "step" && n === 1 ? json(503, { code: "E_INTERNAL", message: "boom" }) : undefined));
  const r = await h.client().importStep(JOB, "caller-key-6");
  assert.equal(r.state, "applying");
  assert.equal(h.calls.length, 2);
  assert.equal(h.calls[0]!.headers["Idempotency-Key"], "caller-key-6");
  assert.equal(h.calls[1]!.headers["Idempotency-Key"], "caller-key-6");
});

test("maxRateLimitRetries: 0 throws E_RATE_LIMIT with retryAfterMs and does not sleep", async () => {
  const h = harness(() => json(429, { code: "E_RATE_LIMIT", message: "slow down", details: {} }, { "Retry-After": "9" }));
  h.opts.maxRateLimitRetries = 0;
  await assert.rejects(
    () => h.client().importCommit(JOB, "k"),
    (e: unknown) => {
      assert.ok(e instanceof BridgeError);
      assert.equal(e.code, "E_RATE_LIMIT");
      assert.equal(e.status, 429);
      assert.equal(e.retryAfterMs, 9000);
      assert.equal(e.network, false);
      return true;
    },
  );
  assert.deepEqual(h.sleeps, []);
  assert.equal(h.calls.length, 1);
});

test("maxRateLimitRetries: 0 without a Retry-After header gives 60 s", async () => {
  const h = harness(() => json(429, { code: "E_RATE_LIMIT", message: "x" }));
  h.opts.maxRateLimitRetries = 0;
  await assert.rejects(() => h.client().importStep(JOB, "k"), (e: unknown) => e instanceof BridgeError && e.retryAfterMs === 60_000);
});

test("default 429 handling still retries (sleep, same key)", async () => {
  const h = harness((c, n) => (actionOf(c) === "commit" && n === 1 ? json(429, { code: "E_RATE_LIMIT", message: "x" }, { "Retry-After": "3" }) : undefined));
  const r = await h.client().importCommit(JOB, "kk");
  assert.equal(r.state, "validating");
  assert.deepEqual(h.sleeps, [3000]);
  assert.equal(h.calls[0]!.headers["Idempotency-Key"], h.calls[1]!.headers["Idempotency-Key"]);
});

test("BridgeError flags: network failure has network=true and status 0; an HTTP answer has network=false", async () => {
  const h = harness(() => { throw new Error("socket hang up"); });
  h.opts.maxRetries = 0;
  await assert.rejects(() => h.client().importCommit(JOB, "k"), (e: unknown) => e instanceof BridgeError && e.code === "E_NETWORK" && e.network === true && e.status === 0);
  const h2 = harness(() => json(422, { code: "E_SCHEMA", message: "bad", details: { a: 1 } }));
  await assert.rejects(() => h2.client().importCommit(JOB, "k"), (e: unknown) => e instanceof BridgeError && e.network === false && e.status === 422 && e.code === "E_SCHEMA");
});

test("a 4xx WbError from the fetch adapter is not retried and becomes E_BLOCKED", async () => {
  const h = harness(() => { throw new WbError("refused", 400); });
  await assert.rejects(() => h.client().importCommit(JOB, "k"), (e: unknown) => e instanceof BridgeError && e.code === "E_BLOCKED" && e.network === false);
  assert.equal(h.calls.length, 1);
  assert.deepEqual(h.sleeps, []);
});

test("the client passes its per-request time limit to the fetch (step: 30 s)", async () => {
  let seen: unknown;
  const h = harness((c) => { if (actionOf(c) === "step") seen = c; return undefined; });
  const orig = h.opts.fetchImpl;
  const limits: Array<number | undefined> = [];
  h.opts.fetchImpl = (url, init) => { limits.push(init?.timeoutMs); return orig(url, init); };
  await h.client().importStep(JOB, "k");
  assert.ok(seen);
  assert.deepEqual(limits, [30_000]);
});

test("importPackage uses the same parts as packageParts and the same request sequence (keys: one fresh key per request)", async () => {
  const p = pkg();
  const h = harness();
  await h.client().importPackage(p, { mode: "final" });
  const parts = packageParts(p, 1048576);
  const posts = h.calls.filter((c) => c.method === "POST");
  assert.equal(posts.length, 1 + parts.length + 1 + 2);
  parts.forEach((part, i) => assert.deepEqual(posts[1 + i]!.body, partRequestBody(JOB, part)));
  assert.deepEqual(posts.map((c) => c.headers["Idempotency-Key"]), posts.map((_, i) => `key-${i + 1}`));
});

test("packageParts throws E_PACKAGE_LIMITS when a file needs too many chunks", () => {
  const p = pkg();
  assert.throws(() => packageParts(p, 1), (e: unknown) => e instanceof BridgeError && e.code === "E_PACKAGE_LIMITS");
});

test("readCapped: reads a small body; rejects an oversized one (stream) and an oversized one without a stream", async () => {
  assert.equal(await readCapped(new Response("héllo"), 100), "héllo");
  await assert.rejects(() => readCapped(new Response("x".repeat(5000)), 1000), (e: unknown) => e instanceof WbError);
  const noBody = { body: null, text: async () => "y".repeat(2000) } as unknown as Response;
  await assert.rejects(() => readCapped(noBody, 1000), (e: unknown) => e instanceof WbError);
  assert.equal(await readCapped({ body: null, text: async () => "ok" } as unknown as Response, 1000), "ok");
});

test("an oversized bridge answer becomes E_RESPONSE_TOO_LARGE (2 MB cap)", async () => {
  const h = harness(() => new Response("{\"a\":\"" + "x".repeat(2 * 1024 * 1024 + 10) + "\"}", { status: 200, headers: { "Content-Type": "application/json" } }));
  await assert.rejects(() => h.client().status(), (e: unknown) => e instanceof BridgeError && e.code === "E_RESPONSE_TOO_LARGE");
});
