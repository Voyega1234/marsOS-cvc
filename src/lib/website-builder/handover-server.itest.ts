/**
 * Handover & Disconnect against the LOCAL database only, with a FAKE WordPress (no network).
 * Run: L='postgresql://postgres:localdev@127.0.0.1:15432/plans_seo_local?schema=plans_seo_pipeline' \
 *      DATABASE_URL="$L" DIRECT_URL="$L" npx tsx src/lib/website-builder/handover-server.itest.ts
 */
import test from "node:test";
import assert from "node:assert/strict";
import { BridgeError } from "./bridge/client";
import type { HandoverDeps } from "./handover-server";

const UUID = "6f1c2d3e-aaaa-4bbb-8ccc-0123456789ab";

interface Fake {
  drift: boolean;
  activeJob: unknown;
  introspect: number;
  disconnect: "ok" | "lost" | "error";
  deleteStatus: number;
  /** status of GET users/me */
  me: number;
  gone: boolean;
  delayMs: number;
  calls: string[];
}

function newFake(over: Partial<Fake> = {}): Fake {
  return { drift: false, activeJob: null, introspect: 200, disconnect: "ok", deleteStatus: 200, me: 200, gone: false, delayMs: 0, calls: [], ...over };
}

function depsOf(f: Fake, revoke: NonNullable<HandoverDeps["revoke"]>): HandoverDeps {
  const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  return {
    withClient: async (_o, _c, fn) => {
      const client = {
        status: async () => {
          f.calls.push("status");
          if (f.delayMs) await sleep(f.delayMs);
          if (f.gone) throw new BridgeError("E_HTTP", "not found", 404);
          return { activeJob: f.activeJob };
        },
        drift: async () => { f.calls.push("drift"); return { anyDrift: f.drift }; },
        disconnect: async () => {
          f.calls.push("disconnect");
          if (f.disconnect === "error") throw new BridgeError("E_HTTP", "boom", 500);
          f.gone = true;
          if (f.disconnect === "lost") throw new BridgeError("E_HTTP", "not found", 404);
          return { disconnected: true, appPasswordUuid: UUID };
        },
      };
      return fn(client as never);
    },
    coreFetch: async (_o, _c, path, init) => {
      f.calls.push(`${init?.method ?? "GET"} ${path}`);
      if (path.endsWith("/introspect")) return { status: f.introspect, body: f.introspect === 200 ? { uuid: UUID } : null };
      if ((init?.method ?? "GET") === "DELETE") return { status: 200, body: { deleted: true } };
      return { status: f.me, body: null };
    },
    deletePlugin: async () => { f.calls.push("deletePlugin"); return { status: f.deleteStatus }; },
    revoke,
  };
}

