/**
 * Website Builder client review (preview links, comments, approval, unlock) against the LOCAL database only.
 * Run: L='postgresql://postgres:localdev@127.0.0.1:15432/plans_seo_local?schema=plans_seo_pipeline' \
 *      DATABASE_URL="$L" DIRECT_URL="$L" npx tsx src/lib/website-builder/reviews.itest.ts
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

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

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
  const designs = await import("./design-system-server");
  const rv = await import("./reviews-server");
  const { sha256Hex } = await import("./tree/canonical");
  const { EXAMPLE_TREE_INPUT } = await import("./tree/fixtures/example-tree");

  const stamp = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  const orgA = `itest-wbr-orgA-${stamp}`;
  const orgB = `itest-wbr-orgB-${stamp}`;
  const user = `itest-wbr-user-${stamp}`;
  const otherUser = `itest-wbr-other-${stamp}`;
  const HEADING = "2b7d4f1";
  const CONTAINER = "a1c3e50";
  const staff = { userId: user, userName: "Staff Somchai" };

  try {
    const cust = await customers.createCustomer(orgA, user, {
      name: "Review Co", industry: null, website: null, contactName: null, contactEmail: null, contactPhone: null, notes: null,
    });
    const proj = await projects.createProject(orgA, user, { customerId: cust.id, name: "Review project", language: "th", siteType: null, brief: null });
    const projectId = proj.id;

    const usedAsset = await prisma.wbAsset.create({
      data: { organizationId: orgA, projectId, kind: "IMAGE", name: "used.png", mimeType: "image/png", sizeBytes: 1, sha256: "a".repeat(64), createdById: user },
    });
    const freeAsset = await prisma.wbAsset.create({
      data: { organizationId: orgA, projectId, kind: "IMAGE", name: "free.png", mimeType: "image/png", sizeBytes: 1, sha256: "b".repeat(64), createdById: user },
    });
    const homeDoc = {
      ...EXAMPLE_TREE_INPUT,
      nodes: {
        ...EXAMPLE_TREE_INPUT.nodes,
        [CONTAINER]: { ...EXAMPLE_TREE_INPUT.nodes[CONTAINER], assets: { "style.backgroundImage": { assetId: usedAsset.id, decorative: true } } },
      },
    };
    const home = await pages.createPage(orgA, user, projectId, { title: "หน้าแรก", slug: "home", isHome: true, doc: homeDoc, seo: { title: "SEO หน้าแรก", metadesc: "", focuskw: "" } });
    const about = await pages.createPage(orgA, user, projectId, { title: "เกี่ยวกับเรา", slug: "about" });
    const emptyProject = await projects.createProject(orgA, user, { customerId: cust.id, name: "Empty project", language: "th", siteType: null, brief: null });

    const headingText = async (resolved: Awaited<ReturnType<typeof rv.resolvePreviewToken>>, pageId: string) => {
      assert.ok(resolved);
      const c = await rv.loadPreviewPage(resolved, pageId);
      return c ? (c.doc.nodes[HEADING]?.content as { text?: string } | undefined)?.text : null;
    };
    const currentHeading = ((await pages.getPage(orgA, home.id))!.doc.nodes[HEADING].content as { text?: string }).text;
    assert.ok(currentHeading);

    // ---------------------------------------------------------------- previews
    await test("preview: token, snapshot with both pages, immutable versions, asset ids, hash stored not token", async () => {
      await rejectsWith(() => rv.createPreview(orgA, user, emptyProject.id, {}), 400);
      await rejectsWith(() => rv.createPreview(orgA, user, projectId, { expiresInDays: 0 }), 400);
      await rejectsWith(() => rv.createPreview(orgA, user, projectId, { expiresInDays: 91 }), 400);
      await rejectsWith(() => rv.createPreview(orgA, user, projectId, { expiresInDays: 1.5 }), 400);

      const out = await rv.createPreview(orgA, user, projectId, { label: "รอบแรก" });
      assert.match(out.token, /^[A-Za-z0-9_-]{43}$/);
      assert.equal(out.path, `/share/wb/${out.token}`);
      assert.equal(out.preview.state, "ACTIVE");
      assert.equal(out.preview.pageCount, 2);
      assert.equal(out.preview.allowComments, true);
      assert.ok(Math.abs(new Date(out.preview.expiresAt).getTime() - (Date.now() + 14 * 86400000)) < 60_000);
      assert.equal(JSON.stringify(out.preview).includes(out.token), false);

      const row = await prisma.wbPreview.findFirstOrThrow({ where: { id: out.preview.id } });
      assert.equal(row.tokenHash, sha256Hex(out.token));
      assert.equal(JSON.stringify(row).includes(out.token), false);

      const resolved = await rv.resolvePreviewToken(out.token);
      assert.ok(resolved);
      assert.equal(resolved.locked, false);
      assert.equal(resolved.decision, null);
      assert.equal(resolved.snapshot.format, 1);
      assert.equal(resolved.snapshot.project.name, "Review project");
      assert.deepEqual(resolved.snapshot.pages.map((p) => p.slug), ["home", "about"]);
      assert.equal(resolved.snapshot.pages[0].isHome, true);
      assert.equal(resolved.snapshot.pages[0].seoTitle, "SEO หน้าแรก");
      assert.match(resolved.snapshot.snapshotHash, /^[0-9a-f]{64}$/);
      assert.deepEqual(resolved.snapshot.assetIds, [usedAsset.id]);
      assert.equal((resolved.snapshot.navigation as unknown[]).length, 1);
      assert.ok(await rv.loadPreviewPage(resolved, home.id));
      assert.ok(await rv.loadPreviewPage(resolved, about.id));
      assert.equal(await rv.loadPreviewPage(resolved, "not-in-snapshot"), null);

      for (const p of resolved.snapshot.pages) {
        const v = await prisma.wbPageVersion.findFirstOrThrow({ where: { id: p.versionId } });
        assert.equal(v.immutable, true);
        assert.equal(v.reason, "PREVIEW");
        assert.equal(v.treeHash, p.treeHash);
      }

      // Same content again: the versions are reused, not duplicated.
      const again = await rv.createPreview(orgA, user, projectId, {});
      const res2 = await rv.resolvePreviewToken(again.token);
      assert.ok(res2);
      assert.deepEqual(res2.snapshot.pages.map((p) => p.versionId), resolved.snapshot.pages.map((p) => p.versionId));
      assert.equal(await prisma.wbPageVersion.count({ where: { pageId: home.id } }), 1);
      // replaceEarlier revoked the first link.
      assert.equal(await rv.resolvePreviewToken(out.token), null);
      const list = await rv.listPreviews(orgA, projectId);
      assert.equal(list.length, 2);
      assert.deepEqual(list.map((p) => p.state).sort(), ["ACTIVE", "REVOKED"]);
    });

    await test("tokens: malformed, unknown, revoked and expired resolve to null; views are counted", async () => {
      for (const bad of ["", "short", "x".repeat(42), "x".repeat(44), "!".repeat(43), "a/b".repeat(15), "x".repeat(43) + "\n", undefined, null, 42, {}]) {
        assert.equal(await rv.resolvePreviewToken(bad as never), null);
      }
      assert.equal(await rv.resolvePreviewToken("A".repeat(43)), null);

      const keep = await rv.createPreview(orgA, user, projectId, {});
      const revokedOne = await rv.createPreview(orgA, user, projectId, { replaceEarlier: false });
      assert.ok(await rv.resolvePreviewToken(revokedOne.token));
      const revoked = await rv.revokePreview(orgA, revokedOne.preview.id);
      assert.equal(revoked.state, "REVOKED");
      assert.equal(await rv.resolvePreviewToken(revokedOne.token), null);
      await rv.revokePreview(orgA, revokedOne.preview.id); // idempotent

      const expiring = await rv.createPreview(orgA, user, projectId, { replaceEarlier: false, expiresInDays: 1 });
      assert.ok(await rv.resolvePreviewToken(expiring.token));
      await prisma.wbPreview.update({ where: { id: expiring.preview.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
      assert.equal(await rv.resolvePreviewToken(expiring.token), null);

      const live = await rv.resolvePreviewToken(keep.token);
      assert.ok(live);
      await rv.recordPreviewView(live.preview.id);
      await rv.recordPreviewView(live.preview.id);
      await rv.recordPreviewView("does-not-exist"); // never throws
      const row = await prisma.wbPreview.findFirstOrThrow({ where: { id: live.preview.id } });
      assert.equal(row.viewCount, 2);
      assert.ok(row.lastViewedAt);
    });

    await test("frozen pages: an edit after the preview changes nothing; a tampered version is refused; assets are limited to the snapshot", async () => {
      const out = await rv.createPreview(orgA, user, projectId, {});
      const resolved = await rv.resolvePreviewToken(out.token);
      assert.ok(resolved);
      const before = await headingText(resolved, home.id);
      assert.equal(before, currentHeading);

      const doc = (await pages.getPage(orgA, home.id))!;
      const patched = await pages.applyPagePatch(orgA, user, home.id, {
        baseRevision: doc.page.revision,
        patch: { pageId: home.id, baseRevision: doc.page.revision, origin: "editor", ops: [{ op: "set", id: HEADING, path: "content.text", value: "แก้หลังส่งให้ลูกค้า", expectHash: doc.doc.nodes[HEADING].h }] },
      });
      assert.equal(patched.revision, doc.page.revision + 1);
      assert.equal(await headingText(resolved, home.id), before);
      assert.notEqual(before, "แก้หลังส่งให้ลูกค้า");

      assert.equal(rv.previewAllowsAsset(resolved, usedAsset.id), true);
      assert.equal(rv.previewAllowsAsset(resolved, freeAsset.id), false);
      assert.equal(rv.previewAllowsAsset(resolved, "nope"), false);

      // Tamper with the stored version: its recomputed hash no longer matches the snapshot.
      const entry = resolved.snapshot.pages.find((p) => p.pageId === home.id)!;
      const v = await prisma.wbPageVersion.findFirstOrThrow({ where: { id: entry.versionId } });
      assert.ok(v.tree.includes(String(before)));
      await prisma.wbPageVersion.update({ where: { id: v.id }, data: { tree: v.tree.replace(String(before), "ถูกแก้ไขโดยไม่ได้รับอนุญาต") } });
      assert.equal(await rv.loadPreviewPage(resolved, home.id), null);
      assert.ok(await rv.loadPreviewPage(resolved, about.id));
      // Restoring the text makes it load again (the check is on content, not on a flag).
      await prisma.wbPageVersion.update({ where: { id: v.id }, data: { tree: v.tree } });
      assert.ok(await rv.loadPreviewPage(resolved, home.id));
      // A damaged snapshot hash makes the whole link unusable.
      await prisma.wbPreview.update({ where: { id: out.preview.id }, data: { snapshot: (await prisma.wbPreview.findFirstOrThrow({ where: { id: out.preview.id } })).snapshot.replace('"revision"', '"revisionX"') } });
      assert.equal(await rv.resolvePreviewToken(out.token), null);
    });


    // ---------------------------------------------------------------- comments
    const commentsLink = await rv.createPreview(orgA, user, projectId, { label: "comments" });
    const cres = await rv.resolvePreviewToken(commentsLink.token);
    assert.ok(cres);
    const commentsHeading = await headingText(cres, home.id);

    await test("client comments: server-built anchor, unknown component becomes null, validation, replies", async () => {
      const c1 = await rv.addClientComment(cres, { body: "  เปลี่ยนหัวข้อ\u0000นี้หน่อย  ", authorName: "คุณลูกค้า\n", pageId: home.id, componentId: HEADING });
      assert.equal(c1.body, "เปลี่ยนหัวข้อนี้หน่อย");
      assert.equal(c1.authorName, "คุณลูกค้า");
      assert.equal(c1.authorType, "CLIENT");
      assert.equal(c1.authorUserId, null);
      assert.equal(c1.status, "OPEN");
      assert.equal(c1.componentId, HEADING);
      const entry = cres.snapshot.pages.find((p) => p.pageId === home.id)!;
      assert.equal(c1.pageVersionId, entry.versionId);
      assert.deepEqual(c1.anchor, { pageId: home.id, versionId: entry.versionId, componentId: HEADING, nodeType: "heading", textPreview: String(commentsHeading).slice(0, 80) });

      const c2 = await rv.addClientComment(cres, { body: "ตรงนี้ไม่มี", authorName: "ลูกค้า", pageId: home.id, componentId: "abcdef0" });
      assert.equal(c2.componentId, null);
      assert.equal(c2.anchor.componentId, null);
      assert.equal(c2.anchor.nodeType, null);
      const c3 = await rv.addClientComment(cres, { body: "รูปแบบรหัสผิด", authorName: "ลูกค้า", pageId: about.id, componentId: "ZZZ" });
      assert.equal(c3.componentId, null);
      assert.equal(c3.anchor.pageId, about.id);

      const reply = await rv.addClientComment(cres, { body: "ตอบกลับ", authorName: "ลูกค้า", pageId: home.id, parentId: c1.id });
      assert.equal(reply.parentId, c1.id);
      const reply2 = await rv.addClientComment(cres, { body: "ตอบกลับซ้อน", authorName: "ลูกค้า", pageId: home.id, parentId: reply.id });
      assert.equal(reply2.parentId, c1.id);
      await rejectsWith(() => rv.addClientComment(cres, { body: "x", authorName: "ลูกค้า", pageId: home.id, parentId: "nope" }), 400);
      await rejectsWith(() => rv.addClientComment(cres, { body: "", authorName: "ลูกค้า", pageId: home.id }), 400);
      await rejectsWith(() => rv.addClientComment(cres, { body: "\u0001\u0002   ", authorName: "ลูกค้า", pageId: home.id }), 400);
      await rejectsWith(() => rv.addClientComment(cres, { body: "x".repeat(2001), authorName: "ลูกค้า", pageId: home.id }), 400);
      await rejectsWith(() => rv.addClientComment(cres, { body: "ok", authorName: "", pageId: home.id }), 400);
      await rejectsWith(() => rv.addClientComment(cres, { body: "ok", authorName: "n".repeat(81), pageId: home.id }), 400);
      await rejectsWith(() => rv.addClientComment(cres, { body: "ok", authorName: "ลูกค้า", pageId: "not-in-snapshot" }), 400);
      const long = await rv.addClientComment(cres, { body: "ก".repeat(2000), authorName: "ลูกค้า", pageId: home.id });
      assert.equal(long.body.length, 2000);
    });

    await test("staff comments: staff author, on-behalf-of records the client with the typing staff user; resolve and reopen", async () => {
      const s1 = await rv.addStaffComment(orgA, staff, projectId, { body: "ทีมงานตอบ", pageId: home.id });
      assert.equal(s1.authorType, "STAFF");
      assert.equal(s1.authorName, "Staff Somchai");
      assert.equal(s1.authorUserId, user);
      const s2 = await rv.addStaffComment(orgA, staff, projectId, {
        body: "ลูกค้าบอกทางโทรศัพท์", onBehalfOf: "คุณสมหญิง", pageId: home.id, componentId: HEADING, previewId: commentsLink.preview.id,
      });
      assert.equal(s2.authorType, "CLIENT");
      assert.equal(s2.authorName, "คุณสมหญิง");
      assert.equal(s2.authorUserId, user);
      assert.equal(s2.previewId, commentsLink.preview.id);
      assert.equal(s2.anchor.nodeType, "heading");
      await rejectsWith(() => rv.addStaffComment(orgA, staff, projectId, { body: "x", pageId: "other-project-page" }), 404);
      await rejectsWith(() => rv.addStaffComment(orgA, staff, projectId, { body: "x", previewId: "nope" }), 404);
      await rejectsWith(() => rv.addStaffComment(orgA, staff, projectId, { body: "x", onBehalfOf: "n".repeat(81) }), 400);
      await rejectsWith(() => rv.addStaffComment(orgA, staff, projectId, { body: "x", parentId: "nope" }), 400);

      const resolvedC = await rv.setCommentStatus(orgA, user, s1.id, "RESOLVED");
      assert.equal(resolvedC.status, "RESOLVED");
      assert.equal(resolvedC.resolvedById, user);
      assert.ok(resolvedC.resolvedAt);
      const open = await rv.listComments(orgA, projectId, "OPEN");
      const done = await rv.listComments(orgA, projectId, "RESOLVED");
      const all = await rv.listComments(orgA, projectId, "ALL");
      assert.deepEqual(done.map((c) => c.id), [s1.id]);
      assert.equal(open.length + done.length, all.length);
      assert.equal(open.some((c) => c.id === s1.id), false);
      const reopened = await rv.setCommentStatus(orgA, user, s1.id, "OPEN");
      assert.equal(reopened.status, "OPEN");
      assert.equal(reopened.resolvedAt, null);
      await rejectsWith(() => rv.setCommentStatus(orgA, user, "nope", "OPEN"), 404);
      await rejectsWith(() => rv.setCommentStatus(orgA, user, s1.id, "WHATEVER" as never), 400);
      await rejectsWith(() => rv.listComments(orgA, projectId, "WHATEVER" as never), 400);
    });

    await test("comment limits: the 21st comment inside 10 minutes is 429; comments off is refused", async () => {
      const rl = await rv.createPreview(orgA, user, projectId, { label: "rate limit" });
      const res = await rv.resolvePreviewToken(rl.token);
      assert.ok(res);
      for (let i = 1; i <= 20; i++) {
        await rv.addClientComment(res, { body: `ความเห็นที่ ${i}`, authorName: "ลูกค้า", pageId: about.id });
      }
      await rejectsWith(() => rv.addClientComment(res, { body: "ที่ 21", authorName: "ลูกค้า", pageId: about.id }), 429);
      assert.equal(await prisma.wbComment.count({ where: { previewId: rl.preview.id } }), 20);
      // Outside the window the counter starts again.
      await prisma.wbComment.updateMany({ where: { previewId: rl.preview.id }, data: { createdAt: new Date(Date.now() - 11 * 60 * 1000) } });
      await rv.addClientComment(res, { body: "หลังหน้าต่างเวลา", authorName: "ลูกค้า", pageId: about.id });

      const off = await rv.createPreview(orgA, user, projectId, { allowComments: false });
      const offRes = await rv.resolvePreviewToken(off.token);
      assert.ok(offRes);
      assert.equal(offRes.preview.allowComments, false);
      await rejectsWith(() => rv.addClientComment(offRes, { body: "x", authorName: "ลูกค้า", pageId: about.id }), 403);
      assert.equal(await prisma.wbComment.count({ where: { previewId: off.preview.id } }), 0);
    });

    await test("overview: one row per project with activity, open comments counted, other organizations see nothing", async () => {
      const link = await rv.createPreview(orgA, user, projectId, { label: "overview" });
      const rows = await rv.listReviewOverview(orgA);
      assert.equal(rows.length, 1);
      const row = rows[0];
      assert.equal(row.projectId, projectId);
      assert.equal(row.projectName, "Review project");
      assert.equal(row.customerName, "Review Co");
      assert.equal(row.locked, false);
      assert.equal(row.activePreview?.id, link.preview.id);
      assert.equal(row.activePreview?.label, "overview");
      assert.equal(row.lastDecision, null);
      assert.equal(row.openComments, await prisma.wbComment.count({ where: { organizationId: orgA, projectId, status: "OPEN" } }));
      assert.ok(row.openComments >= 6);
      assert.deepEqual(await rv.listReviewOverview(orgB), []);
    });

    // ---------------------------------------------------------------- approval
    await test("approval: wrong snapshotHash is 409, an older preview is 409, bad input is 400", async () => {
      const oldLink = await rv.createPreview(orgA, user, projectId, { label: "old" });
      await sleep(15);
      const newLink = await rv.createPreview(orgA, user, projectId, { label: "new", replaceEarlier: false });
      const oldRes = (await rv.resolvePreviewToken(oldLink.token))!;
      const newRes = (await rv.resolvePreviewToken(newLink.token))!;
      assert.ok(oldRes && newRes);
      const good = { decision: "APPROVED" as const, approverName: "คุณลูกค้า", snapshotHash: newRes.snapshot.snapshotHash };

      await rejectsWith(() => rv.submitApproval({ kind: "client", resolved: newRes }, { ...good, snapshotHash: "0".repeat(64) }), 409);
      await rejectsWith(() => rv.submitApproval({ kind: "client", resolved: oldRes }, { ...good, snapshotHash: oldRes.snapshot.snapshotHash }), 409);
      await rejectsWith(() => rv.submitApproval({ kind: "client", resolved: newRes }, { ...good, snapshotHash: "xyz" }), 400);
      await rejectsWith(() => rv.submitApproval({ kind: "client", resolved: newRes }, { ...good, decision: "MAYBE" as never }), 400);
      await rejectsWith(() => rv.submitApproval({ kind: "client", resolved: newRes }, { ...good, approverName: "" }), 400);
      await rejectsWith(() => rv.submitApproval({ kind: "client", resolved: newRes }, { ...good, approverEmail: "not an email" }), 400);
      await rejectsWith(() => rv.submitApproval({ kind: "client", resolved: newRes }, { ...good, note: "n".repeat(2001) }), 400);
      assert.equal(await prisma.wbApproval.count({ where: { organizationId: orgA, projectId } }), 0);
      assert.equal((await prisma.wbProject.findFirstOrThrow({ where: { id: projectId } })).lockedAt, null);

      // A staff member records "changes requested" for the client: no lock, note is prefixed with the staff name.
      const changes = await rv.submitApproval(
        { kind: "staff", orgId: orgA, userId: user, userName: "Staff Somchai", previewId: newLink.preview.id, projectId },
        { decision: "CHANGES_REQUESTED", approverName: "คุณสมหญิง", approverEmail: "client@example.test", note: "ขอแก้สีปุ่ม", snapshotHash: newRes.snapshot.snapshotHash },
        { userAgent: "x".repeat(400) },
      );
      assert.equal(changes.locked, false);
      assert.equal(changes.approval.decision, "CHANGES_REQUESTED");
      assert.equal(changes.approval.note, "บันทึกแทนลูกค้าโดย Staff Somchai: ขอแก้สีปุ่ม");
      const stored = await prisma.wbApproval.findFirstOrThrow({ where: { id: changes.approval.id } });
      assert.equal(stored.userAgent?.length, 300);
      assert.equal(stored.snapshot, (await prisma.wbPreview.findFirstOrThrow({ where: { id: newLink.preview.id } })).snapshot);
      assert.equal((await prisma.wbProject.findFirstOrThrow({ where: { id: projectId } })).lockedAt, null);
      const after = await rv.resolvePreviewToken(newLink.token);
      assert.equal(after?.decision?.decision, "CHANGES_REQUESTED");
      assert.equal(after?.locked, false);
      // The staff source must name a preview of this project.
      await rejectsWith(() => rv.submitApproval({ kind: "staff", orgId: orgA, userId: user, previewId: newLink.preview.id, projectId: emptyProject.id }, good), 404);
    });

    await test("approval: two concurrent approvals give exactly one lock and one approved row", async () => {
      const link = await rv.createPreview(orgA, user, projectId, { label: "final" });
      const res = (await rv.resolvePreviewToken(link.token))!;
      assert.ok(res);
      const input = { decision: "APPROVED" as const, approverName: "คุณลูกค้า", approverEmail: "boss@example.test", note: "ใช้ได้เลย", snapshotHash: res.snapshot.snapshotHash };
      const revisionBefore = (await prisma.wbProject.findFirstOrThrow({ where: { id: projectId } })).revision;
      const settled = await Promise.allSettled([
        rv.submitApproval({ kind: "client", resolved: res }, input, { userAgent: "itest" }),
        rv.submitApproval({ kind: "client", resolved: res }, { ...input, approverName: "อีกคน" }, { userAgent: "itest" }),
      ]);
      const ok = settled.filter((s) => s.status === "fulfilled");
      const bad = settled.filter((s) => s.status === "rejected") as PromiseRejectedResult[];
      assert.equal(ok.length, 1);
      assert.equal(bad.length, 1);
      assert.ok(bad[0].reason instanceof WbError);
      assert.equal((bad[0].reason as WbError).status, 409);
      assert.equal(await prisma.wbApproval.count({ where: { organizationId: orgA, projectId, decision: "APPROVED" } }), 1);
      const p = await prisma.wbProject.findFirstOrThrow({ where: { id: projectId } });
      assert.ok(p.lockedAt);
      assert.equal(p.status, "APPROVED");
      assert.equal(p.revision, revisionBefore + 1);
      const approved = await prisma.wbApproval.findFirstOrThrow({ where: { organizationId: orgA, projectId, decision: "APPROVED" } });
      assert.equal(p.approvedApprovalId, approved.id);
      assert.equal(approved.snapshotHash, res.snapshot.snapshotHash);
      const live = await rv.resolvePreviewToken(link.token);
      assert.equal(live?.locked, true);
      assert.equal(live?.decision?.decision, "APPROVED");
    });

    const resolveLatestActive = async (previewId: string) => {
      // The token is never stored, so build the same value resolvePreviewToken returns from the row.
      const row = await prisma.wbPreview.findFirstOrThrow({ where: { id: previewId } });
      const snapshot = JSON.parse(row.snapshot);
      const project = await prisma.wbProject.findFirstOrThrow({ where: { id: row.projectId } });
      return {
        preview: { id: row.id, organizationId: row.organizationId, projectId: row.projectId, label: row.label, allowComments: row.allowComments, expiresAt: row.expiresAt as Date, snapshotHash: snapshot.snapshotHash as string },
        snapshot: snapshot as Parameters<typeof rv.loadPreviewPage>[0]["snapshot"],
        locked: project.lockedAt !== null,
        decision: null,
      };
    };

    await test("locked project: page patch, page create, design write, asset delete, new preview and client comment are refused", async () => {
      const link = (await prisma.wbPreview.findMany({ where: { projectId, revokedAt: null }, orderBy: { createdAt: "desc" } }))[0];
      assert.ok(link);
      const lockedPage = (await pages.getPage(orgA, home.id))!;
      await rejectsWith(() => pages.applyPagePatch(orgA, user, home.id, {
        baseRevision: lockedPage.page.revision,
        patch: { pageId: home.id, baseRevision: lockedPage.page.revision, origin: "editor", ops: [{ op: "set", id: HEADING, path: "content.text", value: "x", expectHash: lockedPage.doc.nodes[HEADING].h }] },
      }), 409);
      await rejectsWith(() => pages.createPage(orgA, user, projectId, { title: "More", slug: "more" }), 409);
      await rejectsWith(() => designs.applyDesignToProject(orgA, user, projectId, { libraryId: "any-library", overrides: {} }), 409);
      await rejectsWith(() => assets.deleteAsset(orgA, usedAsset.id), 409);
      assert.ok(await prisma.wbAsset.findFirst({ where: { id: usedAsset.id } }));
      await rejectsWith(() => rv.createPreview(orgA, user, projectId, {}), 409);
      const stillLinked = await prisma.wbPreview.findFirstOrThrow({ where: { id: link.id } });
      assert.ok(stillLinked.revokedAt === null);
      // The locked link now refuses client comments (resolved afresh, as the public page would).
      const fresh = await rv.resolvePreviewToken(commentsLink.token); // revoked by later links
      assert.equal(fresh, null);
      const lockedRes = {
        ...(await resolveLatestActive(link.id)),
      };
      assert.equal(lockedRes.locked, true);
      await rejectsWith(() => rv.addClientComment(lockedRes, { body: "x", authorName: "ลูกค้า", pageId: about.id }), 409);
      // The page has no lock of its own: reads still work.
      assert.ok(await pages.getPage(orgA, home.id));
    });

    await test("asset delete: an asset outside every snapshot and locked project can still be deleted", async () => {
      assert.equal(await assets.deleteAsset(orgA, freeAsset.id), true);
      assert.equal(await prisma.wbAsset.findFirst({ where: { id: freeAsset.id } }), null);
    });

    // ---------------------------------------------------------------- unlock
    await test("unlock: non-admin non-creator 403, wrong confirm 400, correct unlock clears the lock and keeps history", async () => {
      const stranger = { userId: otherUser, userName: "Other", isAdmin: false };
      await rejectsWith(() => rv.unlockProject(orgA, stranger, projectId, { confirm: "Review project", reason: "เหตุผล" }), 403);
      const admin = { userId: otherUser, userName: "Admin Anan", isAdmin: true };
      await rejectsWith(() => rv.unlockProject(orgA, admin, projectId, { confirm: "review project", reason: "เหตุผล" }), 400);
      await rejectsWith(() => rv.unlockProject(orgA, admin, projectId, { confirm: "Review project ", reason: "เหตุผล" }), 400);
      await rejectsWith(() => rv.unlockProject(orgA, admin, projectId, { confirm: "Review project", reason: "   " }), 400);
      assert.ok((await prisma.wbProject.findFirstOrThrow({ where: { id: projectId } })).lockedAt);

      const approvedBefore = await prisma.wbApproval.findFirstOrThrow({ where: { organizationId: orgA, projectId, decision: "APPROVED" } });
      const versionsBefore = await prisma.wbPageVersion.count({ where: { organizationId: orgA, projectId } });
      const unlocked = await rv.unlockProject(orgA, admin, projectId, { confirm: "Review project", reason: "ลูกค้าขอแก้ไขเพิ่ม" });
      assert.equal(unlocked.decision, "UNLOCKED");
      assert.equal(unlocked.note, "ลูกค้าขอแก้ไขเพิ่ม");
      assert.equal(unlocked.approverName, "Admin Anan");
      assert.equal(unlocked.snapshotHash, approvedBefore.snapshotHash);

      const p = await prisma.wbProject.findFirstOrThrow({ where: { id: projectId } });
      assert.equal(p.lockedAt, null);
      assert.equal(p.approvedApprovalId, null);
      assert.equal(p.status, "IN_REVIEW");
      assert.equal(await prisma.wbPreview.count({ where: { projectId, revokedAt: null } }), 0);
      const kept = await prisma.wbApproval.findFirst({ where: { id: approvedBefore.id } });
      assert.ok(kept);
      assert.equal(kept.snapshot, approvedBefore.snapshot);
      const approvals = await rv.listApprovals(orgA, projectId);
      assert.deepEqual(approvals.map((a) => a.decision).filter((d) => d !== "CHANGES_REQUESTED"), ["UNLOCKED", "APPROVED"]);
      assert.equal("snapshot" in approvals[0], false);
      // Frozen versions stay immutable.
      assert.equal(await prisma.wbPageVersion.count({ where: { organizationId: orgA, projectId } }), versionsBefore);
      assert.equal(await prisma.wbPageVersion.count({ where: { organizationId: orgA, projectId, reason: "PREVIEW", immutable: false } }), 0);
      // The asset stays protected by the old snapshots even though the project is no longer locked.
      await rejectsWith(() => assets.deleteAsset(orgA, usedAsset.id), 409);
      // Unlocking twice is refused; editing works again; the creator may unlock a later lock.
      await rejectsWith(() => rv.unlockProject(orgA, admin, projectId, { confirm: "Review project", reason: "again" }), 409);
      const lockedPage = (await pages.getPage(orgA, home.id))!;
      await pages.applyPagePatch(orgA, user, home.id, {
        baseRevision: lockedPage.page.revision,
        patch: { pageId: home.id, baseRevision: lockedPage.page.revision, origin: "editor", ops: [{ op: "set", id: HEADING, path: "content.text", value: "หลังปลดล็อก", expectHash: lockedPage.doc.nodes[HEADING].h }] },
      });
    });

    await test("creator may unlock their own project", async () => {
      const link = await rv.createPreview(orgA, user, projectId, {});
      const res = (await rv.resolvePreviewToken(link.token))!;
      await rv.submitApproval({ kind: "client", resolved: res }, { decision: "APPROVED", approverName: "ลูกค้า", snapshotHash: res.snapshot.snapshotHash });
      assert.ok((await prisma.wbProject.findFirstOrThrow({ where: { id: projectId } })).lockedAt);
      await rv.unlockProject(orgA, { userId: user, userName: "Creator", isAdmin: false }, projectId, { confirm: "Review project", reason: "แก้ไขเพิ่ม" });
      assert.equal((await prisma.wbProject.findFirstOrThrow({ where: { id: projectId } })).lockedAt, null);
    });

    // ---------------------------------------------------------------- isolation
    await test("organization isolation: another organization sees nothing and cannot act", async () => {
      const link = await rv.createPreview(orgA, user, projectId, {});
      const comment = (await rv.listComments(orgA, projectId, "ALL"))[0];
      const res = (await rv.resolvePreviewToken(link.token))!;
      await rejectsWith(() => rv.createPreview(orgB, user, projectId, {}), 404);
      await rejectsWith(() => rv.listPreviews(orgB, projectId), 404);
      await rejectsWith(() => rv.revokePreview(orgB, link.preview.id), 404);
      await rejectsWith(() => rv.listComments(orgB, projectId, "ALL"), 404);
      await rejectsWith(() => rv.addStaffComment(orgB, staff, projectId, { body: "x" }), 404);
      await rejectsWith(() => rv.setCommentStatus(orgB, user, comment.id, "RESOLVED"), 404);
      await rejectsWith(() => rv.listApprovals(orgB, projectId), 404);
      await rejectsWith(() => rv.unlockProject(orgB, { userId: user, userName: "x", isAdmin: true }, projectId, { confirm: "Review project", reason: "x" }), 404);
      await rejectsWith(() => rv.submitApproval({ kind: "staff", orgId: orgB, userId: user, previewId: link.preview.id }, { decision: "APPROVED", approverName: "x", snapshotHash: res.snapshot.snapshotHash }), 404);
      assert.deepEqual(await rv.listReviewOverview(orgB), []);
      assert.equal((await prisma.wbComment.findFirstOrThrow({ where: { id: comment.id } })).status, comment.status);
      assert.equal((await rv.listPreviews(orgA, projectId)).some((p) => p.id === link.preview.id && p.state === "ACTIVE"), true);
      assert.equal((await prisma.wbProject.findFirstOrThrow({ where: { id: projectId } })).lockedAt, null);
    });
  } finally {
    for (const org of [orgA, orgB]) {
      const where = { organizationId: org };
      await prisma.wbComment.deleteMany({ where });
      await prisma.wbApproval.deleteMany({ where });
      await prisma.wbPreview.deleteMany({ where });
      await prisma.wbPageVersion.deleteMany({ where });
      await prisma.wbPage.deleteMany({ where });
      await prisma.wbAssetBlob.deleteMany({ where });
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
