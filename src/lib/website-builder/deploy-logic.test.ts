import test from "node:test";
import assert from "node:assert/strict";
import {
  appendLog, canOf, checkCaps, classifyError, commitSucceeded, confirmNeeded, defaultState, lastLogLines, mapConfirm, mapReport,
  maskLogText, nextOf, nextPhase, parseQa, phasesFor, readState, rolledBackReason, writeState, LOG_MAX_LINES,
} from "./deploy-logic";
import type { BridgeCapabilities } from "./elementor/types";

const caps = (over: Partial<{ blogPublic: boolean; https: boolean; supported: boolean; api: number; manageOptions: boolean; elementor: boolean }> = {}): BridgeCapabilities =>
  ({
    bridge: { version: "0.2.0", api: over.api ?? 1, supported: over.supported ?? true },
    wp: { version: "6.5", multisite: false, https: over.https ?? true, environment: "production", locale: "th", blogPublic: over.blogPublic ?? false, permalinks: "/%postname%/" },
    elementor: { active: over.elementor ?? true, version: "3.25", tested: true, features: {}, kitId: 1, cssPrintMethod: "external", widgets: [] },
    user: { id: 1, manageOptions: over.manageOptions ?? true, unfilteredHtml: true },
    limits: { maxPartBytes: 1000, maxParts: 10, maxPackageBytes: 1e6, maxPages: 10, stepBudgetMs: 1000, rateLimitPerMinute: 60 },
  }) as unknown as BridgeCapabilities;

test("phases: order per kind", () => {
  assert.deepEqual(phasesFor("PREVIEW"), ["freeze", "caps", "status", "assets", "compile", "validate", "begin", "parts", "commit", "stepping", "finalize"]);
  assert.deepEqual(phasesFor("ROLLBACK"), ["rollback"]);
  assert.equal(nextPhase("FINAL", "commit"), "stepping");
  assert.equal(nextPhase("FINAL", "finalize"), null);
  assert.equal(nextPhase("ROLLBACK", "rollback"), null);
});

test("state: defaults for empty or broken JSON, round trip, lenient fields", () => {
  assert.equal(readState("", "PREVIEW").phase, "freeze");
  assert.equal(readState("{not json", "ROLLBACK").phase, "rollback");
  const d = readState("[]", "PREVIEW");
  assert.equal(d.attempts, 0);
  assert.equal(d.pinned, null);
  assert.equal(d.pendingKey, null);
  const s = defaultState("PREVIEW");
  s.phase = "parts";
  s.partCursor = 3;
  s.pendingKey = { op: "part:3", key: "k1" };
  s.force = true;
  const back = readState(writeState(s), "PREVIEW");
  assert.deepEqual(back, s);
  // a phase that does not belong to the kind is replaced
  assert.equal(readState(JSON.stringify({ phase: "parts" }), "ROLLBACK").phase, "rollback");
  assert.equal(readState(JSON.stringify({ attempts: "x", pendingKey: { op: 1 } }), "PREVIEW").attempts, 0);
});

test("log: masks secrets, one line, cap of 500 lines", () => {
  const at = new Date("2026-01-02T03:04:05.000Z");
  const line = appendLog("", "Authorization: Basic dXNlcjpwYXNz password=abc123 key 3f2b8c1e-1111-2222-3333-444455556666 abcd efgh ijkl mnop qrst uvwx\nnext", at);
  assert.ok(line.startsWith("2026-01-02T03:04:05.000Z "));
  assert.ok(!line.includes("dXNlcjpwYXNz"));
  assert.ok(!line.includes("abc123"));
  assert.ok(!line.includes("3f2b8c1e"));
  assert.ok(!line.includes("abcd efgh"));
  assert.ok(!line.includes("\n"));
  assert.equal(maskLogText("hello world"), "hello world");
  let log = "";
  for (let i = 0; i < 520; i++) log = appendLog(log, `line ${i}`, at);
  assert.equal(log.split("\n").length, LOG_MAX_LINES);
  assert.ok(log.endsWith("line 519"));
  assert.ok(!log.includes("line 0\n"));
  const last = lastLogLines(log);
  assert.equal(last.length, 40);
  assert.ok(last[39].endsWith("line 519"));
});

