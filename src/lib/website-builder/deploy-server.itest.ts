/**
 * The push state machine against the LOCAL database only, with a FAKE bridge client and a FAKE build object
 * (no WordPress, no network, no AI).
 * Run: L='postgresql://postgres:localdev@127.0.0.1:15432/plans_seo_local?schema=plans_seo_pipeline' \
 *      DATABASE_URL="$L" DIRECT_URL="$L" npx tsx src/lib/website-builder/deploy-server.itest.ts
 */
import test from "node:test";
import assert from "node:assert/strict";
import type { BridgeClient } from "./bridge/client";
import type { DeployDeps } from "./deploy-server";

const JOB_ID = "JOB-SECRET-abc123";
const PASSWORD = "ITEST-APP-PASSWORD-xyz";
const USERNAME = "itest-wp-user";

async function main() {
  if (!(process.env.DATABASE_URL || "").includes("127.0.0.1") || !(process.env.DIRECT_URL || "").includes("127.0.0.1")) {
    console.error("Refused: DATABASE_URL and DIRECT_URL must both point at 127.0.0.1 (local database)");
    process.exit(1);
  }
  const { prisma } = await import("@/lib/prisma");
  const { BridgeError } = await import("./bridge/client");
  const S = await import("./deploy-server");

  const stamp = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  const MARK = `itest-wbdeploy-${stamp}`;
  const orgId = `${MARK}-org`;
  const userId = `${MARK}-user`;
  const ctx = { orgId, userId, role: "ADMIN", userName: "Itest", isAdmin: true };
  const staff = { ...ctx, isAdmin: false };

  /* ---------------- fakes ---------------- */
  let offset = 0;
  const now = () => Date.now() + offset;

  const goodCaps = (blogPublic = false) => ({
    bridge: { version: "0.2.0", api: 1, supported: true },
    wp: { version: "6.5", multisite: false, https: true, environment: "production", locale: "th", blogPublic, permalinks: "/" },
    elementor: { active: true, version: "3.25", tested: true, features: {}, kitId: 1, cssPrintMethod: "external", widgets: [] },
    user: { id: 1, manageOptions: true, unfilteredHtml: true },
    limits: { maxPartBytes: 100000, maxParts: 50, maxPackageBytes: 1e7, maxPages: 50, stepBudgetMs: 1000, rateLimitPerMinute: 60 },
  });

  const bytes = new TextEncoder().encode("{}");
  const pkg = {
    manifest: { itest: true },
    files: [{ path: "pages/home.json", text: "{}", bytes, sha256: `sha256:${"a".repeat(64)}`, size: 2 }],
  };

  interface Opts {
    blogPublic?: boolean;
    assetCount?: number;
    /** Error thrown by a method on its first call(s). */
    failOnce?: Record<string, Error[]>;
    drift?: boolean;
    /** The site reports a deleted page that is not part of this push (another project's page). */
    foreignDeleted?: boolean;
    missingOnce?: boolean;
    steps?: number;
  }

  function makeFake(o: Opts = {}) {
    const calls: string[] = [];
    const keys: Record<string, string[]> = { begin: [], part: [], commit: [], step: [] };
    const fails = o.failOnce || {};
    const forces: boolean[] = [];
    const rollbacks: Array<{ importJobId: string; force: boolean }> = [];
    let stepN = 0;
    let missingLeft = o.missingOnce ? 1 : 0;
    const maybeFail = (name: string) => {
      const q = fails[name];
      if (q && q.length > 0) throw q.shift() as Error;
    };
    const client = {
      capabilities: async () => (calls.push("capabilities"), goodCaps(o.blogPublic ?? false)),
      status: async () => (calls.push("status"), { bridgeVersion: "0.2.0", api: 1, activeJob: null }),
      drift: async () => (calls.push("drift"), o.foreignDeleted
        ? { pages: [{ wpId: 900, marsosPageId: "page-of-another-project", status: "deleted", state: "deleted" as const }], summary: { changed: 0, deleted: 1, unchanged: 0, unknown: 0 }, kit: null, anyDrift: true }
        : { pages: [], summary: { changed: 0, deleted: 0, unchanged: 0, unknown: 0 }, kit: null, anyDrift: false }),
      validatePackage: async () => {
        calls.push("validate");
        maybeFail("validate");
        const missing = missingLeft > 0 ? ["sha256:" + "b".repeat(64)] : [];
        if (missingLeft > 0) missingLeft -= 1;
        return {
          ok: true, errors: [], warnings: [],
          assets: { present: [], missing },
          drift: o.drift ? [{ marsosPageId: "p1", wpId: 11 }] : [],
        };
      },
      uploadAsset: async () => (calls.push("upload"), { attachmentId: 100 + calls.length, sha256: "sha256:" + "c".repeat(64), url: "https://x.test/u.png" }),
      importBegin: async (input: { force?: boolean }, key: string) => {
        calls.push("begin");
        keys.begin.push(key);
        forces.push(input.force === true);
        maybeFail("begin");
        return { jobId: JOB_ID, state: "receiving", maxPartBytes: 100000, expect: [] };
      },
      importPart: async (_j: string, _p: unknown, key: string) => {
        calls.push("part");
        keys.part.push(key);
        maybeFail("part");
        return { received: [], missing: [] };
      },
      importCommit: async (_j: string, key: string) => {
        calls.push("commit");
        keys.commit.push(key);
        maybeFail("commit");
        return { state: "validating" };
      },
      importStep: async (_j: string, key: string) => {
        calls.push("step");
        keys.step.push(key);
        stepN += 1;
        const total = o.steps ?? 2;
        const done = stepN >= total;
        return { state: done ? "done" : "applying", progress: { done: stepN, total }, unit: "page", elapsedMs: 5, error: null, terminal: done };
      },
      getJob: async () => (calls.push("getJob"), {
        jobId: JOB_ID, kind: "import", state: "done", error: null,
        report: { pages: [{ marsosPageId: "p1", wpId: 11, action: "created", url: "https://x.test/home", css: "SECRET-CSS" }], kit: { id: 1, changedKeys: ["a"] }, seo: { written: 1, skipped: 0 }, unpublished: [], warnings: [{ code: "W1", message: "note" }] },
      }),
      cancel: async (j: string) => {
        calls.push("cancel:" + (j === JOB_ID ? "job" : "other"));
      },
      rollback: async (opts: { importJobId: string; force?: boolean }) => {
        calls.push("rollback");
        maybeFail("rollback");
        rollbacks.push({ importJobId: opts.importJobId, force: opts.force === true });
        return { jobId: opts.importJobId, state: "rolled_back", rolledBackAt: "x", forced: opts.force === true, restored: {} };
      },
    } as unknown as BridgeClient;

    // Fake build.
    const assets = Array.from({ length: o.assetCount ?? 0 }, (_x, i) => ({
      assetId: `asset-${i}`, sha256: "sha256:" + "b".repeat(64), mimeType: "image/png", name: `a${i}.png`, alt: "alt", bytes: 2,
      remote: null as { attachmentId: number; url: string } | null,
    }));
    const buildCalls: string[] = [];
    const build = {
      freezeForPush: async () => (buildCalls.push("freeze"), { pages: [{ pageId: "p1", versionId: "v1" }], approvalId: null, dsRevision: 1 }),
      listPushAssets: async () => (buildCalls.push("list"), assets),
      readPushAssetBytes: async () => ({ bytes, mimeType: "image/png", name: "a.png", alt: "alt" }),
      saveRemoteAsset: async (_o: string, id: string, _c: string, r: { attachmentId: number; url: string }) => {
        const a = assets.find((x) => x.assetId === id);
        if (a) a.remote = { attachmentId: r.attachmentId, url: r.url };
      },
      dropRemoteAssets: async (_o: string, ids: string[]) => {
        buildCalls.push("drop");
        for (const a of assets) if (ids.indexOf(a.assetId) !== -1) a.remote = null;
      },
      buildPushPackage: async () => (buildCalls.push("compile"), { ok: true, pkg, packageHash: "sha256:" + "d".repeat(64), warnings: [] }),
      storePackage: async (_o: string, id: string) => (buildCalls.push("store"), `wbpkg_${id}`),
      loadPackage: async () => pkg,
      deletePackage: async () => void buildCalls.push("delete"),
      pinnedPageIndex: async () => ({ p1: { title: "หน้าแรก", slug: "home", versionId: "v1" } }),
    };
    const deps: DeployDeps = {
      build: build as unknown as DeployDeps["build"],
      withClient: async (_o, connectionId, fn) => fn(client, { id: connectionId, siteUrl: "https://site.itest.local", status: "CONNECTED" }),
      now,
      newKey: (() => { let n = 0; return () => `KEY-${++n}-${Math.random().toString(36).slice(2, 8)}`; })(),
      requireHttps: true,
    };
    return { client, calls, keys, forces, rollbacks, assets, buildCalls, deps };
  }

  /** Advances until the next is not "poll" (bumps the fake clock by what the server asks to wait). */
  async function drive(id: string, deps: DeployDeps, max = 60) {
    let last = await S.advanceDeployment(ctx, id, deps);
    let n = 1;
    while (last.next === "poll" && n < max) {
      offset += last.retryAfterMs + 1;
      last = await S.advanceDeployment(ctx, id, deps);
      n += 1;
    }
    return { last, n };
  }

  const ids = { customer: `${MARK}-cust`, preview: `${MARK}-conn-prev`, dest: `${MARK}-conn-dest`, project: `${MARK}-proj` };

  try {
    await prisma.organization.create({ data: { id: orgId, name: MARK, slug: MARK } });
    await prisma.user.create({ data: { id: userId, email: `${MARK}@itest.local`, organizationId: orgId } });
    await prisma.wbCustomer.create({ data: { id: ids.customer, organizationId: orgId, name: MARK, createdById: userId } });
    for (const [id, name] of [[ids.preview, "preview"], [ids.dest, "dest"]]) {
      await prisma.wbWpConnection.create({
        data: { id, organizationId: orgId, customerId: ids.customer, name, role: name === "preview" ? "PREVIEW" : "DESTINATION", siteUrl: `https://${name}.itest.local`, username: USERNAME, appPasswordEnc: PASSWORD, status: "CONNECTED", createdById: userId },
      });
    }
    await prisma.wbProject.create({
      data: { id: ids.project, organizationId: orgId, customerId: ids.customer, name: "Itest Project", previewConnectionId: ids.preview, destinationConnectionId: ids.dest, createdById: userId },
    });
    const dbRow = (id: string) => prisma.wbDeployment.findFirst({ where: { id } });
    const createPreview = () => S.createDeployment(ctx, ids.project, { kind: "PREVIEW", connectionId: ids.preview });

    await test("full PREVIEW run: 4 uploads per call, DONE with a report, package deleted", async () => {
      const f = makeFake({ assetCount: 5 });
      const dto = await createPreview();
      assert.equal(dto.status, "QUEUED");
      assert.equal(dto.phase, "freeze");
      const first = await S.advanceDeployment(ctx, dto.id, f.deps);
      assert.equal(first.next, "poll");
      assert.equal(first.busy, false);
      assert.equal(f.calls.filter((c) => c === "upload").length, 4, "at most 4 uploads in one call");
      assert.equal(first.deployment.status, "WAITING");
      assert.equal(first.deployment.progress?.unit, "asset");
      const { last } = await drive(dto.id, f.deps);
      assert.equal(last.next, "done");
      assert.equal(last.deployment.status, "DONE");
      assert.equal(f.calls.filter((c) => c === "upload").length, 5);
      assert.equal(last.deployment.report?.pages[0].title, "หน้าแรก");
      assert.equal(last.deployment.report?.pages[0].wpId, 11);
      assert.equal(last.deployment.report?.kitChanged, true);
      assert.equal(last.deployment.hasRemoteJob, true);
      assert.equal(last.deployment.can.rollback, true);
      assert.equal(last.deployment.can.advance, false);
      assert.ok(f.buildCalls.indexOf("delete") !== -1);
      assert.equal(f.buildCalls.filter((c) => c === "compile").length, 1);
      assert.equal(f.forces[0], false);
      const row = await dbRow(dto.id);
      assert.equal(row?.status, "DONE");
      assert.equal(row?.remoteJobId, JOB_ID);
      assert.ok(row?.finishedAt);
      assert.ok(row?.packageHash);
      assert.ok((row?.log || "").split("\n").length > 3);
      // a finished row answers advance without work
      const again = await S.advanceDeployment(ctx, dto.id, f.deps);
      assert.equal(again.next, "done");
    });

    await test("a second create on the same connection is refused with E_PUSH_ACTIVE; cancel before commit; slot is free again", async () => {
      const a = await createPreview();
      await assert.rejects(createPreview(), (e: unknown) => {
        const b = S.deployErrorBody(e);
        assert.equal(b?.status, 409);
        assert.equal(b?.body.code, "E_PUSH_ACTIVE");
        assert.equal(b?.body.activeDeploymentId, a.id);
        return true;
      });
      const list = await S.listDeployments(orgId, ids.project, true);
      assert.equal(list.targets.preview?.blocked !== null, true, "preview target is blocked while a push runs");
      // advance to the parts phase, then a network error keeps the row WAITING with a job
      const net = new BridgeError("E_NETWORK", "x", 0, undefined, { network: true });
      const f = makeFake({ failOnce: { part: [net] } });
      const r = await S.advanceDeployment(ctx, a.id, f.deps);
      assert.equal(r.deployment.status, "WAITING");
      assert.equal(r.deployment.phase, "parts");
      assert.equal(r.deployment.hasRemoteJob, true);
      assert.equal(r.deployment.can.cancel, true);
      await assert.rejects(S.cancelDeployment(ctx, a.id, { confirm: "nope" }, f.deps), /CANCEL/);
      const c = await S.cancelDeployment(ctx, a.id, { confirm: "CANCEL" }, f.deps);
      assert.equal(c.status, "CANCELLED");
      assert.ok(f.calls.indexOf("cancel:job") !== -1, "the bridge job was cancelled");
      assert.ok(f.buildCalls.indexOf("delete") !== -1);
      assert.ok((await dbRow(a.id))?.finishedAt);
      const b = await createPreview();
      assert.equal(b.status, "QUEUED");
      await S.abandonDeployment(ctx, b.id, { confirm: "Itest Project" }, f.deps);
    });

    await test("rate limit: WAITING with retryAfterMs, no work before the wait, the retry reuses the same key", async () => {
      const f = makeFake({ failOnce: { begin: [new BridgeError("E_RATE_LIMIT", "slow", 429, undefined, { retryAfterMs: 5000 })] } });
      const dto = await createPreview();
      const r1 = await S.advanceDeployment(ctx, dto.id, f.deps);
      assert.equal(r1.deployment.status, "WAITING");
      assert.equal(r1.next, "poll");
      assert.ok(r1.retryAfterMs > 4000 && r1.retryAfterMs <= 5000, `retryAfterMs ${r1.retryAfterMs}`);
      const beforeCalls = f.calls.length;
      const r2 = await S.advanceDeployment(ctx, dto.id, f.deps);
      assert.equal(f.calls.length, beforeCalls, "nothing is sent before the wait is over");
      assert.ok(r2.retryAfterMs > 0);
      offset += 6000;
      const { last } = await drive(dto.id, f.deps);
      assert.equal(last.deployment.status, "DONE");
      assert.equal(f.keys.begin.length, 2);
      assert.equal(f.keys.begin[0], f.keys.begin[1], "same idempotency key after the rate limit");
    });

    await test("a network failure is retried and then succeeds; five failures in a phase fail it", async () => {
      const net = () => new BridgeError("E_NETWORK", "x", 0, undefined, { network: true });
      const f = makeFake({ failOnce: { part: [net()] } });
      const dto = await createPreview();
      const { last } = await drive(dto.id, f.deps);
      assert.equal(last.deployment.status, "DONE");
      assert.equal(f.keys.part.length, 2);
      assert.equal(f.keys.part[0], f.keys.part[1], "same key for the same part");
      const g = makeFake({ failOnce: { status: [] } });
      (g.client as unknown as { status: () => Promise<never> }).status = async () => {
        throw net();
      };
      const dto2 = await createPreview();
      const { last: l2 } = await drive(dto2.id, g.deps);
      assert.equal(l2.deployment.status, "FAILED");
      assert.equal(l2.deployment.error?.code, "E_NETWORK");
      assert.equal(l2.deployment.phase, "status");
    });

    await test("a deleted page of another project on the same site does not hold the push", async () => {
      const f = makeFake({ foreignDeleted: true });
      const dto = await createPreview();
      const { last } = await drive(dto.id, f.deps);
      assert.equal(last.deployment.status, "DONE");
      assert.equal(last.deployment.confirm, null);
      assert.ok(f.calls.indexOf("drift") !== -1, "the site was asked");
      assert.ok(f.calls.indexOf("begin") !== -1);
    });

    await test("drift: NEEDS_CONFIRMATION, confirm, then DONE with force passed to importBegin", async () => {
      const f = makeFake({ drift: true });
      const dto = await createPreview();
      const { last } = await drive(dto.id, f.deps);
      assert.equal(last.next, "confirm");
      assert.equal(last.deployment.status, "NEEDS_CONFIRMATION");
      assert.equal(last.deployment.confirm?.pages[0].title, "หน้าแรก");
      assert.equal(last.deployment.confirm?.pages[0].state, "changed");
      assert.equal(last.deployment.can.advance, false);
      assert.equal(f.calls.indexOf("begin"), -1, "nothing was written before the confirmation");
      await assert.rejects(S.confirmDeployment(ctx, dto.id, { action: "force-drift", confirm: "no" }), /FORCE/);
      const conf = await S.confirmDeployment(ctx, dto.id, { action: "force-drift", confirm: "FORCE" });
      assert.equal(conf.status, "WAITING");
      assert.equal(conf.confirm, null);
      const { last: l2 } = await drive(dto.id, f.deps);
      assert.equal(l2.deployment.status, "DONE");
      assert.deepEqual(f.forces, [true]);
      await assert.rejects(S.confirmDeployment(ctx, dto.id, { action: "force-drift", confirm: "FORCE" }), (e: unknown) => (e as { code?: string }).code === "E_STATE");
    });

    await test("media the bridge reports missing: dropped, re-uploaded, package rebuilt once", async () => {
      const f = makeFake({ assetCount: 2, missingOnce: true });
      const dto = await createPreview();
      const { last } = await drive(dto.id, f.deps);
      assert.equal(last.deployment.status, "DONE");
      assert.equal(f.buildCalls.filter((c) => c === "compile").length, 2);
      assert.ok(f.buildCalls.indexOf("drop") !== -1);
      assert.equal(f.calls.filter((c) => c === "upload").length, 4);
    });

    await test("a PREVIEW on a site that is open to search engines fails with E_PREVIEW_PUBLIC", async () => {
      const f = makeFake({ blogPublic: true });
      const dto = await createPreview();
      const { last } = await drive(dto.id, f.deps);
      assert.equal(last.deployment.status, "FAILED");
      assert.equal(last.deployment.error?.code, "E_PREVIEW_PUBLIC");
      assert.match(last.deployment.error?.message || "", /Discourage search engines/);
      assert.equal(f.calls.indexOf("begin"), -1);
    });

    await test("FINAL is refused without approval; the wrong connection is refused", async () => {
      await assert.rejects(S.createDeployment(ctx, ids.project, { kind: "FINAL", connectionId: ids.dest }), (e: unknown) => (e as { code?: string }).code === "E_NOT_APPROVED");
      await assert.rejects(S.createDeployment(ctx, ids.project, { kind: "FINAL", connectionId: ids.preview }), (e: unknown) => (e as { code?: string }).code === "E_CONNECTION");
      await assert.rejects(S.createDeployment(ctx, ids.project, { kind: "PREVIEW", connectionId: ids.dest }), (e: unknown) => (e as { code?: string }).code === "E_CONNECTION");
      const list = await S.listDeployments(orgId, ids.project, true);
      assert.equal(list.targets.approved, false);
      assert.equal(list.targets.final?.blocked !== null, true);
      assert.equal(list.targets.preview?.blocked, null);
      assert.equal(list.deployments.length <= 30, true);
    });

    await test("rollback: new ROLLBACK row, DONE, the original becomes ROLLED_BACK; a rollback drift needs a confirmation", async () => {
      await prisma.wbProject.update({ where: { id: ids.project }, data: { lockedAt: new Date(), approvedApprovalId: `${MARK}-appr` } });
      const f = makeFake();
      const fin = await S.createDeployment(ctx, ids.project, { kind: "FINAL", connectionId: ids.dest });
      const { last } = await drive(fin.id, f.deps);
      assert.equal(last.deployment.status, "DONE");
      assert.equal(last.deployment.kind, "FINAL");
      assert.equal(last.deployment.can.rollback, true);

      await assert.rejects(S.rollbackDeployment(ctx, fin.id, { confirm: "x" }), /ROLLBACK/);
      const rb = await S.rollbackDeployment(ctx, fin.id, { confirm: "ROLLBACK" });
      assert.equal(rb.kind, "ROLLBACK");
      assert.equal(rb.status, "QUEUED");
      assert.equal(rb.rollbackOfId, fin.id);
      assert.equal(rb.phase, "rollback");
      await assert.rejects(S.rollbackDeployment(ctx, fin.id, { confirm: "ROLLBACK" }), (e: unknown) => (e as { code?: string }).code === "E_PUSH_ACTIVE");
      const res = await drive(rb.id, f.deps);
      assert.equal(res.last.deployment.status, "DONE");
      assert.deepEqual(f.rollbacks, [{ importJobId: JOB_ID, force: false }]);
      const original = await S.getDeployment(orgId, fin.id, true);
      assert.equal(original?.status, "ROLLED_BACK");
      assert.equal(original?.revertedById, rb.id);
      assert.equal(original?.can.rollback, false);
      assert.equal((await S.getDeployment(orgId, rb.id, true))?.can.rollback, false, "a ROLLBACK row is not rolled back");

      // second round with a drift refusal
      const g = makeFake({ failOnce: { rollback: [new BridgeError("E_ROLLBACK_DRIFT", "d", 409, { drift: [{ marsosPageId: "p1", wpId: 11 }] })] } });
      const fin2 = await S.createDeployment(ctx, ids.project, { kind: "FINAL", connectionId: ids.dest });
      assert.equal((await drive(fin2.id, g.deps)).last.deployment.status, "DONE");
      const rb2 = await S.rollbackDeployment(ctx, fin2.id, { confirm: "ROLLBACK", force: false });
      const r1 = await drive(rb2.id, g.deps);
      assert.equal(r1.last.deployment.status, "NEEDS_CONFIRMATION");
      assert.equal(r1.last.next, "confirm");
      await S.confirmDeployment(ctx, rb2.id, { action: "force-drift", confirm: "FORCE" });
      const r2 = await drive(rb2.id, g.deps);
      assert.equal(r2.last.deployment.status, "DONE");
      assert.deepEqual(g.rollbacks, [{ importJobId: JOB_ID, force: true }]);
      assert.equal((await S.getDeployment(orgId, fin2.id, true))?.status, "ROLLED_BACK");

      // a refused rollback (superseded) fails with a Thai message
      const h = makeFake({ failOnce: { rollback: [new BridgeError("E_ROLLBACK_SUPERSEDED", "s", 409)] } });
      const fin3 = await S.createDeployment(ctx, ids.project, { kind: "FINAL", connectionId: ids.dest });
      await drive(fin3.id, h.deps);
      const rb3 = await S.rollbackDeployment(ctx, fin3.id, { confirm: "ROLLBACK" });
      const r3 = await drive(rb3.id, h.deps);
      assert.equal(r3.last.deployment.status, "FAILED");
      assert.equal(r3.last.deployment.error?.code, "E_ROLLBACK_SUPERSEDED");
      assert.match(r3.last.deployment.error?.message || "", /ย้อนกลับไม่ได้/);
      assert.equal((await S.getDeployment(orgId, fin3.id, true))?.status, "DONE", "a refused rollback leaves the original untouched");
    });

    await test("abandon needs an admin and the project name; no bridge call is made", async () => {
      const f = makeFake();
      const dto = await createPreview();
      await assert.rejects(S.abandonDeployment(staff, dto.id, { confirm: "Itest Project" }, f.deps), (e: unknown) => (e as { status?: number }).status === 403);
      await assert.rejects(S.abandonDeployment(ctx, dto.id, { confirm: "wrong" }, f.deps), (e: unknown) => (e as { status?: number }).status === 400);
      const r = await S.abandonDeployment(ctx, dto.id, { confirm: "Itest Project" }, f.deps);
      assert.equal(r.status, "FAILED");
      assert.equal(r.error?.code, "E_ABANDONED");
      assert.equal(f.calls.length, 0);
      assert.equal(r.can.abandon, false);
      const other = await S.getDeployment("some-other-org", dto.id);
      assert.equal(other, null, "another organization cannot read the row");
    });

    await test("no DTO, log or error carries the job id, an idempotency key, the password or the user name", async () => {
      const f = makeFake({ assetCount: 1, drift: true });
      const dto = await createPreview();
      await drive(dto.id, f.deps);
      await S.confirmDeployment(ctx, dto.id, { action: "force-drift", confirm: "FORCE" });
      await drive(dto.id, f.deps);
      const list = await S.listDeployments(orgId, ids.project, true);
      const rows = await prisma.wbDeployment.findMany({ where: { organizationId: orgId } });
      const secrets = [JOB_ID, PASSWORD, USERNAME, "SECRET-CSS"].concat(Object.keys(f.keys).reduce<string[]>((acc, k) => acc.concat(f.keys[k]), []));
      const dtoJson = JSON.stringify(list);
      const logs = rows.map((r) => r.log).join("\n");
      for (const s of secrets) {
        assert.ok(!dtoJson.includes(s), `the DTO must not contain ${s.slice(0, 8)}...`);
        assert.ok(!logs.includes(s), `the log must not contain ${s.slice(0, 8)}...`);
      }
      assert.ok(f.keys.begin.length > 0);
    });

    await test("choosing the project's sites: options by type, the type must match, guards while a push runs or the real site is live", async () => {
      const cust2 = `${MARK}-cust2`;
      const proj2 = `${MARK}-proj2`;
      const c = { prevB: `${MARK}-conn-prev-b`, shared: `${MARK}-conn-shared`, other: `${MARK}-conn-other`, revoked: `${MARK}-conn-revoked`, destB: `${MARK}-conn-dest-b` };
      await prisma.wbCustomer.create({ data: { id: cust2, organizationId: orgId, name: `${MARK}-2`, createdById: userId } });
      const conn = (id: string, name: string, role: string, customerId: string | null, revokedAt: Date | null = null) =>
        prisma.wbWpConnection.create({
          data: { id, organizationId: orgId, customerId, name, role, siteUrl: `https://${name}.itest.local`, username: USERNAME, appPasswordEnc: PASSWORD, status: "CONNECTED", revokedAt, createdById: userId },
        });
      await conn(c.prevB, "b-preview", "PREVIEW", ids.customer);
      await conn(c.shared, "a-shared-preview", "PREVIEW", null);
      await conn(c.other, "other-customer-preview", "PREVIEW", cust2);
      await conn(c.revoked, "revoked-preview", "PREVIEW", ids.customer, new Date());
      await conn(c.destB, "b-dest", "DESTINATION", ids.customer);
      await prisma.wbProject.create({ data: { id: proj2, organizationId: orgId, customerId: ids.customer, name: "Itest Project Two", createdById: userId } });
      const code = (want: number, wantCode?: string) => (e: unknown) => {
        const b = S.deployErrorBody(e);
        const status = b ? b.status : (e as { status?: number }).status;
        assert.equal(status, want);
        if (wantCode) assert.equal(b?.body.code, wantCode);
        return true;
      };
      const proj = () => prisma.wbProject.findFirst({ where: { id: proj2 }, select: { previewConnectionId: true, destinationConnectionId: true, revision: true } });

      // Options: own customer's and unbound connections of the right type, never a revoked one or another customer's.
      const before = (await S.listDeployments(orgId, proj2)).targets;
      assert.equal(before.preview, null);
      assert.equal(before.final, null);
      assert.deepEqual(before.previewOptions.map((o) => o.connectionId), [c.shared, c.prevB, ids.preview], "ordered by name");
      assert.deepEqual(before.finalOptions.map((o) => o.connectionId).sort(), [c.destB, ids.dest].sort());
      assert.ok(!JSON.stringify(before).includes(PASSWORD) && !JSON.stringify(before).includes(USERNAME), "options carry no credentials");

      // Refusals leave the project as it was.
      await assert.rejects(S.setProjectTarget(ctx, proj2, { kind: "OTHER" as "PREVIEW", connectionId: c.prevB }), code(400));
      await assert.rejects(S.setProjectTarget(ctx, proj2, { kind: "PREVIEW", connectionId: "" }), code(400));
      await assert.rejects(S.setProjectTarget(ctx, "no-such-project", { kind: "PREVIEW", connectionId: c.prevB }), code(404));
      await assert.rejects(S.setProjectTarget({ ...ctx, orgId: "some-other-org" }, proj2, { kind: "PREVIEW", connectionId: c.prevB }), code(404));
      await assert.rejects(S.setProjectTarget(ctx, proj2, { kind: "PREVIEW", connectionId: "no-such-connection" }), code(404));
      await assert.rejects(S.setProjectTarget(ctx, proj2, { kind: "PREVIEW", connectionId: c.revoked }), code(404));
      await assert.rejects(S.setProjectTarget(ctx, proj2, { kind: "PREVIEW", connectionId: c.other }), code(409, "E_CONNECTION"));
      await assert.rejects(S.setProjectTarget(ctx, proj2, { kind: "PREVIEW", connectionId: c.destB }), code(409, "E_CONNECTION"));
      await assert.rejects(S.setProjectTarget(ctx, proj2, { kind: "FINAL", connectionId: c.prevB }), code(409, "E_CONNECTION"));
      assert.deepEqual(await proj(), { previewConnectionId: null, destinationConnectionId: null, revision: 0 });

      // Happy path; the project revision is not touched.
      const t1 = await S.setProjectTarget(staff, proj2, { kind: "PREVIEW", connectionId: c.prevB });
      assert.equal(t1.preview?.connectionId, c.prevB);
      assert.equal(t1.preview?.blocked, null);
      const t2 = await S.setProjectTarget(ctx, proj2, { kind: "FINAL", connectionId: c.destB });
      assert.equal(t2.final?.connectionId, c.destB);
      assert.ok(t2.final?.blocked, "the real site still needs the client's approval");
      assert.deepEqual(await proj(), { previewConnectionId: c.prevB, destinationConnectionId: c.destB, revision: 0 });
      // The same choice again is accepted without a write.
      assert.equal((await S.setProjectTarget(ctx, proj2, { kind: "PREVIEW", connectionId: c.prevB })).preview?.connectionId, c.prevB);

      // A push can now be started with the chosen site, and it pins the choice while it runs.
      const dep = await S.createDeployment(ctx, proj2, { kind: "PREVIEW", connectionId: c.prevB });
      await assert.rejects(S.setProjectTarget(ctx, proj2, { kind: "PREVIEW", connectionId: c.shared }), (e: unknown) => {
        const b = S.deployErrorBody(e);
        assert.equal(b?.status, 409);
        assert.equal(b?.body.code, "E_PUSH_ACTIVE");
        assert.equal(b?.body.activeDeploymentId, dep.id);
        return true;
      });
      await assert.rejects(S.setProjectTarget(ctx, proj2, { kind: "PREVIEW", connectionId: null }), code(409, "E_PUSH_ACTIVE"));
      await S.abandonDeployment(ctx, dep.id, { confirm: "Itest Project Two" }, makeFake().deps);
      assert.equal((await S.setProjectTarget(ctx, proj2, { kind: "PREVIEW", connectionId: c.shared })).preview?.connectionId, c.shared);
      assert.equal((await S.setProjectTarget(ctx, proj2, { kind: "PREVIEW", connectionId: null })).preview, null);

      // Once the real site has been pushed, it cannot be swapped or cleared.
      const live = await prisma.wbDeployment.create({
        data: { organizationId: orgId, projectId: proj2, connectionId: c.destB, kind: "FINAL", status: "DONE", createdById: userId },
      });
      await assert.rejects(S.setProjectTarget(ctx, proj2, { kind: "FINAL", connectionId: ids.dest }), code(409, "E_CONNECTION"));
      await assert.rejects(S.setProjectTarget(ctx, proj2, { kind: "FINAL", connectionId: null }), code(409, "E_CONNECTION"));
      await prisma.wbDeployment.update({ where: { id: live.id }, data: { status: "ROLLED_BACK" } });
      assert.equal((await S.setProjectTarget(ctx, proj2, { kind: "FINAL", connectionId: ids.dest })).final?.connectionId, ids.dest);

      // A closed project keeps its sites.
      await prisma.wbProject.update({ where: { id: proj2 }, data: { status: "HANDED_OVER" } });
      await assert.rejects(S.setProjectTarget(ctx, proj2, { kind: "FINAL", connectionId: c.destB }), code(409, "E_CONNECTION"));
      assert.equal((await proj())?.destinationConnectionId, ids.dest);
    });
  } finally {
    await prisma.wbDeployment.deleteMany({ where: { organizationId: orgId } }).catch(() => undefined);
    await prisma.wbProject.deleteMany({ where: { organizationId: orgId } }).catch(() => undefined);
    await prisma.wbWpConnection.deleteMany({ where: { organizationId: orgId } }).catch(() => undefined);
    await prisma.wbCustomer.deleteMany({ where: { organizationId: orgId } }).catch(() => undefined);
    await prisma.user.deleteMany({ where: { id: userId } }).catch(() => undefined);
    await prisma.organization.deleteMany({ where: { id: orgId } }).catch(() => undefined);
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