async function main() {
  if (!(process.env.DATABASE_URL || "").includes("127.0.0.1") || !(process.env.DIRECT_URL || "").includes("127.0.0.1")) {
    console.error("Refused: DATABASE_URL and DIRECT_URL must both point at 127.0.0.1 (local database)");
    process.exit(1);
  }
  const { prisma } = await import("@/lib/prisma");
  const { createHandover, advanceHandover, getHandover, listHandovers } = await import("./handover-server");
  const { revokeConnection } = await import("./connections-server");

  const stamp = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  const MARK = `itest-wbho-${stamp}`;
  const orgId = `${MARK}-org`;
  const otherOrgId = `${MARK}-org2`;
  const userId = `${MARK}-user`;
  const ctx = { orgId, userId, role: "ADMIN", userName: "t", isAdmin: true };
  const revoke = (o: string, c: string) => revokeConnection(o, c);

  try {
    await prisma.organization.create({ data: { id: orgId, name: MARK, slug: MARK } });
    await prisma.user.create({ data: { id: userId, email: `${MARK}@itest.local`, organizationId: orgId } });
    const customer = await prisma.wbCustomer.create({ data: { organizationId: orgId, name: `${MARK} customer`, createdById: userId } });

    const APPROVED = JSON.stringify({ structural: null, visual: null, approval: { by: userId } });
    let seq = 0;
    const setup = async (o: { kind?: string; status?: string; qa?: string; result?: string } = {}) => {
      seq++;
      const conn = await prisma.wbWpConnection.create({
        data: {
          organizationId: orgId, customerId: customer.id, name: `${MARK}-c${seq}`, siteUrl: `https://c${seq}.example.test`,
          username: "u", appPasswordEnc: "enc-secret", bridgeKeyEnc: "enc-key", status: "CONNECTED", createdById: userId,
        },
      });
      const project = await prisma.wbProject.create({ data: { organizationId: orgId, customerId: customer.id, name: `${MARK}-p${seq}`, createdById: userId } });
      const dep = await prisma.wbDeployment.create({
        data: {
          organizationId: orgId, projectId: project.id, connectionId: conn.id, kind: o.kind ?? "FINAL", status: o.status ?? "DONE",
          qa: o.qa ?? APPROVED, result: o.result ?? "{}", createdById: userId,
        },
      });
      return { conn, project, dep };
    };
    const start = async (o: Parameters<typeof setup>[0] = {}) => {
      const s = await setup(o);
      const h = await createHandover(ctx, s.project.id, { deploymentId: s.dep.id, notes: "n" });
      return { ...s, h };
    };

    await test("happy path through both typed words to DONE, secrets wiped, UUID never in a DTO", async () => {
      const { h, conn } = await start();
      const f = newFake();
      const d = depsOf(f, revoke);
      assert.equal(h.status, "OPEN");
      assert.equal(h.customerName, `${MARK} customer`);

      const a = await advanceHandover(ctx, h.id, {}, d);
      assert.equal(a.status, "NEEDS_CONFIRMATION");
      assert.equal(a.needsConfirm, "DISCONNECT");
      assert.deepEqual(a.steps.map((s) => s.state), ["done", "done", "todo", "todo", "todo", "todo", "todo"]);
      assert.equal(f.calls.indexOf("disconnect"), -1);

      const b = await advanceHandover(ctx, h.id, { confirm: "DISCONNECT" }, d);
      assert.equal(b.status, "NEEDS_CONFIRMATION");
      assert.equal(b.needsConfirm, "REVOKE");
      assert.ok(b.bridgeRemovedAt);
      assert.equal(b.verifiedAt, null);
      const midConn = await prisma.wbWpConnection.findFirstOrThrow({ where: { id: conn.id } });
      assert.equal(midConn.appPasswordEnc, "enc-secret", "nothing wiped before REVOKE");

      f.me = 401; // the fake site stops accepting the password once it is deleted
      const c = await advanceHandover(ctx, h.id, { confirm: "REVOKE" }, d);
      assert.equal(c.status, "DONE");
      assert.equal(c.needsConfirm, null);
      assert.ok(c.credentialsRevokedAt && c.verifiedAt && c.bridgeRemovedAt);
      assert.ok(f.calls.indexOf(`DELETE /wp-json/wp/v2/users/me/application-passwords/${UUID}`) !== -1);

      const conn2 = await prisma.wbWpConnection.findFirstOrThrow({ where: { id: conn.id } });
      assert.equal(conn2.status, "REVOKED");
      assert.equal(conn2.appPasswordEnc, "");
      assert.equal(conn2.bridgeKeyEnc, "");
      assert.ok(conn2.revokedAt);

      const row = await prisma.wbHandover.findFirstOrThrow({ where: { id: h.id } });
      assert.equal(row.status, "DONE");
      assert.ok(row.report.includes(UUID), "the UUID is kept server side");
      for (const dto of [a, b, c, await getHandover(orgId, h.id), ...(await listHandovers(orgId, { projectId: h.projectId }))]) {
        assert.equal(JSON.stringify(dto).includes(UUID), false);
      }
      // DONE stays DONE and runs nothing
      const before = f.calls.length;
      const again = await advanceHandover(ctx, h.id, { confirm: "REVOKE" }, d);
      assert.equal(again.status, "DONE");
      assert.equal(f.calls.length, before);
    });

    await test("precheck failures", async () => {
      const preview = await setup({ kind: "PREVIEW" });
      await assert.rejects(() => createHandover(ctx, preview.project.id, { deploymentId: preview.dep.id }), /FINAL/);

      const cases: Array<{ name: string; o: Parameters<typeof setup>[0]; fake?: Partial<Fake>; match: RegExp }> = [
        { name: "not DONE", o: { status: "FAILED" }, match: /ยังไม่สำเร็จ/ },
        { name: "QA not approved", o: { qa: JSON.stringify({ approval: null }) }, match: /QA/ },
        { name: "rolled back", o: { result: JSON.stringify({ revertedById: "x" }) }, match: /ย้อนกลับ/ },
        { name: "drift", o: {}, fake: { drift: true }, match: /แก้ไขเว็บใน WordPress/ },
        { name: "active job", o: {}, fake: { activeJob: { id: "j" } }, match: /งาน import/ },
      ];
      for (const c of cases) {
        const { h } = await start(c.o);
        const f = newFake(c.fake);
        const out = await advanceHandover(ctx, h.id, { confirm: "DISCONNECT" }, depsOf(f, revoke));
        assert.equal(out.status, "INCOMPLETE", c.name);
        assert.equal(out.steps[0].state, "failed", c.name);
        assert.match(out.steps[0].message ?? "", c.match, c.name);
        assert.equal(f.calls.indexOf("disconnect"), -1, `${c.name}: nothing was disconnected`);
      }

      // an older FINAL is refused when a newer one is DONE
      const s = await start();
      await prisma.wbDeployment.create({
        data: { organizationId: orgId, projectId: s.project.id, connectionId: s.conn.id, kind: "FINAL", status: "DONE", qa: APPROVED, createdById: userId, createdAt: new Date(Date.now() + 60_000) },
      });
      const out = await advanceHandover(ctx, s.h.id, {}, depsOf(newFake(), revoke));
      assert.match(out.steps[0].message ?? "", /ใหม่กว่า/);

      // revoked connection
      const r = await start();
      await prisma.wbWpConnection.update({ where: { id: r.conn.id }, data: { status: "REVOKED", appPasswordEnc: "" } });
      const out2 = await advanceHandover(ctx, r.h.id, {}, depsOf(newFake(), revoke));
      assert.match(out2.steps[0].message ?? "", /ถูกยกเลิก/);

      // a failed precheck resumes from the precheck once the cause is gone
      const { h } = await start();
      const f = newFake({ drift: true });
      const d = depsOf(f, revoke);
      assert.equal((await advanceHandover(ctx, h.id, {}, d)).status, "INCOMPLETE");
      f.drift = false;
      assert.equal((await advanceHandover(ctx, h.id, {}, d)).status, "NEEDS_CONFIRMATION");
    });

    await test("a lost disconnect answer (404) counts as done", async () => {
      const { h } = await start();
      const f = newFake({ disconnect: "lost" });
      const out = await advanceHandover(ctx, h.id, { confirm: "DISCONNECT" }, depsOf(f, revoke));
      assert.equal(out.steps[2].state, "done");
      assert.equal(out.steps[4].state, "done");
      assert.equal(out.needsConfirm, "REVOKE");
      // the UUID still comes from the introspect step
      f.me = 401;
      const end = await advanceHandover(ctx, h.id, { confirm: "REVOKE" }, depsOf(f, revoke));
      assert.equal(end.status, "DONE");
      assert.ok(f.calls.indexOf(`DELETE /wp-json/wp/v2/users/me/application-passwords/${UUID}`) !== -1);
    });

    await test("a failing disconnect stops with INCOMPLETE and asks the word again", async () => {
      const { h } = await start();
      const f = newFake({ disconnect: "error" });
      const out = await advanceHandover(ctx, h.id, { confirm: "DISCONNECT" }, depsOf(f, revoke));
      assert.equal(out.status, "INCOMPLETE");
      assert.equal(out.steps[2].state, "failed");
      const again = await advanceHandover(ctx, h.id, {}, depsOf(f, revoke));
      assert.equal(again.status, "NEEDS_CONFIRMATION");
      assert.equal(again.needsConfirm, "DISCONNECT");
    });

    await test("plugin delete refused gives skipped and the sequence continues", async () => {
      const { h } = await start();
      const f = newFake({ deleteStatus: 403 });
      const out = await advanceHandover(ctx, h.id, { confirm: "DISCONNECT" }, depsOf(f, revoke));
      assert.equal(out.steps[3].state, "skipped");
      assert.match(out.steps[3].message ?? "", /MarsOS Website Bridge/);
      assert.equal(out.steps[4].state, "done");
      assert.equal(out.needsConfirm, "REVOKE");
    });

    await test("verify still 200 gives INCOMPLETE; a later advance retries that step only", async () => {
      const { h, conn } = await start();
      const f = newFake({ me: 200 });
      const d = depsOf(f, revoke);
      await advanceHandover(ctx, h.id, { confirm: "DISCONNECT" }, d);
      const bad = await advanceHandover(ctx, h.id, { confirm: "REVOKE" }, d);
      assert.equal(bad.status, "INCOMPLETE");
      assert.equal(bad.steps[6].state, "failed");
      assert.match(bad.steps[6].message ?? "", /ยังใช้งานได้/);
      assert.equal(bad.verifiedAt, null);
      assert.equal((await prisma.wbWpConnection.findFirstOrThrow({ where: { id: conn.id } })).appPasswordEnc, "enc-secret");

      f.me = 401;
      f.calls.length = 0;
      const ok = await advanceHandover(ctx, h.id, {}, d);
      assert.equal(ok.status, "DONE");
      assert.deepEqual(f.calls, ["GET /wp-json/wp/v2/users/me"]);
      assert.equal((await prisma.wbWpConnection.findFirstOrThrow({ where: { id: conn.id } })).status, "REVOKED");
    });

    await test("without a known UUID the revoke step is skipped with a manual instruction", async () => {
      const { h } = await start();
      const f = newFake({ introspect: 404 });
      f.disconnect = "lost";
      const d = depsOf(f, revoke);
      const a = await advanceHandover(ctx, h.id, { confirm: "DISCONNECT" }, d);
      assert.equal(a.steps[1].state, "skipped");
      const b = await advanceHandover(ctx, h.id, { confirm: "REVOKE" }, d);
      assert.equal(b.steps[5].state, "skipped");
      assert.match(b.steps[5].message ?? "", /Application Password/);
      assert.equal(b.status, "INCOMPLETE"); // verify: the password still works
    });

    await test("two parallel advance calls: one is refused", async () => {
      const { h } = await start();
      const f = newFake({ delayMs: 80 });
      const d = depsOf(f, revoke);
      const res = await Promise.allSettled([advanceHandover(ctx, h.id, {}, d), advanceHandover(ctx, h.id, {}, d)]);
      const ok = res.filter((r) => r.status === "fulfilled").length;
      const bad = res.filter((r): r is PromiseRejectedResult => r.status === "rejected");
      assert.equal(ok, 1);
      assert.equal(bad.length, 1);
      assert.equal((bad[0].reason as { status?: number }).status, 409);
      assert.equal(f.calls.filter((c) => c === "drift").length, 1);
    });

    await test("another organization sees nothing; bad confirm word is refused", async () => {
      const { h } = await start();
      await assert.rejects(() => getHandover(otherOrgId, h.id), /ไม่พบ/);
      await assert.rejects(() => advanceHandover({ ...ctx, orgId: otherOrgId }, h.id, {}, depsOf(newFake(), revoke)), /ไม่พบ/);
      assert.equal((await listHandovers(otherOrgId)).length, 0);
      await assert.rejects(() => advanceHandover(ctx, h.id, { confirm: "NOPE" as never }, depsOf(newFake(), revoke)), /ไม่ถูกต้อง/);
      const all = await listHandovers(orgId);
      assert.ok(all.length > 0 && all.length <= 50);
    });
  } finally {
    await prisma.wbHandover.deleteMany({ where: { organizationId: orgId } });
    await prisma.wbDeployment.deleteMany({ where: { organizationId: orgId } });
    await prisma.wbProject.deleteMany({ where: { organizationId: orgId } });
    await prisma.wbWpConnection.deleteMany({ where: { organizationId: orgId } });
    await prisma.wbCustomer.deleteMany({ where: { organizationId: orgId } });
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.organization.deleteMany({ where: { id: orgId } });
    await prisma.$disconnect();
  }
}

void main();
