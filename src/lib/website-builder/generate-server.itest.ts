/**
 * One-click site generation against the LOCAL database only.
 * Run: L='postgresql://postgres:localdev@127.0.0.1:15432/plans_seo_local?schema=plans_seo_pipeline' \
 *      DATABASE_URL="$L" DIRECT_URL="$L" npx tsx src/lib/website-builder/generate-server.itest.ts
 */
import test from "node:test";
import assert from "node:assert/strict";
import { WbError } from "./util";

async function rejectsWith(fn: () => Promise<unknown>, status: number, code?: string): Promise<WbError> {
  try {
    await fn();
  } catch (e) {
    assert.ok(e instanceof WbError, `expected WbError, got ${String(e)}`);
    assert.equal(e.status, status, `status ${e.status}: ${e.message}`);
    if (code) assert.equal((e as { extra?: { code?: string } }).extra?.code, code);
    return e;
  }
  assert.fail("expected a rejection");
}

/** Every content.link.pageId found in a tree. */
function linkTargets(doc: { nodes: Record<string, { content?: unknown }> }): string[] {
  const out: string[] = [];
  for (const id of Object.keys(doc.nodes)) {
    const c = doc.nodes[id].content as { link?: { pageId?: unknown } } | undefined;
    if (c && c.link && typeof c.link.pageId === "string") out.push(c.link.pageId);
  }
  return out;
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
  const gen = await import("./generate-server");

  const stamp = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  const orgA = `itest-wbg-orgA-${stamp}`;
  const orgB = `itest-wbg-orgB-${stamp}`;
  const user = `itest-wbg-user-${stamp}`;

  const newProject = async (org: string, name: string) => {
    const cust = await customers.createCustomer(org, user, {
      name: `${name} Co`, industry: null, website: null, contactName: null, contactEmail: null, contactPhone: null, notes: null,
    });
    return projects.createProject(org, user, { customerId: cust.id, name, language: "th", siteType: "company", brief: null });
  };
  const newImage = (org: string, projectId: string | null, name: string) =>
    prisma.wbAsset.create({
      data: {
        organizationId: org, projectId, kind: "IMAGE", name, mimeType: "image/png", sizeBytes: 10,
        sha256: `itest-${stamp}-${name}`, createdById: user,
      },
    });

  try {
    const proj = await newProject(orgA, "Gen project");
    const pid = proj.id;

    await test("plan for a fresh project", async () => {
      const plan = await gen.planGeneration(orgA, pid);
      assert.deepEqual(plan.pages.map((p) => p.key), ["home", "about", "services", "faq", "contact"]);
      assert.equal(plan.existingPageCount, 0);
      assert.equal(plan.locked, false);
      assert.equal(plan.hasDesign, false);
      assert.equal(plan.hasProfile, false);
      assert.deepEqual(plan.layouts, ["centred", "split", "bold"]);
      assert.ok(plan.layouts.indexOf(plan.layout) >= 0);
      assert.equal(plan.imageCount, 0);
    });

    let firstIds: string[] = [];
    await test("generate: pages exist, one home, unique slugs, trees load, links point at real pages", async () => {
      const plan = await gen.planGeneration(orgA, pid);
      const out = await gen.generateProjectSite(orgA, user, pid, {});
      assert.equal(out.created, plan.pages.length);
      assert.equal(out.replaced, 0);
      assert.equal(out.pages.length, plan.pages.length);
      const list = await pages.listPages(orgA, pid);
      assert.equal(list.length, plan.pages.length);
      assert.equal(list.filter((p) => p.isHome).length, 1);
      assert.equal(new Set(list.map((p) => p.slug)).size, list.length);
      assert.deepEqual(list.map((p) => p.slug), plan.pages.map((p) => p.slug));
      firstIds = list.map((p) => p.id);
      let links = 0;
      for (const p of list) {
        const got = await pages.getPage(orgA, p.id);
        assert.ok(got, `page ${p.slug} loads`);
        assert.equal(got.doc.pageId, p.id);
        assert.ok(got.doc.roots.length > 0);
        for (const target of linkTargets(got.doc)) {
          links += 1;
          assert.ok(firstIds.indexOf(target) >= 0, `link ${target} on ${p.slug} is a real page id`);
        }
        assert.ok(got.seo.title.length > 0);
      }
      assert.ok(links > 0, "generated trees contain page links");
    });

    await test("second generate without a mode is refused with PAGES_EXIST", async () => {
      await rejectsWith(() => gen.generateProjectSite(orgA, user, pid, {}), 409, "PAGES_EXIST");
      assert.equal((await pages.listPages(orgA, pid)).length, 5);
    });

    await test("append: nothing to add when every slug exists; adds only the missing page", async () => {
      await rejectsWith(() => gen.generateProjectSite(orgA, user, pid, { mode: "append" }), 409, "NOTHING_TO_ADD");
      const before = await pages.listPages(orgA, pid);
      const faq = before.find((p) => p.slug === "faq");
      assert.ok(faq);
      await pages.deletePage(orgA, faq.id);
      const out = await gen.generateProjectSite(orgA, user, pid, { mode: "append" });
      assert.equal(out.created, 1);
      assert.equal(out.pages[0].slug, "faq");
      assert.equal(out.pages[0].isHome, false);
      const after = await pages.listPages(orgA, pid);
      assert.equal(after.length, 5);
      assert.equal(after.filter((p) => p.isHome).length, 1);
      assert.equal(new Set(after.map((p) => p.slug)).size, 5);
      assert.ok(out.pages[0].sortOrder > Math.max(...before.map((p) => p.sortOrder)));
      const got = await pages.getPage(orgA, out.pages[0].id);
      assert.ok(got);
      const ids = after.map((p) => p.id);
      for (const target of linkTargets(got.doc)) assert.ok(ids.indexOf(target) >= 0, `append link ${target} is a real page`);
    });

    await test("replace: old pages and their versions are gone, count equals the plan", async () => {
      const before = await pages.listPages(orgA, pid);
      const v = await pages.saveVersion(orgA, user, before[0].id, { label: "keep?" });
      assert.ok(v.id);
      const plan = await gen.planGeneration(orgA, pid);
      assert.equal(plan.existingPageCount, before.length);
      const out = await gen.generateProjectSite(orgA, user, pid, { mode: "replace", layout: "bold" });
      assert.equal(out.layout, "bold");
      assert.equal(out.created, plan.pages.length);
      assert.equal(out.replaced, before.length);
      const after = await pages.listPages(orgA, pid);
      assert.equal(after.length, plan.pages.length);
      assert.equal(after.filter((p) => p.isHome).length, 1);
      for (const b of before) assert.equal(await pages.getPage(orgA, b.id), null);
      assert.equal(await prisma.wbPageVersion.count({ where: { organizationId: orgA, projectId: pid } }), 0);
    });

    await test("images: only image assets of this organisation are used", async () => {
      const mine = await newImage(orgA, pid, "hero-photo.png");
      const foreign = await newImage(orgB, null, "foreign.png");
      const plan = await gen.planGeneration(orgA, pid);
      assert.equal(plan.imageCount, 1);
      assert.equal(plan.images[0].id, mine.id);
      const out = await gen.generateProjectSite(orgA, user, pid, { mode: "replace", imageAssetIds: [mine.id, foreign.id, "nope"] });
      let hasMine = false;
      for (const p of out.pages) {
        const text = JSON.stringify((await pages.getPage(orgA, p.id))?.doc);
        assert.ok(text.indexOf(foreign.id) < 0, "foreign asset never referenced");
        if (text.indexOf(mine.id) >= 0) hasMine = true;
      }
      assert.ok(hasMine, "own image is referenced by a page");
    });

    await test("bad layout is 400; locked and archived projects are refused", async () => {
      await rejectsWith(() => gen.generateProjectSite(orgA, user, pid, { mode: "replace", layout: "wide" as never }), 400);
      const p2 = await newProject(orgA, "Locked project");
      await prisma.wbProject.update({ where: { id: p2.id }, data: { lockedAt: new Date() } });
      assert.equal((await gen.planGeneration(orgA, p2.id)).locked, true);
      await rejectsWith(() => gen.generateProjectSite(orgA, user, p2.id, { mode: "append" }), 409);
      await prisma.wbProject.update({ where: { id: p2.id }, data: { lockedAt: null, status: "ARCHIVED" } });
      await rejectsWith(() => gen.generateProjectSite(orgA, user, p2.id, { mode: "append" }), 409);
      assert.equal((await pages.listPages(orgA, p2.id)).length, 0);
    });

    await test("another organisation cannot plan or generate", async () => {
      const count = (await pages.listPages(orgA, pid)).length;
      await rejectsWith(() => gen.planGeneration(orgB, pid), 404);
      await rejectsWith(() => gen.generateProjectSite(orgB, user, pid, { mode: "replace" }), 404);
      assert.equal((await pages.listPages(orgA, pid)).length, count);
    });
  } finally {
    for (const org of [orgA, orgB]) {
      const where = { organizationId: org };
      await prisma.wbPageVersion.deleteMany({ where });
      await prisma.wbPage.deleteMany({ where });
      await prisma.wbAsset.deleteMany({ where });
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