test("classifyError: rate limit, transient, drift, fatal", () => {
  const rate = classifyError({ code: "E_RATE_LIMIT", status: 429, retryAfterMs: 7000 }, 0);
  assert.equal(rate.status, "WAITING");
  assert.equal(rate.retryAfterMs, 7000);
  assert.equal(rate.kind, "rate_limit");
  assert.equal(rate.attempts, 0);
  const net = classifyError({ code: "E_NETWORK", status: 0, network: true }, 0);
  assert.equal(net.status, "WAITING");
  assert.equal(net.attempts, 1);
  assert.ok(net.retryAfterMs > 0);
  assert.equal(classifyError({ code: "E_NETWORK", status: 0, network: true }, 3).status, "WAITING");
  assert.equal(classifyError({ code: "E_NETWORK", status: 0, network: true }, 4).status, "FAILED");
  assert.equal(classifyError({ code: "E_X", status: 503 }, 0).status, "WAITING");
  assert.equal(classifyError({ code: "E_DRIFT", status: 409 }, 0).status, "NEEDS_CONFIRMATION");
  assert.equal(classifyError({ code: "E_ROLLBACK_DRIFT", status: 409 }, 0).status, "NEEDS_CONFIRMATION");
  const fatal = classifyError({ code: "E_SCHEMA", status: 422 }, 2);
  assert.equal(fatal.status, "FAILED");
  assert.equal(fatal.code, "E_SCHEMA");
  assert.equal(classifyError({ code: "bad code!", status: 400 }, 0).code, "E_UNKNOWN");
});

test("canOf / nextOf / commitSucceeded", () => {
  const base = { status: "WAITING", kind: "PREVIEW", phase: "parts", isNewestDoneImport: false, revertedById: null, hasRemoteJob: true, hasPendingKey: false, isAdmin: false };
  assert.deepEqual(canOf(base), { advance: true, cancel: true, rollback: false, abandon: false });
  assert.deepEqual(canOf({ ...base, isAdmin: true }), { advance: true, cancel: true, rollback: false, abandon: true });
  assert.deepEqual(canOf({ ...base, status: "NEEDS_CONFIRMATION" }), { advance: false, cancel: true, rollback: false, abandon: false });
  assert.equal(canOf({ ...base, phase: "stepping" }).cancel, false);
  assert.equal(canOf({ ...base, phase: "commit" }).cancel, true);
  const done = { ...base, status: "DONE", phase: "finalize", isNewestDoneImport: true };
  assert.deepEqual(canOf(done), { advance: false, cancel: false, rollback: true, abandon: false });
  assert.equal(canOf({ ...done, revertedById: "x" }).rollback, false);
  assert.equal(canOf({ ...done, isNewestDoneImport: false }).rollback, false);
  assert.equal(canOf({ ...done, kind: "ROLLBACK" }).rollback, false);
  assert.equal(canOf({ ...done, hasRemoteJob: false }).rollback, false);
  assert.equal(canOf({ ...base, kind: "ROLLBACK", phase: "rollback", hasPendingKey: true }).cancel, false);
  assert.equal(nextOf("DONE"), "done");
  assert.equal(nextOf("FAILED"), "done");
  assert.equal(nextOf("NEEDS_CONFIRMATION"), "confirm");
  assert.equal(nextOf("WAITING"), "poll");
  assert.equal(nextOf("QUEUED"), "poll");
  assert.equal(commitSucceeded("PREVIEW", "commit"), false);
  assert.equal(commitSucceeded("PREVIEW", "stepping"), true);
});

