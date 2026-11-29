/**
 * Website Builder page storage against the LOCAL database only.
 * Run: L='postgresql://postgres:localdev@127.0.0.1:15432/plans_seo_local?schema=plans_seo_pipeline' \
 *      DATABASE_URL="$L" DIRECT_URL="$L" npx tsx src/lib/website-builder/pages.itest.ts
 */
import test from "node:test";
import assert from "node:assert/strict";
import { WbError } from "./util";
import type { WbPatch } from "./tree/patch-types";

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
  const { EXAMPLE_TREE_INPUT } = await import("./tree/fixtures/example-tree");

  const stamp = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  const orgA = `itest-wbp-orgA-${stamp}`;
  const orgB = `itest-wbp-orgB-${stamp}`;
  const user = `itest-wbp-user-${stamp}`;
  const HEADING = "2b7d4f1";

  try {
    const cust = await customers.createCustomer(orgA, user, {
      name: "Pages Co", industry: null, website: null, contactName: null, contactEmail: null, contactPhone: null, notes: null,
    });
    const proj = await projects.createProject(orgA, user, { customerId: cust.id, name: "Pages project", language: "th", siteType: null, brief: null });
    const projectId = proj.id;
    const exampleDoc = (pageId: string) => ({ ...EXAMPLE_TREE_INPUT, pageId });

    const makePatch = (pageId: string, baseRevision: number, doc: { nodes: Record<string, { h: string }> }, text: string): WbPatch => ({
      pageId, baseRevision, origin: "editor",
      ops: [{ op: "set", id: HEADING, path: "content.text", value: text, expectHash: doc.nodes[HEADING].h }],
    });

    await test("create: empty page and example tree re-keyed to the row id", async () => {
      const home = await pages.createPage(orgA, user, projectId, { title: "หน้าแรก", slug: "  Home Page ", isHome: true });
      assert.equal(home.slug, "home-page");
      assert.equal(home.revision, 0);
      assert.equal(home.isHome, true);
      const got = await pages.getPage(orgA, home.id);
      assert.ok(got);
      assert.equal(got.doc.pageId, home.id);
      assert.deepEqual(got.doc.roots, []);
      assert.equal(got.doc.settings.slug, "home-page");
      assert.deepEqual(got.seo, { title: "", metadesc: "", focuskw: "" });

      const thai = await pages.createPage(orgA, user, projectId, { title: "เกี่ยวกับเรา", slug: "เกี่ยวกับเรา" });
      assert.equal(thai.slug, "เกี่ยวกับเรา");
      assert.equal((await pages.getPage(orgA, thai.id))?.doc.settings.slug, "page");

      const withTree = await pages.createPage(orgA, user, projectId, {
        title: "Example", slug: "example", doc: exampleDoc("someone-elses-id"),
        seo: { title: "T", metadesc: "D", focuskw: "k", canonical: "https://example.test/x", noindex: true },
      });
      const full = await pages.getPage(orgA, withTree.id);
      assert.ok(full);
      assert.equal(full.doc.pageId, withTree.id);
      assert.equal(Object.keys(full.doc.nodes).length, Object.keys(EXAMPLE_TREE_INPUT.nodes).length);
      assert.equal(full.seo.noindex, true);

      const list = await pages.listPages(orgA, projectId);
      assert.deepEqual(list.map((p) => p.slug), ["home-page", "เกี่ยวกับเรา", "example"]);
      assert.equal("tree" in list[0], false);

      // validation of bad input
      await rejectsWith(() => pages.createPage(orgA, user, projectId, { title: "x", slug: "bad/slug" }), 400);
      await rejectsWith(() => pages.createPage(orgA, user, projectId, { title: "x", slug: "a".repeat(121) }), 400);
      await rejectsWith(() => pages.createPage(orgA, user, projectId, { title: "x", slug: "ok", seo: { canonical: "/relative" } }), 400);
      await rejectsWith(() => pages.createPage(orgA, user, projectId, { title: "x", slug: "ok", seo: { metadesc: "m".repeat(321) } }), 400);
      const bad = await rejectsWith(() => pages.createPage(orgA, user, projectId, { title: "x", slug: "ok", doc: { nope: true } }), 422);
      assert.ok(Array.isArray((bad as unknown as { extra: { issues: unknown[] } }).extra.issues));
    });

    await test("create: duplicate slug is 409", async () => {
      await rejectsWith(() => pages.createPage(orgA, user, projectId, { title: "Again", slug: "HOME-page" }), 409);
      assert.equal((await pages.listPages(orgA, projectId)).length, 3);
    });

    await test("isHome is unique per project", async () => {
      const before = (await pages.listPages(orgA, projectId)).find((p) => p.slug === "example");
      assert.ok(before);
      const updated = await pages.updatePageMeta(orgA, before.id, { isHome: true });
      assert.equal(updated.isHome, true);
      const homes = (await pages.listPages(orgA, projectId)).filter((p) => p.isHome);
      assert.equal(homes.length, 1);
      assert.equal(homes[0].id, before.id);
      const created = await pages.createPage(orgA, user, projectId, { title: "Landing", slug: "landing", isHome: true });
      const now = (await pages.listPages(orgA, projectId)).filter((p) => p.isHome);
      assert.deepEqual(now.map((p) => p.id), [created.id]);
      // meta update: slug clash, seo merge, settings
      await rejectsWith(() => pages.updatePageMeta(orgA, created.id, { slug: "example" }), 409);
      const m = await pages.updatePageMeta(orgA, created.id, { title: "Landing 2", seo: { metadesc: "hello" }, status: "READY", settings: { a: 1 }, sortOrder: 9 });
      assert.equal(m.title, "Landing 2");
      assert.equal(m.seo.metadesc, "hello");
      assert.equal(m.status, "READY");
      assert.deepEqual(m.settings, { a: 1 });
      assert.equal(m.sortOrder, 9);
      await rejectsWith(() => pages.updatePageMeta(orgA, created.id, { status: "NOPE" as never }), 400);
    });

    const target = (await pages.listPages(orgA, projectId)).find((p) => p.slug === "example");
    assert.ok(target);

    await test("patch: success bumps revision; stale revision is 409; rejected patch is 422 and leaves the tree alone", async () => {
      const first = await pages.getPage(orgA, target.id);
      assert.ok(first);
      const ok = await pages.applyPagePatch(orgA, user, target.id, { baseRevision: 0, patch: makePatch(target.id, 0, first.doc, "หัวข้อใหม่") });
      assert.equal(ok.revision, 1);
      assert.equal(ok.doc.revision, 1);
      assert.ok(ok.changed.indexOf(HEADING) >= 0);
      const second = await pages.getPage(orgA, target.id);
      assert.ok(second);
      assert.equal(second.page.revision, 1);
      assert.equal((second.doc.nodes[HEADING].content as { text?: string }).text, "หัวข้อใหม่");
      assert.equal(second.doc.treeHash, ok.doc.treeHash);

      const stale = await rejectsWith(() => pages.applyPagePatch(orgA, user, target.id, { baseRevision: 0, patch: makePatch(target.id, 0, first.doc, "x") }), 409);
      assert.equal((stale as unknown as { extra: { revision: number } }).extra.revision, 1);

      const rejected = await rejectsWith(
        () => pages.applyPagePatch(orgA, user, target.id, {
          baseRevision: 1,
          patch: { pageId: target.id, baseRevision: 1, origin: "editor", ops: [{ op: "insert", tempId: "t1", parentId: null, index: 0, node: { type: "no-such-widget" } }] },
        }),
        422,
      );
      assert.ok((rejected as unknown as { extra: { issues: unknown[] } }).extra.issues.length > 0);
      const after = await pages.getPage(orgA, target.id);
      assert.ok(after);
      assert.equal(after.page.revision, 1);
      assert.equal(after.doc.treeHash, second.doc.treeHash);

      // a patch for another page id is rejected too
      await rejectsWith(() => pages.applyPagePatch(orgA, user, target.id, { baseRevision: 1, patch: makePatch("other-page", 1, after.doc, "z") }), 422);
    });

    await test("replace tree: revision rule, pageId must match, invalid tree is 422", async () => {
      await rejectsWith(() => pages.replacePageTree(orgA, user, target.id, { baseRevision: 0, doc: exampleDoc(target.id) }), 409);
      await rejectsWith(() => pages.replacePageTree(orgA, user, target.id, { baseRevision: 1, doc: exampleDoc("another-id") }), 422);
      await rejectsWith(() => pages.replacePageTree(orgA, user, target.id, { baseRevision: 1, doc: { ...exampleDoc(target.id), roots: ["0000000"] } }), 422);
      assert.equal((await pages.getPage(orgA, target.id))?.page.revision, 1);
      const r = await pages.replacePageTree(orgA, user, target.id, { baseRevision: 1, doc: exampleDoc(target.id) });
      assert.equal(r.revision, 2);
      const got = await pages.getPage(orgA, target.id);
      assert.equal((got?.doc.nodes[HEADING].content as { text?: string }).text, (EXAMPLE_TREE_INPUT.nodes[HEADING].content as { text?: string }).text);
      assert.equal(got?.doc.revision, 2);
    });

    await test("versions: save, list, restore (restore saves the current state first)", async () => {
      const v1 = await pages.saveVersion(orgA, user, target.id, { label: "before edit" });
      assert.equal(v1.versionNo, 1);
      assert.equal(v1.reason, "MANUAL");
      const cur = await pages.getPage(orgA, target.id);
      assert.ok(cur);
      assert.equal(v1.treeHash, cur.doc.treeHash);
      await pages.applyPagePatch(orgA, user, target.id, { baseRevision: 2, patch: makePatch(target.id, 2, cur.doc, "แก้แล้ว") });
      const v2 = await pages.saveVersion(orgA, user, target.id, {});
      assert.equal(v2.versionNo, 2);
      const list = await pages.listVersions(orgA, target.id);
      assert.deepEqual(list.map((v) => v.versionNo), [2, 1]);
      assert.equal("tree" in list[0], false);

      const one = await pages.getVersion(orgA, target.id, v1.id);
      assert.ok(one);
      assert.equal(one.doc.treeHash, v1.treeHash);
      assert.equal(await pages.getVersion(orgA, target.id, "missing"), null);

      const restored = await pages.restoreVersion(orgA, user, target.id, v1.id);
      assert.equal(restored.page.revision, 4);
      assert.equal(restored.doc.treeHash, v1.treeHash);
      assert.equal(restored.doc.revision, 4);
      const after = await pages.listVersions(orgA, target.id);
      assert.equal(after.length, 3);
      assert.equal(after[0].reason, "RESTORE");
      await rejectsWith(() => pages.restoreVersion(orgA, user, target.id, "missing"), 404);
    });

    await test("bulk: append refuses an existing slug, replace swaps the project's pages", async () => {
      const proj2 = await projects.createProject(orgA, user, { customerId: cust.id, name: "Bulk project", language: "th", siteType: null, brief: null });
      const first = await pages.createPagesBulk(orgA, user, proj2.id, [
        { title: "Home", slug: "home", isHome: true }, { title: "About", slug: "about", doc: exampleDoc("x") },
      ], { mode: "append" });
      assert.deepEqual(first.map((p) => p.slug), ["home", "about"]);
      assert.deepEqual(first.map((p) => p.sortOrder), [0, 1]);
      await rejectsWith(() => pages.createPagesBulk(orgA, user, proj2.id, [{ title: "New", slug: "new" }, { title: "About", slug: "about" }], { mode: "append" }), 409);
      assert.equal((await pages.listPages(orgA, proj2.id)).length, 2);
      await rejectsWith(() => pages.createPagesBulk(orgA, user, proj2.id, [{ title: "A", slug: "dup" }, { title: "B", slug: "dup" }], { mode: "append" }), 409);
      const more = await pages.createPagesBulk(orgA, user, proj2.id, [{ title: "Blog", slug: "blog" }], { mode: "append" });
      assert.equal(more[0].sortOrder, 2);
      const aboutId = first[1].id;
      await pages.saveVersion(orgA, user, aboutId, {});
      const replaced = await pages.createPagesBulk(orgA, user, proj2.id, [{ title: "Only", slug: "only", isHome: true }], { mode: "replace" });
      assert.equal(replaced.length, 1);
      assert.deepEqual((await pages.listPages(orgA, proj2.id)).map((p) => p.slug), ["only"]);
      assert.equal(await prisma.wbPageVersion.count({ where: { pageId: aboutId } }), 0);
      // other project untouched
      assert.equal((await pages.listPages(orgA, projectId)).length, 4);
    });

    await test("lock: a locked or archived project refuses every mutation", async () => {
      const p3 = await projects.createProject(orgA, user, { customerId: cust.id, name: "Locked project", language: "th", siteType: null, brief: null });
      const pg = await pages.createPage(orgA, user, p3.id, { title: "Home", slug: "home" });
      const doc = (await pages.getPage(orgA, pg.id))!.doc;
      await prisma.wbProject.update({ where: { id: p3.id }, data: { lockedAt: new Date() } });
      const msg = "โปรเจกต์ถูกล็อกหลังลูกค้าอนุมัติแล้ว จึงแก้ไขหน้าไม่ได้";
      const e1 = await rejectsWith(() => pages.createPage(orgA, user, p3.id, { title: "More", slug: "more" }), 409);
      assert.equal(e1.message, msg);
      await rejectsWith(() => pages.createPagesBulk(orgA, user, p3.id, [{ title: "More", slug: "more" }], { mode: "replace" }), 409);
      await rejectsWith(() => pages.updatePageMeta(orgA, pg.id, { title: "No" }), 409);
      await rejectsWith(() => pages.deletePage(orgA, pg.id), 409);
      await rejectsWith(() => pages.applyPagePatch(orgA, user, pg.id, { baseRevision: 0, patch: { pageId: pg.id, baseRevision: 0, origin: "editor", ops: [{ op: "insert", tempId: "t1", parentId: null, index: 0, node: { type: "container" } }] } }), 409);
      await rejectsWith(() => pages.replacePageTree(orgA, user, pg.id, { baseRevision: 0, doc }), 409);
      await rejectsWith(() => pages.saveVersion(orgA, user, pg.id, {}), 409);
      // reads still work
      assert.ok(await pages.getPage(orgA, pg.id));
      assert.equal((await pages.listPages(orgA, p3.id)).length, 1);
      await prisma.wbProject.update({ where: { id: p3.id }, data: { lockedAt: null, status: "ARCHIVED" } });
      await rejectsWith(() => pages.createPage(orgA, user, p3.id, { title: "More", slug: "more" }), 409);
      await prisma.wbProject.update({ where: { id: p3.id }, data: { status: "DRAFT" } });
      await pages.deletePage(orgA, pg.id);
      assert.equal(await pages.getPage(orgA, pg.id), null);
    });

    await test("organization isolation: another org sees nothing and cannot mutate", async () => {
      const ver = (await pages.listVersions(orgA, target.id))[0];
      const doc = (await pages.getPage(orgA, target.id))!.doc;
      const rev = (await pages.getPage(orgA, target.id))!.page.revision;
      await rejectsWith(() => pages.listPages(orgB, projectId), 404);
      assert.equal(await pages.getPage(orgB, target.id), null);
      await rejectsWith(() => pages.createPage(orgB, user, projectId, { title: "x", slug: "x" }), 404);
      await rejectsWith(() => pages.updatePageMeta(orgB, target.id, { title: "hacked" }), 404);
      await rejectsWith(() => pages.deletePage(orgB, target.id), 404);
      await rejectsWith(() => pages.applyPagePatch(orgB, user, target.id, { baseRevision: rev, patch: makePatch(target.id, rev, doc, "x") }), 404);
      await rejectsWith(() => pages.replacePageTree(orgB, user, target.id, { baseRevision: rev, doc }), 404);
      await rejectsWith(() => pages.saveVersion(orgB, user, target.id, {}), 404);
      await rejectsWith(() => pages.listVersions(orgB, target.id), 404);
      assert.equal(await pages.getVersion(orgB, target.id, ver.id), null);
      await rejectsWith(() => pages.restoreVersion(orgB, user, target.id, ver.id), 404);
      await rejectsWith(() => pages.createPagesBulk(orgB, user, projectId, [{ title: "x", slug: "x" }], { mode: "replace" }), 404);
      const still = await pages.getPage(orgA, target.id);
      assert.equal(still?.page.title, "Example");
      assert.equal(still?.page.revision, rev);
    });
  } finally {
    for (const org of [orgA, orgB]) {
      const where = { organizationId: org };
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
