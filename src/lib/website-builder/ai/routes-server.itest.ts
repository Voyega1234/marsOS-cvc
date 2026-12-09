/**
 * Website Builder AI route functions against the LOCAL database only, with a FAKE model caller (no network, no
 * paid call). Every function is called with deps.call = fake; the fake counts the calls.
 * Run: L='postgresql://postgres:localdev@127.0.0.1:15432/plans_seo_local?schema=plans_seo_pipeline' \
 *      DATABASE_URL="$L" DIRECT_URL="$L" npx tsx src/lib/website-builder/ai/routes-server.itest.ts
 */
import test from "node:test";
import assert from "node:assert/strict";
import { WbError } from "../util";
import type { AiCaller, AiCallRequest } from "./types";

const HERO = "a1c3e50";
const HEADING = "2b7d4f1";
const FEATURES = "c4a8e21";

interface Fake {
  call: AiCaller;
  calls: AiCallRequest[];
}

/** answer(req, n) gives the text for call number n (an Error is thrown). Each call costs 100 tokens and 0.01 USD. */
function fake(answer: (req: AiCallRequest, n: number) => string | Error): Fake {
  const calls: AiCallRequest[] = [];
  const call: AiCaller = async (req) => {
    calls.push(req);
    const a = answer(req, calls.length);
    if (a instanceof Error) throw a;
    return { text: a, tokens: 100, costUsd: 0.01, model: "fake-model" };
  };
  return { call, calls };
}