test("checkCaps", () => {
  assert.deepEqual(checkCaps(caps(), "PREVIEW", true), { ok: true });
  assert.equal((checkCaps(caps({ supported: false }), "FINAL", true) as { code: string }).code, "E_CAP_BRIDGE");
  assert.equal((checkCaps(caps({ api: 2 }), "FINAL", true) as { code: string }).code, "E_CAP_BRIDGE");
  assert.equal((checkCaps(caps({ manageOptions: false }), "FINAL", true) as { code: string }).code, "E_CAP_USER");
  assert.equal((checkCaps(caps({ elementor: false }), "FINAL", true) as { code: string }).code, "E_CAP_ELEMENTOR");
  assert.equal((checkCaps(caps({ https: false }), "FINAL", true) as { code: string }).code, "E_CAP_HTTPS");
  assert.deepEqual(checkCaps(caps({ https: false }), "FINAL", false), { ok: true });
  const pub = checkCaps(caps({ blogPublic: true }), "PREVIEW", true) as { code: string; message: string };
  assert.equal(pub.code, "E_PREVIEW_PUBLIC");
  assert.match(pub.message, /Discourage search engines/);
  assert.deepEqual(checkCaps(caps({ blogPublic: true }), "FINAL", true), { ok: true });
});

test("mapReport: joins pages by id, never copies raw details", () => {
  const rep = mapReport(
    {
      pages: [
        { marsosPageId: "p1", wpId: 11, action: "created", url: "https://x.test/a", css: "SECRET-CSS", details: "RAW" } as never,
        { marsosPageId: "p2", wpId: 12, action: "updated", url: "https://x.test/b" },
      ],
      kit: { id: 5, changedKeys: ["a"] },
      seo: { written: 2, skipped: 1 },
      unpublished: [9, 10],
      warnings: [{ code: "W1", message: "m" }],
      secret: "x",
    },
    { p1: { title: "Home", slug: "home" } },
  );
  assert.equal(rep.pages[0].title, "Home");
  assert.equal(rep.pages[0].slug, "home");
  assert.equal(rep.pages[1].title, "p2");
  assert.equal(rep.kitChanged, true);
  assert.deepEqual(rep.seo, { written: 2, skipped: 1 });
  assert.equal(rep.unpublished, 2);
  assert.deepEqual(rep.warnings, [{ code: "W1", message: "m" }]);
  assert.ok(!JSON.stringify(rep).includes("SECRET-CSS"));
  assert.ok(!JSON.stringify(rep).includes("RAW"));
  const empty = mapReport(null, {});
  assert.deepEqual(empty, { pages: [], kitChanged: false, seo: null, unpublished: 0, warnings: [] });
  assert.equal(mapReport({ kit: { id: 1, changedKeys: [] } }, {}).kitChanged, false);
});

test("mapConfirm: merges the validate list and the drift report", () => {
  const c = mapConfirm(
    [{ marsosPageId: "p1", wpId: 11 }],
    {
      pages: [
        { wpId: 11, marsosPageId: "p1", status: "publish", state: "changed" },
        { wpId: 12, marsosPageId: "p2", status: "publish", state: "deleted" },
        { wpId: 13, marsosPageId: "p3", status: "publish", state: "unchanged" },
      ],
      summary: { changed: 1, deleted: 1, unchanged: 1, unknown: 0 },
      kit: { state: "changed" },
      anyDrift: true,
    },
    { p1: { title: "Home", slug: "home" }, p2: { title: "About", slug: "about" } },
  );
  assert.equal(c.kind, "force-drift");
  assert.deepEqual(c.pages, [
    { pageId: "p1", title: "Home", wpId: 11, state: "changed" },
    { pageId: "p2", title: "About", wpId: 12, state: "deleted" },
  ]);
  assert.equal(c.kit, true);
  assert.deepEqual(mapConfirm(undefined, null, {}).pages, []);
});

