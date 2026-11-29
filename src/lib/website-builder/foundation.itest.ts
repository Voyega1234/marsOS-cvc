/**
 * Website Builder foundation against the LOCAL database only.
 * Run: L='postgresql://postgres:localdev@127.0.0.1:15432/plans_seo_local?schema=plans_seo_pipeline' \
 *      DATABASE_URL="$L" DIRECT_URL="$L" npx tsx src/lib/website-builder/foundation.itest.ts
 *
 * The *-server files import nothing from @/lib/auth, so no react.cache shim is needed here.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { WbError } from "./util";

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

async function rejectsWith(fn: () => Promise<unknown>, status: number): Promise<WbError> {
  try {
    await fn();
  } catch (e) {
    assert.ok(e instanceof WbError, `expected WbError, got ${String(e)}`);
    assert.equal(e.status, status);
    return e;
  }
  assert.fail("expected a rejection");
}

async function main() {
  if (!(process.env.DATABASE_URL || "").includes("127.0.0.1") || !(process.env.DIRECT_URL || "").includes("127.0.0.1")) {
    console.error("Refused: DATABASE_URL and DIRECT_URL must both point at 127.0.0.1 (local database)");
    process.exit(1);
  }
  // Only a throw-away key for this local run, set before crypto is first used.
  process.env.WP_ENCRYPTION_KEY = process.env.WP_ENCRYPTION_KEY || "itest-wb-not-a-real-key";

  const { prisma } = await import("@/lib/prisma");
  const customers = await import("./customers-server");
  const projects = await import("./projects-server");
  const connections = await import("./connections-server");
  const settings = await import("./settings-server");
  const assets = await import("./assets-server");
  const overview = await import("./overview-server");
  const { decrypt } = await import("@/lib/crypto");

  const stamp = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  const orgA = `itest-wb-orgA-${stamp}`;
  const orgB = `itest-wb-orgB-${stamp}`;
  const user = `itest-wb-user-${stamp}`;

  try {
    await test("customers: create / list / update / archive / unarchive", async () => {
      const c = await customers.createCustomer(orgA, user, {
        name: "Acme", industry: "Retail", website: "https://acme.test", contactName: null, contactEmail: "a@acme.test", contactPhone: null, notes: null,
      });
      assert.equal(c.status, "ACTIVE");
      const list = await customers.listCustomers(orgA, { q: "acm" });
      assert.equal(list.length, 1);
      assert.equal(list[0].projectCount, 0);
      const u = await customers.updateCustomer(orgA, c.id, { name: "Acme Co", notes: "n" });
      assert.equal(u.name, "Acme Co");
      assert.equal(u.notes, "n");
      assert.equal((await customers.archiveCustomer(orgA, c.id)).status, "ARCHIVED");
      assert.equal((await customers.listCustomers(orgA, { status: "ACTIVE" })).length, 0);
      assert.equal((await customers.listCustomers(orgA, { status: "ARCHIVED" })).length, 1);
      assert.equal((await customers.unarchiveCustomer(orgA, c.id)).status, "ACTIVE");
      await rejectsWith(() => customers.updateCustomer(orgA, "nope", { name: "x" }), 404);
    });

    const custA = (await customers.listCustomers(orgA))[0];

    await test("profile: empty default, upsert twice keeps one row", async () => {
      const empty = await customers.getProfile(orgA, custA.id);
      assert.equal(empty.businessSummary, "");
      assert.deepEqual(empty.services, []);
      const base = {
        businessSummary: "We sell things", services: ["a", "b"], targetAudience: "everyone", toneOfVoice: "warm",
        sellingPoints: ["fast"], brandColors: [{ name: "Main", value: "navy" }], brandFonts: ["Prompt"], logoAssetId: null,
        sourceNotes: "notes", sourceUrls: ["https://acme.test/about"],
      };
      const p1 = await customers.upsertProfile(orgA, user, custA.id, base);
      assert.deepEqual(p1.services, ["a", "b"]);
      assert.deepEqual(p1.brandColors, [{ name: "Main", value: "navy" }]);
      const p2 = await customers.upsertProfile(orgA, user, custA.id, { ...base, businessSummary: "Changed" });
      assert.equal(p2.businessSummary, "Changed");
      assert.equal(await prisma.wbCompanyProfile.count({ where: { organizationId: orgA, customerId: custA.id } }), 1);
      await rejectsWith(() => customers.upsertProfile(orgB, user, custA.id, base), 404); // other org
      await rejectsWith(() => customers.upsertProfile(orgA, user, custA.id, { ...base, logoAssetId: "missing" }), 400);
    });

    let projectId = "";
    await test("projects: create makes a design system; revision and 409", async () => {
      await rejectsWith(() => projects.createProject(orgB, user, { customerId: custA.id, name: "X", language: "th", siteType: null, brief: null }), 404);
      const p = await projects.createProject(orgA, user, { customerId: custA.id, name: "Site 1", language: "th", siteType: "company", brief: "b" });
      projectId = p.id;
      assert.equal(p.status, "DRAFT");
      assert.equal(p.revision, 0);
      assert.equal(p.customerName, "Acme Co");
      assert.equal(await prisma.wbDesignSystem.count({ where: { organizationId: orgA, projectId } }), 1);

      const u1 = await projects.updateProject(orgA, projectId, { name: "Site One", expectedRevision: 0 });
      assert.equal(u1.revision, 1);
      assert.equal(u1.name, "Site One");
      const e = await rejectsWith(() => projects.updateProject(orgA, projectId, { name: "Stale", expectedRevision: 0 }), 409);
      assert.equal(e.message, "มีคนแก้ไขข้อมูลนี้ไปก่อนแล้ว กรุณาโหลดใหม่");
      const u2 = await projects.updateProject(orgA, projectId, { brief: "new" });
      assert.equal(u2.revision, 2);

      const list = await projects.listProjects(orgA, { customerId: custA.id });
      assert.equal(list.length, 1);
      assert.equal(list[0].pageCount, 0);
      assert.equal((await customers.listCustomers(orgA))[0].projectCount, 1);

      const progress = await projects.getProjectProgress(orgA, u2);
      assert.equal(progress.hasProfile, true);
      assert.equal(progress.pageCount, 0);
    });

    await test("projects: archive and bring back by hand before approval only; other statuses cannot be changed by hand", async () => {
      assert.equal((await projects.archiveProject(orgA, projectId)).status, "ARCHIVED");
      assert.equal((await projects.unarchiveProject(orgA, projectId)).status, "DRAFT");
      // A project the client has not approved yet can be archived from any of the three early statuses.
      for (const early of ["DESIGNING", "IN_REVIEW"]) {
        await prisma.wbProject.updateMany({ where: { id: projectId, organizationId: orgA }, data: { status: early } });
        // Asking for DRAFT by hand changes nothing: the early statuses follow the pages and the review links.
        assert.equal((await projects.updateProject(orgA, projectId, { status: "DRAFT" })).status, early);
        assert.equal((await projects.archiveProject(orgA, projectId)).status, "ARCHIVED");
        // No page in this project, so it comes back as DRAFT.
        assert.equal((await projects.unarchiveProject(orgA, projectId)).status, "DRAFT");
      }
      for (const late of ["APPROVED", "DEPLOYED", "HANDED_OVER"]) {
        await prisma.wbProject.updateMany({ where: { id: projectId, organizationId: orgA }, data: { status: late } });
        await rejectsWith(() => projects.archiveProject(orgA, projectId), 409);
      }
      await prisma.wbProject.updateMany({ where: { id: projectId, organizationId: orgA }, data: { status: "DRAFT" } });
    });

    await test("cross-org isolation: org B cannot read or change org A rows", async () => {
      assert.equal(await customers.getCustomer(orgB, custA.id), null);
      assert.equal(await customers.getCustomerDetail(orgB, custA.id), null);
      assert.equal((await customers.listCustomers(orgB)).length, 0);
      await rejectsWith(() => customers.updateCustomer(orgB, custA.id, { name: "hacked" }), 404);
      assert.equal(await projects.getProject(orgB, projectId), null);
      assert.equal((await projects.listProjects(orgB)).length, 0);
      await rejectsWith(() => projects.updateProject(orgB, projectId, { name: "hacked" }), 404);
      assert.equal((await customers.getCustomer(orgA, custA.id))?.name, "Acme Co");
      assert.equal((await projects.getProject(orgA, projectId))?.name, "Site One");
      const ov = await overview.getOverview(orgB);
      assert.equal(ov.customersActive, 0);
      assert.equal(ov.projectsTotal, 0);
    });

    await test("overview counts", async () => {
      const ov = await overview.getOverview(orgA);
      assert.equal(ov.customersActive, 1);
      assert.equal(ov.projectsByStatus.DRAFT, 1);
      assert.equal(ov.projectsTotal, 1);
      assert.equal(ov.pendingApprovals, 0);
      assert.equal(ov.recentProjects.length, 1);
    });

    let connId = "";
    await test("connections: password encrypted, never listed, revoke wipes", async () => {
      await rejectsWith(() => connections.createConnection(orgA, user, {
        name: "Bad", role: "DESTINATION", customerId: null, siteUrl: "http://example.com", username: "admin", appPassword: "pw",
      }), 400);
      const c = await connections.createConnection(orgA, user, {
        name: "Prod", role: "DESTINATION", customerId: custA.id, siteUrl: "https://93.184.216.34", username: "administrator", appPassword: "abcd1234efgh",
      });
      connId = c.id;
      assert.equal(c.status, "UNVERIFIED");
      assert.equal(c.hasPassword, true);
      assert.equal(c.customerName, "Acme Co");
      assert.notEqual(c.usernameMasked, "administrator");

      const raw = await prisma.wbWpConnection.findFirstOrThrow({ where: { id: connId } });
      assert.notEqual(raw.appPasswordEnc, "abcd1234efgh");
      assert.ok(!raw.appPasswordEnc.includes("abcd1234efgh"));
      assert.equal(decrypt(raw.appPasswordEnc), "abcd1234efgh");

      const list = await connections.listConnections(orgA);
      assert.equal(list.length, 1);
      const json = JSON.stringify(list);
      assert.ok(!json.includes("appPasswordEnc") && !json.includes("bridgeKeyEnc") && !json.includes("abcd1234efgh") && !json.includes(raw.appPasswordEnc));
      assert.equal((await connections.listConnections(orgB)).length, 0);
      await rejectsWith(() => connections.revokeConnection(orgB, connId), 404);
      await rejectsWith(() => connections.testConnection(orgB, connId), 404);

      const renamed = await connections.updateConnection(orgA, connId, { name: "Prod 2", role: "PREVIEW" });
      assert.equal(renamed.role, "PREVIEW");
      const pw = await connections.replacePassword(orgA, connId, "newpassword99");
      assert.equal(pw.status, "UNVERIFIED");
      const raw2 = await prisma.wbWpConnection.findFirstOrThrow({ where: { id: connId } });
      assert.notEqual(raw2.appPasswordEnc, raw.appPasswordEnc);
      assert.equal(decrypt(raw2.appPasswordEnc), "newpassword99");

      await rejectsWith(() => connections.revokeConnection(orgA, connId, { userId: "someone-else", isAdmin: false }), 403);
      const r = await connections.revokeConnection(orgA, connId, { userId: user, isAdmin: false });
      assert.equal(r.status, "REVOKED");
      assert.equal(r.hasPassword, false);
      assert.ok(r.revokedAt);
      const wiped = await prisma.wbWpConnection.findFirstOrThrow({ where: { id: connId } });
      assert.equal(wiped.appPasswordEnc, "");
      assert.equal(wiped.bridgeKeyEnc, "");
      await rejectsWith(() => connections.testConnection(orgA, connId), 409);
      await rejectsWith(() => connections.replacePassword(orgA, connId, "x"), 409);
    });

    await test("settings: defaults, admin put, non-admin 403, isolation", async () => {
      const d = await settings.getSettings(orgA);
      assert.deepEqual(d, { defaultLanguage: "th", previewLinkDays: 14, maxHomepageVariants: 3, autosaveSeconds: 15 });
      const next = { defaultLanguage: "both" as const, previewLinkDays: 30, maxHomepageVariants: 2, autosaveSeconds: 60 };
      await rejectsWith(() => settings.putSettings(orgA, false, next), 403);
      assert.deepEqual(await settings.getSettings(orgA), d);
      assert.deepEqual(await settings.putSettings(orgA, true, next), next);
      assert.deepEqual(await settings.putSettings(orgA, true, { ...next, previewLinkDays: 7 }), { ...next, previewLinkDays: 7 });
      assert.equal(await prisma.wbSetting.count({ where: { organizationId: orgA } }), 4);
      assert.deepEqual(await settings.getSettings(orgB), d);
    });

    await test("assets: create / dedupe / read / isolation / delete; fake PNG rejected", async () => {
      const a = await assets.createAsset(orgA, user, { bytes: PNG_1X1, name: "../logo.png", mimeType: "image/png", kind: "LOGO", customerId: custA.id });
      assert.equal(a.mimeType, "image/png");
      assert.equal(a.sizeBytes, PNG_1X1.length);
      assert.equal(a.name, "logo.png");
      const meta = await prisma.wbAsset.findFirstOrThrow({ where: { id: a.id } });
      assert.equal(meta.width, 1);
      assert.equal(meta.height, 1);

      const again = await assets.createAsset(orgA, user, { bytes: PNG_1X1, name: "other.png", mimeType: "image/png", kind: "IMAGE" });
      assert.equal(again.id, a.id); // dedupe by (org, sha256)
      assert.equal(await prisma.wbAsset.count({ where: { organizationId: orgA } }), 1);

      const read = await assets.readAsset(orgA, a.id);
      assert.ok(read);
      assert.deepEqual(Buffer.from(read.data), PNG_1X1);
      assert.equal(await assets.readAsset(orgB, a.id), null);
      assert.equal(await assets.getAsset(orgB, a.id), null);
      assert.equal(await assets.deleteAsset(orgB, a.id), false);

      // the same bytes in another org are a separate asset
      const b = await assets.createAsset(orgB, user, { bytes: PNG_1X1, name: "b.png", mimeType: "image/png", kind: "IMAGE" });
      assert.notEqual(b.id, a.id);

      await rejectsWith(() => assets.createAsset(orgA, user, { bytes: Buffer.from("<svg onload=alert(1)>"), name: "x.png", mimeType: "image/png", kind: "IMAGE" }), 415);
      await rejectsWith(() => assets.createAsset(orgA, user, { bytes: PNG_1X1, name: "x.svg", mimeType: "image/svg+xml", kind: "IMAGE" }), 415);
      await rejectsWith(() => assets.createAsset(orgA, user, { bytes: PNG_1X1, name: "x.png", mimeType: "image/jpeg", kind: "IMAGE" }), 415);
      await rejectsWith(() => assets.createAsset(orgA, user, { bytes: PNG_1X1, name: "x.png", mimeType: "image/png", kind: "PACKAGE" }), 400);
      await rejectsWith(() => assets.createAsset(orgA, user, { bytes: PNG_1X1, name: "x.png", mimeType: "image/png", kind: "IMAGE", projectId: "missing" }), 404);
      await rejectsWith(() => assets.createAsset(orgA, user, { bytes: Buffer.alloc(4 * 1024 * 1024 + 1, 1), name: "x.png", mimeType: "image/png", kind: "IMAGE" }), 413);

      // use it as the profile logo, then delete: the profile logo is cleared
      const prof = await customers.getProfile(orgA, custA.id);
      await customers.upsertProfile(orgA, user, custA.id, { ...prof, logoAssetId: a.id });
      assert.equal((await customers.getProfile(orgA, custA.id)).logoAssetId, a.id);
      assert.equal(await assets.deleteAsset(orgA, a.id), true);
      assert.equal(await assets.readAsset(orgA, a.id), null);
      assert.equal(await prisma.wbAssetBlob.count({ where: { id: a.id } }), 0);
      assert.equal((await customers.getProfile(orgA, custA.id)).logoAssetId, null);
    });
  } finally {
    for (const org of [orgA, orgB]) {
      const where = { organizationId: org };
      await prisma.wbAssetBlob.deleteMany({ where });
      await prisma.wbAsset.deleteMany({ where });
      await prisma.wbSetting.deleteMany({ where });
      await prisma.wbWpConnection.deleteMany({ where });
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