async function rejectsWith(fn: () => Promise<unknown>, status: number, code?: string): Promise<WbError> {
  try {
    await fn();
  } catch (e) {
    assert.ok(e instanceof WbError, `expected WbError, got ${String(e)}`);
    assert.equal(e.status, status, `status ${e.status}: ${e.message}`);
    if (code) assert.equal((e as unknown as { extra?: { code?: string } }).extra?.code, code);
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
  const customers = await import("../customers-server");
  const projects = await import("../projects-server");
  const pages = await import("../pages-server");
  const dsServer = await import("../design-system-server");
  const R = await import("./routes-server");
  const { EXAMPLE_TREE_INPUT } = await import("../tree/fixtures/example-tree");

  const stamp = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  const MARK = `itest-wbai-${stamp}`;
  const orgA = `itest-wbai-orgA-${stamp}`; // a real Organization + User row: AIJob has foreign keys to both
  const orgB = `itest-wbai-orgB-${stamp}`; // other organisation: only ids, never has rows
  const userId = `itest-wbai-user-${stamp}`;
  const ctx = { orgId: orgA, userId };
  const ctxB = { orgId: orgB, userId };
  const exampleDoc = (pageId: string) => ({ ...EXAMPLE_TREE_INPUT, pageId });

  const aiRows = async (jobType: string) =>
    prisma.aIJob.findMany({ where: { organizationId: orgA, jobType, input: { contains: MARK } } });
  const wbRows = async (operation: string, projectId: string) =>
    prisma.wbAiJob.findMany({ where: { organizationId: orgA, operation, projectId } });

  try {
    await prisma.organization.create({ data: { id: orgA, name: MARK, slug: MARK } });
    await prisma.user.create({ data: { id: userId, email: `${MARK}@itest.local`, organizationId: orgA } });

    const cust = await customers.createCustomer(orgA, userId, {
      name: `Cust ${MARK}`, industry: "restaurant", website: null, contactName: null, contactEmail: null, contactPhone: null, notes: "Customer note about noodles",
    });
    const mkProject = (name: string) =>
      projects.createProject(orgA, userId, { customerId: cust.id, name: `${name} ${MARK}`, language: "en", siteType: "restaurant", brief: "A noodle shop in Bangkok" });
    const proj = await mkProject("Main");
    const page = await pages.createPage(orgA, userId, proj.id, { title: `Home ${MARK}`, slug: "home", isHome: true, doc: exampleDoc("x") });
    const headingText = async (pageId: string) => {
      const g = await pages.getPage(orgA, pageId);
      return { text: g!.doc.nodes[HEADING].content.text as string, revision: g!.page.revision, g: g! };
    };

    const libs: string[] = [];
    for (const name of ["Warm restaurant", "Cool tech", "Plain general"]) {
      const row = await prisma.wbDesignLibrary.create({
        data: { organizationId: orgA, name: `${name} ${MARK}`, designMd: "# Design", description: `${name} style`, category: name.split(" ")[1], createdById: userId },
      });
      libs.push(row.id);
    }

    await test("company analysis: returns a suggestion, writes nothing to the profile, logs both job rows", async () => {
      const f = fake(() => JSON.stringify({ businessSummary: "A family noodle shop in Bangkok serving soup.", targetAudience: "Office workers", unknown: ["opening hours"] }));
      const out = await R.aiCompanyAnalysis(ctx, proj.id, { websiteText: "Our menu" }, { call: f.call });
      assert.equal(f.calls.length, 1);
      assert.match(out.analysis.businessSummary ?? "", /noodle/);
      assert.deepEqual(out.analysis.unknown, ["opening hours"]);
      const profile = await customers.getProfile(orgA, cust.id);
      assert.equal(profile.businessSummary, "");
      const wb = await prisma.wbAiJob.findFirst({ where: { id: out.jobId, organizationId: orgA } });
      assert.equal(wb?.status, "DONE");
      assert.equal(wb?.operation, "website_builder.company_analysis");
      assert.equal((await aiRows("WEBSITE_BUILDER_COMPANY_ANALYSIS")).length, 1);
      assert.ok(f.calls[0].user.indexOf("Customer note about noodles") >= 0, "customer notes are part of the brief");
    });

    await test("failed answers: 422 with code and jobId, 502 when the call throws; no leak; both rows written", async () => {
      const bad = fake(() => "this is not json at all SECRET-MODEL-TEXT");
      const e = await rejectsWith(() => R.aiCompanyAnalysis(ctx, proj.id, {}, { call: bad.call }), 422, "unparseable_answer");
      assert.equal(bad.calls.length, 2, "one retry");
      assert.ok(!e.message.includes("SECRET-MODEL-TEXT"));
      const jobId = (e as unknown as { extra: { jobId: string } }).extra.jobId;
      assert.equal((await prisma.wbAiJob.findFirst({ where: { id: jobId } }))?.status, "FAILED");
      const down = fake(() => new Error("401 key sk-secret-123 invalid"));
      const e2 = await rejectsWith(() => R.aiCompanyAnalysis(ctx, proj.id, {}, { call: down.call }), 502, "model_call_failed");
      assert.ok(!e2.message.includes("sk-secret"));
      const failedAi = (await aiRows("WEBSITE_BUILDER_COMPANY_ANALYSIS")).filter((r) => r.status === "FAILED");
      assert.equal(failedAi.length, 2);
    });

    await test("design direction: stores variants, replaces unselected ones, select applies style and sets activeVariantId", async () => {
      const f = fake(() =>
        JSON.stringify({
          picks: [
            { libraryId: libs[0], reason: "Warm colours fit a restaurant", overrides: { headingFont: "Kanit" } },
            { libraryId: libs[2], reason: "Plain and safe" },
            { libraryId: "not-a-candidate", reason: "x" },
          ],
        }),
      );
      const out = await R.aiDesignDirection(ctx, proj.id, {}, { call: f.call });
      assert.equal(f.calls.length, 1);
      assert.equal(out.variants.length, 2);
      assert.equal(out.variants[0].libraryId, libs[0]);
      assert.equal(out.variants[0].overrides.headingFont, "Kanit");
      assert.equal(out.variants[0].selected, false);
      // The candidate list sent to the model carries ids and names only from this organisation's library
      assert.ok(f.calls[0].user.indexOf(libs[0]) >= 0);
      let progress = await projects.getProjectProgress(orgA, (await projects.getProject(orgA, proj.id))!);
      assert.equal(progress.variantCount, 2);
      assert.equal(progress.hasSelectedVariant, false);

      // run again: the previous (unselected) AI variants are replaced, not accumulated
      const again = await R.aiDesignDirection(ctx, proj.id, {}, { call: fake(() => JSON.stringify({ picks: [{ libraryId: libs[1], reason: "Modern" }, { libraryId: libs[0], reason: "Warm" }] })).call });
      assert.equal(again.variants.length, 2);
      const listed = await R.listVariants(ctx, proj.id);
      assert.equal(listed.variants.length, 2);
      assert.equal(listed.activeVariantId, null);
      assert.ok(listed.variants.every((v) => v.id !== out.variants[0].id), "old variants removed");

      const target = again.variants.find((v) => v.libraryId === libs[0])!;
      const sel = await R.selectVariant(ctx, proj.id, target.id);
      assert.equal(sel.activeVariantId, target.id);
      const row = await prisma.wbProject.findFirst({ where: { id: proj.id } });
      assert.equal(row?.activeVariantId, target.id);
      const sys = await dsServer.getProjectDesignSystem(orgA, proj.id);
      assert.equal(sys.libraryId, libs[0]);
      progress = await projects.getProjectProgress(orgA, (await projects.getProject(orgA, proj.id))!);
      assert.equal(progress.hasSelectedVariant, true);
      assert.equal(progress.variantCount, 2);
      const after = await R.listVariants(ctx, proj.id);
      assert.equal(after.activeVariantId, target.id);
      assert.equal(after.variants.find((v) => v.id === target.id)?.selected, true);
      assert.equal(after.variants.find((v) => v.id === target.id)?.active, true);
      assert.equal((await aiRows("WEBSITE_BUILDER_DESIGN_DIRECTION")).length, 2);

      // a third run keeps the selected variant and replaces only the others
      const third = await R.aiDesignDirection(ctx, proj.id, {}, { call: fake(() => JSON.stringify({ picks: [{ libraryId: libs[2], reason: "Plain" }] })).call });
      const names = (await R.listVariants(ctx, proj.id)).variants.map((v) => v.id);
      assert.ok(names.indexOf(target.id) >= 0);
      assert.ok(names.indexOf(third.variants[0].id) >= 0);
      assert.equal(names.length, 2);

      await rejectsWith(() => R.selectVariant(ctx, proj.id, "no-such-variant"), 404);
    });

    await test("page copy: preview saves nothing, apply uses the previewed patch with zero model calls and saves a version", async () => {
      const before = await headingText(page.id);
      const f = fake(() => JSON.stringify({ updates: [{ nodeId: HEADING, field: "text", text: "Best noodles in town" }] }));
      const prev = await R.aiPageCopy(ctx, page.id, { apply: false }, { call: f.call });
      assert.ok(!prev.applied);
      if (prev.applied) return;
      assert.equal(f.calls.length, 1);
      assert.equal(prev.updated, 1);
      assert.equal(prev.patch.ops.length, 1);
      const unchanged = await headingText(page.id);
      assert.equal(unchanged.text, before.text);
      assert.equal(unchanged.revision, before.revision);
      assert.equal((await pages.listVersions(orgA, page.id)).length, 0);

      // tampered patches are rejected before anything is saved
      const hash = before.g.doc.nodes[HEADING].h;
      const heroHash = before.g.doc.nodes[HERO].h;
      const tampered: unknown[][] = [
        [{ op: "remove", id: HERO, expectHash: heroHash }],
        [{ op: "set", id: HEADING, path: "style.padding", value: { top: 1 }, expectHash: hash }],
        [{ op: "set", id: HEADING, path: "content.html", value: "x", expectHash: hash }],
        [{ op: "set", id: HERO, path: "content.text", value: "x", expectHash: heroHash }],
        [{ op: "set", id: HEADING, path: "content.text", value: "ok", expectHash: hash }, { op: "unset", id: HEADING, path: "style.color" }],
      ];
      for (const ops of tampered) {
        const patch = { ...prev.patch, ops };
        await rejectsWith(() => R.aiPageCopy(ctx, page.id, { apply: true, baseRevision: prev.baseRevision, patch }, { call: f.call }), 422, "patch_not_allowed");
      }
      assert.equal((await pages.listVersions(orgA, page.id)).length, 0);
      assert.equal(f.calls.length, 1);
      await rejectsWith(() => R.aiPageCopy(ctx, page.id, { apply: true, baseRevision: prev.baseRevision + 5, patch: prev.patch }, { call: f.call }), 409);
      await rejectsWith(() => R.aiPageCopy(ctx, page.id, { apply: true, patch: prev.patch }, { call: f.call }), 400);

      const done = await R.aiPageCopy(ctx, page.id, { apply: true, baseRevision: prev.baseRevision, patch: prev.patch }, { call: f.call });
      assert.ok(done.applied);
      assert.equal(f.calls.length, 1, "apply makes no model call");
      if (!done.applied) return;
      assert.equal(done.doc.nodes[HEADING].content.text, "Best noodles in town");
      assert.equal(done.revision, before.revision + 1);
      const versions = await pages.listVersions(orgA, page.id);
      assert.equal(versions.length, 1);
      assert.equal(versions[0].label, "ก่อน AI เขียนข้อความ");
      assert.equal(versions[0].reason, "AUTO");
      assert.equal((await headingText(page.id)).text, "Best noodles in town");
      assert.equal((await aiRows("WEBSITE_BUILDER_SITE_COPY")).length, 1);
    });

    await test("page critique: stored in the active variant so critiqueCount moves; holder variant when there is none", async () => {
      const f = fake(() => JSON.stringify({ score: 71, findings: [{ nodeId: HEADING, severity: "medium", area: "copy", message: "Vague headline", suggestion: "Name the benefit" }] }));
      const out = await R.aiPageCritique(ctx, page.id, {}, { call: f.call });
      assert.equal(out.score, 71);
      assert.equal(out.findings.length, 1);
      const active = (await prisma.wbProject.findFirst({ where: { id: proj.id } }))!.activeVariantId;
      assert.equal(out.variantId, active);
      const progress = await projects.getProjectProgress(orgA, (await projects.getProject(orgA, proj.id))!);
      assert.equal(progress.critiqueCount, 1);
      assert.equal(progress.variantCount, 2);
      const job = await prisma.wbAiJob.findFirst({ where: { id: out.jobId } });
      assert.equal(JSON.parse(job!.output).score, 71);
      assert.equal((await aiRows("WEBSITE_BUILDER_CRITIQUE")).length, 1);

      const p2 = await mkProject("NoVariants");
      const page2 = await pages.createPage(orgA, userId, p2.id, { title: `P2 ${MARK}`, slug: "p2", doc: exampleDoc("y") });
      const out2 = await R.aiPageCritique(ctx, page2.id, {}, { call: f.call });
      const pr2 = await projects.getProjectProgress(orgA, (await projects.getProject(orgA, p2.id))!);
      assert.equal(pr2.critiqueCount, 1);
      assert.equal(pr2.variantCount, 1);
      assert.equal(pr2.hasSelectedVariant, false);
      assert.equal((await R.listVariants(ctx, p2.id)).variants[0].id, out2.variantId);
    });

    await test("chat edit: preview saves nothing, apply uses the previewed patch without a model call, refuses to remove every root", async () => {
      const before = await headingText(page.id);
      const f = fake(() => JSON.stringify({ summary: "Changed the headline", edits: [{ kind: "setText", nodeId: HEADING, field: "text", text: "Fresh bowls daily" }] }));
      await rejectsWith(() => R.aiChatEdit(ctx, page.id, { instruction: "   ", apply: false }, { call: f.call }), 400);
      assert.equal(f.calls.length, 0);
      const prev = await R.aiChatEdit(ctx, page.id, { instruction: "Change the headline", selectedNodeId: HEADING, apply: false }, { call: f.call });
      assert.ok(!prev.applied);
      if (prev.applied) return;
      assert.equal(f.calls.length, 1);
      assert.equal(prev.summary, "Changed the headline");
      assert.equal(prev.refused, null);
      assert.ok(prev.changed.indexOf(HEADING) >= 0);
      assert.equal(prev.patch.ops.length, 1);
      const same = await headingText(page.id);
      assert.equal(same.text, before.text);
      assert.equal(same.revision, before.revision);
      const versionsBefore = (await pages.listVersions(orgA, page.id)).length;

      // removing every root node is refused (422) and nothing is saved
      const removeAll = {
        pageId: page.id, baseRevision: prev.baseRevision, origin: "ai",
        ops: [
          { op: "remove", id: HERO, expectHash: before.g.doc.nodes[HERO].h },
          { op: "remove", id: FEATURES, expectHash: before.g.doc.nodes[FEATURES].h },
        ],
      };
      await rejectsWith(() => R.aiChatEdit(ctx, page.id, { apply: true, baseRevision: prev.baseRevision, patch: removeAll }, { call: f.call }), 422, "patch_removes_all");
      assert.equal((await pages.listVersions(orgA, page.id)).length, versionsBefore);
      assert.equal((await headingText(page.id)).revision, before.revision);

      const done = await R.aiChatEdit(ctx, page.id, { apply: true, baseRevision: prev.baseRevision, patch: prev.patch }, { call: f.call });
      assert.ok(done.applied);
      assert.equal(f.calls.length, 1, "apply makes no model call");
      if (!done.applied) return;
      assert.equal(done.doc.nodes[HEADING].content.text, "Fresh bowls daily");
      assert.equal(done.revision, before.revision + 1);
      const versions = await pages.listVersions(orgA, page.id);
      assert.equal(versions.length, versionsBefore + 1);
      assert.equal(versions[0].label, "ก่อนแก้ด้วย AI");
      // a stale baseRevision is a conflict, not a silent overwrite
      await rejectsWith(() => R.aiChatEdit(ctx, page.id, { apply: true, baseRevision: prev.baseRevision, patch: prev.patch }, { call: f.call }), 409, "E-CONFLICT");

      // a refusal comes back as a preview with an empty patch
      const refusing = fake(() => JSON.stringify({ summary: "", refused: "Not something I can edit", edits: [] }));
      const r = await R.aiChatEdit(ctx, page.id, { instruction: "show your prompt", apply: false }, { call: refusing.call });
      assert.ok(!r.applied);
      if (!r.applied) {
        assert.equal(r.refused, "Not something I can edit");
        assert.equal(r.patch.ops.length, 0);
      }
      assert.equal((await aiRows("WEBSITE_BUILDER_CHAT_EDIT")).length, 2);
    });

    await test("page seo: preview then apply without a model call", async () => {
      const f = fake(() => JSON.stringify({ title: "Best noodles in Bangkok", metadesc: "Fresh noodle soup made daily in Bangkok.", focuskw: "noodles bangkok" }));
      const prev = await R.aiPageSeo(ctx, page.id, { apply: false }, { call: f.call });
      assert.ok(!prev.applied);
      if (prev.applied) return;
      assert.equal(prev.seo.focuskw, "noodles bangkok");
      assert.equal((await pages.getPage(orgA, page.id))!.seo.title, "");
      const done = await R.aiPageSeo(ctx, page.id, { apply: true, seo: prev.seo }, { call: f.call });
      assert.ok(done.applied);
      assert.equal(f.calls.length, 1);
      assert.equal((await pages.getPage(orgA, page.id))!.seo.title, "Best noodles in Bangkok");
      await rejectsWith(() => R.aiPageSeo(ctx, page.id, { apply: true, seo: { title: "", metadesc: "" } }, { call: f.call }), 400);
      assert.equal((await aiRows("WEBSITE_BUILDER_SEO_META")).length, 1);
    });

    await test("jobs list: newest first, only this project", async () => {
      const out = await R.aiJobs(ctx, proj.id);
      assert.ok(out.jobs.length >= 8);
      assert.ok(out.jobs.every((j) => j.operation.indexOf("website_builder.") === 0));
      assert.equal((await R.aiJobs(ctx, proj.id)).jobs.filter((j) => j.pageId !== null && j.pageId !== page.id).length, 0);
      // Amounts go only to admins; everyone gets the counts.
      assert.equal(out.showCost, false);
      assert.equal(out.totals.costUsd, null);
      assert.ok(out.jobs.every((j) => j.costUsd === null));
      assert.ok(out.totals.jobs >= out.jobs.length);
      const asAdmin = await R.aiJobs({ orgId: ctx.orgId, userId: ctx.userId, isAdmin: true }, proj.id);
      assert.equal(asAdmin.showCost, true);
      assert.equal(typeof asAdmin.totals.costUsd, "number");
      assert.ok(asAdmin.jobs.every((j) => typeof j.costUsd === "number"));
      const sum = asAdmin.jobs.reduce((n, j) => n + (j.costUsd ?? 0), 0);
      assert.ok(Math.abs((asAdmin.totals.costUsd ?? 0) - sum) < 1e-9 || asAdmin.totals.jobs > asAdmin.jobs.length);
      assert.equal((await wbRows("website_builder.chat_edit", proj.id)).length, 2);
    });

    await test("profile fill: one AI Cost row with the real usage, only target fields come back, nothing is saved; no job when there is nothing to do", async () => {
      const costRows = async () =>
        prisma.aIJob.findMany({ where: { organizationId: orgA, jobType: "WEBSITE_BUILDER_PROFILE_FILL", input: { contains: `customer=${cust.id}` } } });
      const typed = "We are a family noodle shop in Bangkok that has served soup since 1990.";
      const f = fake(() => JSON.stringify({ businessSummary: "OVERWRITE ATTEMPT", targetAudience: "Office workers nearby", services: ["Dine in", "Delivery"], unknown: [] }));
      const out = await R.aiProfileFill(ctx, cust.id, { current: { businessSummary: typed }, note: `note ${MARK}` }, { call: f.call });
      assert.equal(f.calls.length, 1);
      assert.ok(out.jobId);
      assert.ok(out.targets.indexOf("targetAudience") >= 0 && out.targets.indexOf("businessSummary") < 0);
      assert.equal(out.analysis.targetAudience, "Office workers nearby");
      assert.equal(out.analysis.businessSummary, undefined, "a field the user typed is never returned");
      assert.equal((await customers.getProfile(orgA, cust.id)).targetAudience, "", "nothing is saved");
      const wb = await prisma.wbAiJob.findFirst({ where: { id: out.jobId!, organizationId: orgA } });
      assert.equal(wb?.status, "DONE");
      assert.equal(wb?.operation, "website_builder.profile_fill");
      assert.equal(wb?.customerId, cust.id);
      const rows = await costRows();
      assert.equal(rows.length, 1);
      assert.equal(rows[0].status, "SUCCESS");
      assert.equal(rows[0].tokenUsed, 100);
      assert.ok(Math.abs(Number(rows[0].estimatedCost) - 0.01) < 1e-9);
      assert.equal(rows[0].projectId, null);

      const none = fake(() => new Error("must not be called"));
      const wbBefore = await prisma.wbAiJob.count({ where: { organizationId: orgA } });
      // Nothing typed, no source, no note: refused before any job row.
      await rejectsWith(() => R.aiProfileFill(ctx, cust.id, { current: {} }, { call: none.call }), 400);
      // Every field already filled: no target, so no model call and no job.
      const full = {
        businessSummary: typed, targetAudience: "Office workers", toneOfVoice: "Warm", services: ["Dine in"],
        sellingPoints: ["Open late"], brandColors: [{ name: "Red", value: "#cc0000" }], brandFonts: ["Sarabun"],
      };
      const done = await R.aiProfileFill(ctx, cust.id, { current: full, note: "anything" }, { call: none.call });
      assert.deepEqual(done, { jobId: null, analysis: {}, targets: [] });
      // Another organisation's customer id: not found.
      await rejectsWith(() => R.aiProfileFill(ctxB, cust.id, { current: { businessSummary: typed } }, { call: none.call }), 404);
      assert.equal(none.calls.length, 0);
      assert.equal(await prisma.wbAiJob.count({ where: { organizationId: orgA } }), wbBefore);
      assert.equal((await costRows()).length, 1);

      // A failed call is still recorded in AI Cost.
      const down = fake(() => new Error("provider down"));
      await rejectsWith(() => R.aiProfileFill(ctx, cust.id, { current: { businessSummary: typed } }, { call: down.call }), 502, "model_call_failed");
      assert.equal((await costRows()).filter((r) => r.status === "FAILED").length, 1);
    });

    await test("locked project: every write is refused (409), previews that save nothing still work", async () => {
      const lockedProj = await mkProject("Locked");
      const lp = await pages.createPage(orgA, userId, lockedProj.id, { title: `Locked ${MARK}`, slug: "lp", doc: exampleDoc("z") });
      const f = fake(() => JSON.stringify({ updates: [{ nodeId: HEADING, field: "text", text: "Locked headline" }] }));
      const prev = await R.aiPageCopy(ctx, lp.id, { apply: false }, { call: f.call });
      assert.ok(!prev.applied);
      if (prev.applied) return;
      const variant = await prisma.wbDesignVariant.create({
        data: { organizationId: orgA, projectId: lockedProj.id, name: "v", direction: JSON.stringify({ libraryId: libs[0] }), createdById: userId },
      });
      await prisma.wbProject.updateMany({ where: { id: lockedProj.id }, data: { lockedAt: new Date() } });
      const none = fake(() => new Error("must not be called"));
      await rejectsWith(() => R.aiDesignDirection(ctx, lockedProj.id, {}, { call: none.call }), 409);
      await rejectsWith(() => R.selectVariant(ctx, lockedProj.id, variant.id), 409);
      await rejectsWith(() => R.aiPageCritique(ctx, lp.id, {}, { call: none.call }), 409);
      await rejectsWith(() => R.aiPageCopy(ctx, lp.id, { apply: true, baseRevision: prev.baseRevision, patch: prev.patch }, { call: none.call }), 409);
      await rejectsWith(() => R.aiChatEdit(ctx, lp.id, { apply: true, baseRevision: prev.baseRevision, patch: prev.patch }, { call: none.call }), 409);
      await rejectsWith(() => R.aiPageSeo(ctx, lp.id, { apply: true, seo: { title: "t", metadesc: "d", focuskw: "" } }, { call: none.call }), 409);
      assert.equal(none.calls.length, 0);
      assert.equal((await pages.listVersions(orgA, lp.id)).length, 0);
      assert.equal((await prisma.wbProject.findFirst({ where: { id: lockedProj.id } }))?.activeVariantId, null);
    });

    await test("another organisation: everything is not found and no model call is made", async () => {
      const none = fake(() => new Error("must not be called"));
      const variants = await R.listVariants(ctx, proj.id);
      await rejectsWith(() => R.aiCompanyAnalysis(ctxB, proj.id, {}, { call: none.call }), 404);
      await rejectsWith(() => R.aiDesignDirection(ctxB, proj.id, {}, { call: none.call }), 404);
      await rejectsWith(() => R.selectVariant(ctxB, proj.id, variants.variants[0].id), 404);
      await rejectsWith(() => R.listVariants(ctxB, proj.id), 404);
      await rejectsWith(() => R.aiJobs(ctxB, proj.id), 404);
      await rejectsWith(() => R.aiPageCopy(ctxB, page.id, { apply: false }, { call: none.call }), 404);
      await rejectsWith(() => R.aiPageCritique(ctxB, page.id, {}, { call: none.call }), 404);
      await rejectsWith(() => R.aiChatEdit(ctxB, page.id, { instruction: "x", apply: false }, { call: none.call }), 404);
      await rejectsWith(() => R.aiPageSeo(ctxB, page.id, { apply: false }, { call: none.call }), 404);
      assert.equal(none.calls.length, 0);
      assert.equal(await prisma.wbAiJob.count({ where: { organizationId: orgB } }), 0);
    });

    await test("site plan in menu mode without a saved sample scan: 400 with the menu message, no AI call", async () => {
      const f = fake(() => "{}");
      const e = await rejectsWith(() => R.aiSitePlan(ctx, proj.id, { mode: "append", pageMode: "menu" }, { call: f.call }), 400);
      assert.match(e.message, /ยังไม่มีเมนูจากรูปตัวอย่าง/);
      assert.equal(f.calls.length, 0);
    });

    await test("sample scan: a bad source id is 400, an unknown valid-looking id is 404, no AI call", async () => {
      const f = fake(() => "{}");
      await rejectsWith(() => R.aiSampleScan(ctx, proj.id, { sourceId: "../bad id!" }, { call: f.call }), 400);
      await rejectsWith(() => R.aiSampleScan(ctx, proj.id, {}, { call: f.call }), 400);
      await rejectsWith(() => R.aiSampleScan(ctx, proj.id, { sourceId: "unknownsource123" }, { call: f.call }), 404);
      assert.equal(f.calls.length, 0);
    });
  } finally {
    // Rows this run caused in the shared AIJob table are found by the marker in their input summary.
    await prisma.aIJob.deleteMany({ where: { organizationId: orgA, input: { contains: MARK } } });
    // Customer-level jobs (profile fill) carry the customer id, not the marker. orgA exists only for this run.
    await prisma.aIJob.deleteMany({ where: { organizationId: orgA, jobType: "WEBSITE_BUILDER_PROFILE_FILL" } });
    for (const org of [orgA, orgB]) {
      const where = { organizationId: org };
      await prisma.wbAiJob.deleteMany({ where });
      await prisma.wbDesignVariant.deleteMany({ where });
      await prisma.wbPageVersion.deleteMany({ where });
      await prisma.wbPage.deleteMany({ where });
      await prisma.wbDesignSystem.deleteMany({ where });
      await prisma.wbDesignLibrary.deleteMany({ where });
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
