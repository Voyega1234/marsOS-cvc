/**
 * Visual QA (qa-server.ts) against the LOCAL database only, with a FAKE page fetch (no network, no WordPress).
 * Run: L='postgresql://postgres:localdev@127.0.0.1:15432/plans_seo_local?schema=plans_seo_pipeline' \
 *      DATABASE_URL="$L" DIRECT_URL="$L" npx tsx src/lib/website-builder/qa-server.itest.ts
 */
import test from "node:test";
import assert from "node:assert/strict";
import { WbError } from "./util";

async function rejectsWith(fn: () => Promise<unknown>, status: number): Promise<WbError> {
  try {
    await fn();
  } catch (e) {
    assert.ok(e instanceof WbError, `expected WbError, got ${String(e)}`);
    assert.equal(e.status, status, `status ${e.status}: ${e.message}`);
    return e;
  }
  assert.fail("expected a rejection");
}

async function main() {
  if (!(process.env.DATABASE_URL || "").includes("127.0.0.1") || !(process.env.DIRECT_URL || "").includes("127.0.0.1")) {
    console.error("Refused: DATABASE_URL and DIRECT_URL must both point at 127.0.0.1 (local database)");
    process.exit(1);
  }
  const { prisma } = await import("@/lib/prisma");
  const customers = await import("./customers-server");
  const projects = await import("./projects-server");
  const pages = await import("./pages-server");
  const { buildRenderContext } = await import("./render-server");
  const { renderPageHtml } = await import("./render/page");
  const qa = await import("./qa-server");
  const { EXAMPLE_TREE_INPUT } = await import("./tree/fixtures/example-tree");

  const stamp = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  const orgA = `itest-wbqa-orgA-${stamp}`;
  const orgB = `itest-wbqa-orgB-${stamp}`;
  const userId = `itest-wbqa-user-${stamp}`;
  const HEADING = "2b7d4f1";
  const ctx = { orgId: orgA, userId, role: "ADMIN", userName: "Staff Somchai", isAdmin: true };
  const WP_URL = "https://wp.example.test/home/";

  try {
    await prisma.organization.create({ data: { id: orgA, name: orgA, slug: orgA } });
    await prisma.user.create({ data: { id: userId, email: `${orgA}@itest.local`, organizationId: orgA } });

    const cust = await customers.createCustomer(orgA, userId, {
      name: "QA Co", industry: null, website: null, contactName: null, contactEmail: null, contactPhone: null, notes: null,
    });
    const proj = await projects.createProject(orgA, userId, { customerId: cust.id, name: "QA project", language: "th", siteType: null, brief: null });
    const home = await pages.createPage(orgA, userId, proj.id, {
      title: "หน้าแรก", slug: "home", isHome: true, doc: EXAMPLE_TREE_INPUT, seo: { title: "SEO หน้าแรก", metadesc: "", focuskw: "" },
    });
    const version = await pages.saveVersion(orgA, userId, home.id, { label: "push" });
    const conn = await prisma.wbWpConnection.create({
      data: { organizationId: orgA, customerId: cust.id, name: "Fake WP", siteUrl: "https://wp.example.test", username: "u", appPasswordEnc: "x", createdById: userId },
    });

    const mkDeployment = (over: { kind?: string; status?: string } = {}) =>
      prisma.wbDeployment.create({
        data: {
          organizationId: orgA, projectId: proj.id, connectionId: conn.id, kind: over.kind || "PREVIEW", status: over.status || "DONE", createdById: userId,
          result: JSON.stringify({
            report: {
              pages: [{ pageId: home.id, title: "หน้าแรก", slug: "home", wpId: 11, url: WP_URL, action: "created" }],
              kitChanged: false, seo: null, unpublished: 0, warnings: [],
            },
            pinned: { pages: [{ pageId: home.id, versionId: version.id }], approvalId: null, dsRevision: 1 },
          }),
        },
      });

    // The MarsOS render of the pinned version, wrapped into a theme page like WordPress would serve it.
    const rctx = await buildRenderContext(orgA, proj.id, "view");
    const got = (await pages.getVersion(orgA, home.id, version.id))!;
    const rendered = renderPageHtml(got.doc, rctx, { title: "SEO หน้าแรก", lang: "th", noindex: true });
    const inner = rendered.slice(rendered.indexOf("<body>") + 6, rendered.indexOf("</body>"));
    const wrap = (body: string, robots = '<meta name="robots" content="noindex, nofollow">') =>
      `<!DOCTYPE html><html><head><meta charset="utf-8">${robots}<title>SEO หน้าแรก - Fake Site</title></head><body>` +
      `<header><h2>Theme header</h2><a href="/">Home</a></header><main>${body}</main><footer>theme footer</footer></body></html>`;
    const headingText = (got.doc.nodes[HEADING].content as { text: string }).text;
    assert.ok(headingText && inner.indexOf(headingText.slice(0, 5)) >= 0);

    let served = wrap(inner);
    let status = 200;
    const calls: string[] = [];
    const deps = {
      fetchPage: async (org: string, connectionId: string, url: string) => {
        calls.push(`${org}|${connectionId}|${url}`);
        return { status, html: served };
      },
    };

    await test("getQa returns the plan and an empty state", async () => {
      const dep = await mkDeployment();
      const r = await qa.getQa(orgA, dep.id);
      assert.deepEqual(r.qa, { structural: null, visual: null, approval: null });
      assert.equal(r.plan.deploymentId, dep.id);
      assert.equal(r.plan.siteUrl, "https://wp.example.test");
      assert.deepEqual(r.plan.viewports, [1440, 768, 390]);
      assert.deepEqual(r.plan.pages, [{ pageId: home.id, title: "หน้าแรก", wpUrl: WP_URL, marsosPath: `/api/website-builder/pages/${home.id}/canvas` }]);
      await rejectsWith(() => qa.getQa(orgB, dep.id), 404);
    });

    await test("QA is refused on a deployment that is not DONE or is a rollback", async () => {
      const running = await mkDeployment({ status: "RUNNING" });
      await rejectsWith(() => qa.getQa(orgA, running.id), 409);
      await rejectsWith(() => qa.runStructuralQa(ctx, running.id, deps), 409);
      await rejectsWith(() => qa.saveVisualReport(ctx, running.id, {}), 409);
      await rejectsWith(() => qa.approveQa(ctx, running.id, { confirm: "APPROVE" }), 409);
      const rb = await mkDeployment({ kind: "ROLLBACK" });
      await rejectsWith(() => qa.runStructuralQa(ctx, rb.id, deps), 409);
    });

    await test("structural run: a faithful WordPress page passes; approval needs it and is cleared by a new run", async () => {
      const dep = await mkDeployment();
      await rejectsWith(() => qa.approveQa(ctx, dep.id, { confirm: "APPROVE" }), 409);
      await rejectsWith(() => qa.approveQa(ctx, dep.id, { confirm: "yes" }), 400);

      const out = await qa.runStructuralQa(ctx, dep.id, deps);
      assert.deepEqual(calls[calls.length - 1], `${orgA}|${conn.id}|${WP_URL}`);
      const bad = out.qa.structural!.pages[0].checks.filter((c) => !c.ok);
      assert.deepEqual(bad, []);
      assert.equal(out.qa.structural!.ok, true);
      assert.equal(out.qa.structural!.pages[0].httpStatus, 200);
      assert.ok(out.qa.structural!.pages[0].checks.some((c) => c.key === "title" && c.ok));

      // a failing pixel report needs a note
      const failing = {
        format: 1, ranAt: new Date().toISOString(), deploymentId: dep.id, threshold: 0.01, ok: true,
        pages: [{ pageId: home.id, title: "หน้าแรก", shots: [1440, 768, 390].map((viewport) => ({ viewport, diffRatio: 0.2, marsosHeight: 900, wpHeight: 950, note: null })) }],
      };
      const saved = await qa.saveVisualReport(ctx, dep.id, failing);
      assert.equal(saved.qa.visual!.ok, false);
      await rejectsWith(() => qa.approveQa(ctx, dep.id, { confirm: "APPROVE" }), 409);
      await rejectsWith(() => qa.approveQa(ctx, dep.id, { confirm: "APPROVE", note: "   " }), 409);
      const approved = await qa.approveQa(ctx, dep.id, { confirm: "APPROVE", note: "ฟอนต์ต่างกัน ยอมรับได้" });
      assert.equal(approved.qa.approval!.approvedById, userId);
      assert.equal(approved.qa.approval!.approvedByName, "Staff Somchai");
      assert.equal(approved.qa.approval!.note, "ฟอนต์ต่างกัน ยอมรับได้");
      assert.equal((await qa.getQa(orgA, dep.id)).qa.approval!.approvedById, userId);

      // a new run replaces the structural report and clears the approval; the visual report stays
      const again = await qa.runStructuralQa(ctx, dep.id, deps);
      assert.equal(again.qa.approval, null);
      assert.equal(again.qa.visual!.ok, false);
      const row = await prisma.wbDeployment.findFirstOrThrow({ where: { id: dep.id } });
      assert.equal(JSON.parse(row.qa).approval, null);
      assert.equal(row.status, "DONE");

      // a passing visual report: no note needed; uploading it clears the approval again
      await qa.approveQa(ctx, dep.id, { confirm: "APPROVE" }).then(
        () => assert.fail("visual failing still needs a note"),
        (e) => assert.equal((e as WbError).status, 409),
      );
      const good = { ...failing, ok: false, pages: [{ ...failing.pages[0], shots: failing.pages[0].shots.map((s) => ({ ...s, diffRatio: 0.001 })) }] };
      const s2 = await qa.saveVisualReport(ctx, dep.id, good);
      assert.equal(s2.qa.visual!.ok, true);
      const a2 = await qa.approveQa(ctx, dep.id, { confirm: "APPROVE" });
      assert.ok(a2.qa.approval);
      const s3 = await qa.saveVisualReport(ctx, dep.id, good);
      assert.equal(s3.qa.approval, null);
    });

    await test("structural run: a changed heading fails with an excerpt; a missing page gets status 0; wrong noindex fails", async () => {
      const dep = await mkDeployment();
      served = wrap(inner.replace(headingText, headingText + " (แก้ในเว็บ)"));
      const out = await qa.runStructuralQa(ctx, dep.id, deps);
      assert.equal(out.qa.structural!.ok, false);
      const page = out.qa.structural!.pages[0];
      assert.equal(page.ok, false);
      const text = page.checks.find((c) => c.key === "text")!;
      assert.equal(text.ok, false);
      assert.ok(text.actual.indexOf("แก้ในเว็บ") >= 0 && text.actual.length <= 200);
      await rejectsWith(() => qa.approveQa(ctx, dep.id, { confirm: "APPROVE" }), 409);

      served = wrap(inner, "");
      const open = await qa.runStructuralQa(ctx, dep.id, deps);
      const noindex = open.qa.structural!.pages[0].checks.find((c) => c.key === "noindex")!;
      assert.equal(noindex.ok, false);

      status = 404;
      const gone = await qa.runStructuralQa(ctx, dep.id, deps);
      assert.equal(gone.qa.structural!.pages[0].httpStatus, 404);
      assert.equal(gone.qa.structural!.ok, false);

      const boom = await qa.runStructuralQa(ctx, dep.id, { fetchPage: async () => { throw new WbError("เว็บปลายทางไม่อนุญาต", 400); } });
      assert.equal(boom.qa.structural!.pages[0].httpStatus, 0);
      assert.equal(boom.qa.structural!.pages[0].ok, false);
      status = 200;
      served = wrap(inner);
    });

    await test("the time budget leaves the rest as not fetched", async () => {
      const dep = await mkDeployment();
      let t = 0;
      const r = await qa.runStructuralQa(ctx, dep.id, { ...deps, now: () => (t += 50_000) });
      assert.equal(r.qa.structural!.pages[0].httpStatus, 0);
      assert.equal(r.qa.structural!.ok, false);
    });

    await test("visual report: wrong deploymentId, unknown page and bad numbers are refused", async () => {
      const dep = await mkDeployment();
      const other = await mkDeployment();
      const shots = [1440, 768, 390].map((viewport) => ({ viewport, diffRatio: 0.001, marsosHeight: 1, wpHeight: 1, note: null }));
      const base = { format: 1, ranAt: new Date().toISOString(), deploymentId: dep.id, threshold: 0.05, ok: true, pages: [{ pageId: home.id, title: "x", shots }] };
      await rejectsWith(() => qa.saveVisualReport(ctx, other.id, base), 400);
      await rejectsWith(() => qa.saveVisualReport(ctx, dep.id, { ...base, pages: [{ pageId: "nope", title: "x", shots }] }), 400);
      await rejectsWith(() => qa.saveVisualReport(ctx, dep.id, { ...base, threshold: 4 }), 400);
      await rejectsWith(() => qa.saveVisualReport({ ...ctx, orgId: orgB }, dep.id, base), 404);
      const ok = await qa.saveVisualReport(ctx, dep.id, base);
      assert.equal(ok.qa.visual!.ok, true);
      assert.equal(ok.qa.structural, null);
    });
  } finally {
    for (const org of [orgA, orgB]) {
      const where = { organizationId: org };
      await prisma.wbDeployment.deleteMany({ where });
      await prisma.wbWpConnection.deleteMany({ where });
      await prisma.wbPageVersion.deleteMany({ where });
      await prisma.wbPage.deleteMany({ where });
      await prisma.wbDesignSystem.deleteMany({ where });
      await prisma.wbProject.deleteMany({ where });
      await prisma.wbCompanyProfile.deleteMany({ where });
      await prisma.wbCustomer.deleteMany({ where });
    }
    await prisma.user.deleteMany({ where: { id: userId } });
    await prisma.organization.deleteMany({ where: { id: orgA } });
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
