/**
 * Canvas render context, editor context and CSP against the LOCAL database only.
 * Run: L='postgresql://postgres:localdev@127.0.0.1:15432/plans_seo_local?schema=plans_seo_pipeline' \
 *      DATABASE_URL="$L" DIRECT_URL="$L" npx tsx src/lib/website-builder/render-server.itest.ts
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { WbError } from "./util";

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

async function main() {
  if (!(process.env.DATABASE_URL || "").includes("127.0.0.1") || !(process.env.DIRECT_URL || "").includes("127.0.0.1")) {
    console.error("Refused: DATABASE_URL and DIRECT_URL must both point at 127.0.0.1 (local database)");
    process.exit(1);
  }
  const { prisma } = await import("@/lib/prisma");
  const customers = await import("./customers-server");
  const projects = await import("./projects-server");
  const pages = await import("./pages-server");
  const assets = await import("./assets-server");
  const rs = await import("./render-server");
  const { EDIT_BRIDGE_SCRIPT } = await import("./render/bridge");

  const stamp = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  const orgA = `itest-wbr-orgA-${stamp}`;
  const orgB = `itest-wbr-orgB-${stamp}`;
  const user = `itest-wbr-user-${stamp}`;
  const custInput = { name: "Render Co", industry: null, website: null, contactName: null, contactEmail: null, contactPhone: null, notes: null };

  try {
    const cust = await customers.createCustomer(orgA, user, custInput);
    const projA1 = await projects.createProject(orgA, user, { customerId: cust.id, name: "P1", language: "both", siteType: null, brief: null });
    const projA2 = await projects.createProject(orgA, user, { customerId: cust.id, name: "P2", language: "en", siteType: null, brief: null });
    const custB = await customers.createCustomer(orgB, user, custInput);
    await projects.createProject(orgB, user, { customerId: custB.id, name: "PB", language: "th", siteType: null, brief: null });

    const own = await assets.createAsset(orgA, user, { bytes: PNG_1X1, name: "own.png", mimeType: "image/png", kind: "IMAGE", projectId: projA1.id });
    const foreign = await assets.createAsset(orgB, user, { bytes: PNG_1X1, name: "b.png", mimeType: "image/png", kind: "IMAGE" });
    await prisma.wbAsset.update({ where: { id: own.id }, data: { alt: "Own alt" } });

    const second = await pages.createPage(orgA, user, projA1.id, { title: "Second", slug: "second" });
    const home = await pages.createPage(orgA, user, projA1.id, { title: "Home", slug: "home", isHome: true });
    const third = await pages.createPage(orgA, user, projA1.id, { title: "Third", slug: "third" });
    await prisma.wbPage.update({ where: { id: second.id }, data: { sortOrder: 2 } });
    await prisma.wbPage.update({ where: { id: third.id }, data: { sortOrder: 1 } });
    const otherProjectPage = await pages.createPage(orgA, user, projA2.id, { title: "Other", slug: "other" });

    await test("buildRenderContext: own asset resolves, another organisation's asset does not", async () => {
      const ctx = await rs.buildRenderContext(orgA, projA1.id, "view");
      assert.equal(ctx.mode, "view");
      assert.deepEqual(ctx.assetUrl(own.id), { url: `/api/website-builder/assets/${own.id}`, alt: "Own alt", width: 1, height: 1 });
      assert.equal(ctx.assetUrl(foreign.id), undefined);
      assert.equal(ctx.assetUrl("nope"), undefined);
      assert.ok(Object.keys(ctx.ds.colors).length > 0);
    });

    await test("buildRenderContext: linkUrl default, custom linkBase, other project and unknown pages refused", async () => {
      const ctx = await rs.buildRenderContext(orgA, projA1.id, "edit");
      assert.equal(ctx.mode, "edit");
      assert.equal(ctx.linkUrl(home.id), `/api/website-builder/pages/${home.id}/canvas?mode=view`);
      assert.equal(ctx.linkUrl(otherProjectPage.id), undefined);
      assert.equal(ctx.linkUrl("nope"), undefined);
      const custom = await rs.buildRenderContext(orgA, projA1.id, "view", { linkBase: (id) => "/x/" + id });
      assert.equal(custom.linkUrl(home.id), "/x/" + home.id);
      assert.equal(custom.linkUrl(otherProjectPage.id), undefined);
    });

    await test("buildRenderContext / loadEditorContext: project of another organisation is 404", async () => {
      await assert.rejects(() => rs.buildRenderContext(orgB, projA1.id, "view"), (e: unknown) => e instanceof WbError && e.status === 404);
      await assert.rejects(() => rs.loadEditorContext(orgB, projA1.id), (e: unknown) => e instanceof WbError && e.status === 404);
    });

    await test("loadEditorContext: token ids, assets, pages in order, locked", async () => {
      const c = await rs.loadEditorContext(orgA, projA1.id);
      ["color.primary", "color.onPrimary", "type.h1", "type.button", "space.section", "space.radius"].forEach((t) => {
        assert.ok(c.tokenIds.indexOf(t) !== -1, t);
      });
      assert.equal(c.tokenIds.length, 18);
      assert.equal(new Set(c.tokenIds).size, 18);
      assert.deepEqual(c.pages.map((p) => p.id), [home.id, third.id, second.id]);
      assert.deepEqual(c.pages[0], { id: home.id, title: "Home", slug: "home", isHome: true });
      assert.equal(c.assets.length, 1);
      assert.deepEqual(c.assets[0], {
        id: own.id, name: "own.png", mimeType: "image/png", width: 1, height: 1, alt: "Own alt", url: `/api/website-builder/assets/${own.id}`,
      });
      assert.equal(c.locked, false);
      await prisma.wbProject.update({ where: { id: projA2.id }, data: { lockedAt: new Date() } });
      const c2 = await rs.loadEditorContext(orgA, projA2.id);
      assert.equal(c2.locked, true);
      assert.equal(c2.assets.length, 0, "another project's asset is not listed");
    });

    await test("canvasCsp and bridgeScriptHash", () => {
      const hash = createHash("sha256").update(EDIT_BRIDGE_SCRIPT, "utf8").digest("base64");
      assert.equal(rs.bridgeScriptHash(), hash);
      const view = rs.canvasCsp("view");
      assert.ok(view.indexOf("script-src 'none'") !== -1);
      assert.ok(view.indexOf("'sha256-") === -1);
      const edit = rs.canvasCsp("edit");
      assert.ok(edit.indexOf(`script-src 'sha256-${hash}'`) !== -1);
      assert.equal(
        edit,
        `default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline' https://fonts.googleapis.com https://cdnjs.cloudflare.com; font-src https://fonts.gstatic.com https://cdnjs.cloudflare.com; script-src 'sha256-${hash}'; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'`,
      );
      assert.equal(view, edit.replace(`script-src 'sha256-${hash}'`, "script-src 'none'"));
    });

    await test("renderCanvasHtml: noindex, lang from the project, bridge only in edit, 404 across organisations", async () => {
      const v = await rs.renderCanvasHtml(orgA, home.id, "view");
      assert.ok(v.indexOf('<meta name="robots" content="noindex, nofollow">') !== -1);
      assert.ok(v.indexOf('<html lang="th">') !== -1, "language both counts as th");
      assert.ok(v.indexOf("<script") === -1);
      assert.ok(v.indexOf('<style id="wb-css">') !== -1);
      const e = await rs.renderCanvasHtml(orgA, home.id, "edit");
      assert.ok(e.indexOf("<script>" + EDIT_BRIDGE_SCRIPT + "</script>") !== -1);
      const en = await rs.renderCanvasHtml(orgA, otherProjectPage.id, "view");
      assert.ok(en.indexOf('<html lang="en">') !== -1);
      await assert.rejects(() => rs.renderCanvasHtml(orgB, home.id, "view"), (x: unknown) => x instanceof pages.PageError && x.status === 404);
    });
  } finally {
    for (const org of [orgA, orgB]) {
      const where = { organizationId: org };
      await prisma.wbAssetBlob.deleteMany({ where });
      await prisma.wbAsset.deleteMany({ where });
      await prisma.wbPageVersion.deleteMany({ where });
      await prisma.wbPage.deleteMany({ where });
      await prisma.wbDesignSystem.deleteMany({ where });
      await prisma.wbProject.deleteMany({ where });
      await prisma.wbCompanyProfile.deleteMany({ where });
      await prisma.wbCustomer.deleteMany({ where });
    }
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