test("mapConfirm: narrowed to this push (a deleted page of another project does not ask for a confirmation)", () => {
  const report = (pages: Array<{ wpId: number; marsosPageId: string; status: string; state: "changed" | "deleted" | "unchanged" | "unknown" }>, kit: "changed" | "unchanged" | null) => ({
    pages, summary: { changed: 0, deleted: 0, unchanged: 0, unknown: 0 }, kit: kit ? { state: kit } : null, anyDrift: true,
  });
  const index = { p1: { title: "Home", slug: "home" } };
  // Deleted on the site and not part of this push: nothing to overwrite.
  const other = mapConfirm([], report([{ wpId: 50, marsosPageId: "x9", status: "deleted", state: "deleted" }, { wpId: 51, marsosPageId: "constructor", status: "deleted", state: "deleted" }], null), index);
  assert.deepEqual(other.pages, []);
  assert.equal(confirmNeeded(other), false);
  // Deleted on the site and part of this push: the push would create it again, so it is asked.
  const own = mapConfirm([], report([{ wpId: 11, marsosPageId: "p1", status: "deleted", state: "deleted" }], null), index);
  assert.deepEqual(own.pages, [{ pageId: "p1", title: "Home", wpId: 11, state: "deleted" }]);
  assert.equal(confirmNeeded(own), true);
  // Edited on the site but no longer in the project: kept (the push may unpublish it), with a readable title instead of an id.
  const edited = mapConfirm([], report([{ wpId: 60, marsosPageId: "x7", status: "publish", state: "changed" }], null), index);
  assert.deepEqual(edited.pages, [{ pageId: "x7", title: "หน้าที่ไม่อยู่ในโปรเจกต์นี้แล้ว (WordPress ID 60)", wpId: 60, state: "changed" }]);
  // Only the Elementor site settings were edited: still asked.
  assert.equal(confirmNeeded(mapConfirm([], report([], "changed"), index)), true);
});

test("parseQa is lenient", () => {
  assert.deepEqual(parseQa(""), { structural: null, visual: null, approval: null });
  assert.deepEqual(parseQa("nope"), { structural: null, visual: null, approval: null });
  const q = parseQa(JSON.stringify({ structural: { format: 1, ok: true, pages: [] }, visual: "x", approval: null }));
  assert.equal(q.structural?.ok, true);
  assert.equal(q.visual, null);
  assert.equal(q.approval, null);
});

test("rolledBackReason names the page only for a slug that the site stored differently", () => {
  const index = { p1: { title: "หน้าแรก", slug: "home", versionId: "v1" } };
  const slug = { code: "E_VERIFY_FAILED", message: "x", details: { marsosPageId: "p1", pointer: "/slug", stored: "home-2" } };
  const text = rolledBackReason(slug, index);
  assert.ok(text && text.includes("หน้าแรก") && text.includes("“home”"));
  assert.ok(text && !text.includes("home-2"), "the site's own text is not repeated");
  // a page MarsOS does not know: general slug text, no name
  const unknown = rolledBackReason({ code: "E_VERIFY_FAILED", details: { marsosPageId: "zzz", pointer: "/slug" } }, index);
  assert.ok(unknown && unknown.includes("slug") && !unknown.includes("หน้าแรก"));
  assert.ok(rolledBackReason({ code: "E_VERIFY_FAILED", details: { marsosPageId: "constructor", pointer: "/slug" } }, index)?.includes("slug"));
  // every other cause keeps the general message
  assert.equal(rolledBackReason({ code: "E_VERIFY_FAILED", details: { marsosPageId: "p1", pointer: "/css" } }, index), null);
  assert.equal(rolledBackReason({ code: "E_ELEMENT_DROPPED", details: { marsosPageId: "p1", pointer: "/slug" } }, index), null);
  assert.equal(rolledBackReason({ code: "E_VERIFY_FAILED", details: "nope" }, index), null);
  assert.equal(rolledBackReason({ code: "E_VERIFY_FAILED" }, index), null);
  assert.equal(rolledBackReason(null, index), null);
});
