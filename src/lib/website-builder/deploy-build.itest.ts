/**
 * Data side of a WordPress push (freeze, assets, package build, package storage) against the LOCAL database only.
 * No WordPress call, no network.
 * Run: L='postgresql://postgres:localdev@127.0.0.1:15432/plans_seo_local?schema=plans_seo_pipeline' \
 *      DATABASE_URL="$L" DIRECT_URL="$L" npx tsx src/lib/website-builder/deploy-build.itest.ts
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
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

// 1x1 PNG
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

async function main() {
  if (!(process.env.DATABASE_URL || "").includes("127.0.0.1") || !(process.env.DIRECT_URL || "").includes("127.0.0.1")) {
    console.error("Refused: DATABASE_URL and DIRECT_URL must both point at 127.0.0.1 (local database)");
    process.exit(1);
  }
  const { prisma } = await import("@/lib/prisma");
  const customers = await import("./customers-server");
  const projects = await import("./projects-server");
  const pages = await import("./pages-server");
  const rv = await import("./reviews-server");
  const db = await import("./deploy-build");
  const { EXAMPLE_TREE_INPUT } = await import("./tree/fixtures/example-tree");
  const { EXAMPLE_CAPS } = await import("./elementor/fixtures");

  const stamp = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  const orgA = `itest-wbdb-orgA-${stamp}`;
  const orgB = `itest-wbdb-orgB-${stamp}`;
  const user = `itest-wbdb-user-${stamp}`;
  const ctx = { orgId: orgA, userId: user, role: "ADMIN", userName: "Tester", isAdmin: true } as unknown as Parameters<typeof db.freezeForPush>[0];
  const CONN = `conn-${stamp}`;
  const CONN2 = `conn2-${stamp}`;
  const SITE = "https://client.example.test";
  const CONTAINER = "a1c3e50";

  const createdProjects: string[] = [];
  const deploymentIds: string[] = [];
  const assetIds: string[] = [];

  try {
    const cust = await customers.createCustomer(orgA, user, {
      name: "Push Co", industry: null, website: null, contactName: null, contactEmail: null, contactPhone: null, notes: null,
    });
    const proj = await projects.createProject(orgA, user, { customerId: cust.id, name: "Push project", language: "th", siteType: null, brief: null });
    createdProjects.push(proj.id);
    const projectId = proj.id;
    const empty = await projects.createProject(orgA, user, { customerId: cust.id, name: "Empty push project", language: "th", siteType: null, brief: null });
    createdProjects.push(empty.id);

    const sha = createHash("sha256").update(PNG).digest("hex");
    const asset = await prisma.wbAsset.create({
      data: {
        organizationId: orgA, projectId, kind: "IMAGE", name: "hero.png", mimeType: "image/png", sizeBytes: PNG.length,
        sha256: sha, alt: "ภาพหลัก", createdById: user,
      },
    });
    assetIds.push(asset.id);
    await prisma.wbAssetBlob.create({ data: { id: asset.id, organizationId: orgA, data: PNG } });
    // An asset of another organization, referenced by the same page: must be skipped.
    const foreign = await prisma.wbAsset.create({
      data: { organizationId: orgB, kind: "IMAGE", name: "foreign.png", mimeType: "image/png", sizeBytes: 1, sha256: "c".repeat(64), createdById: user },
    });
    assetIds.push(foreign.id);

    // The fixture with the tokens a fresh project does not have mapped to ones it has (type.lead, color.border, color.accentText).
    const TOKEN_MAP: Record<string, string> = { "type.lead": "type.body", "color.border": "color.muted", "color.accentText": "color.onPrimary" };
    const plainNodes: Record<string, unknown> = {};
    for (const id of Object.keys(EXAMPLE_TREE_INPUT.nodes)) {
      const n = EXAMPLE_TREE_INPUT.nodes[id] as { tokens?: Record<string, string> };
      const tokens: Record<string, string> = {};
      for (const k of Object.keys(n.tokens || {})) tokens[k] = TOKEN_MAP[(n.tokens || {})[k]] || (n.tokens || {})[k];
      plainNodes[id] = { ...n, tokens };
    }
    const homeDoc = {
      ...EXAMPLE_TREE_INPUT,
      nodes: {
        ...plainNodes,
        [CONTAINER]: {
          ...(plainNodes[CONTAINER] as object),
          assets: { "style.backgroundImage": { assetId: asset.id, decorative: true } },
        },
      },
    };
    const about = await pages.createPage(orgA, user, projectId, { title: "เกี่ยวกับเรา", slug: "about" });
    // The fixture links to a page that exists only in its own data: point it at the real about page.
    const linkNode = (homeDoc.nodes as unknown as Record<string, { content: Record<string, unknown> }>)["9f2b6d8"];
    assert.ok(linkNode && linkNode.content.link, "fixture node with a link");
    linkNode.content = { ...linkNode.content, link: { ...(linkNode.content.link as object), pageId: about.id } };
    const home = await pages.createPage(orgA, user, projectId, {
      title: "หน้าแรก", slug: "home", isHome: true, doc: homeDoc, seo: { title: "SEO หน้าแรก", metadesc: "รายละเอียดหน้าแรก", focuskw: "เว็บไซต์" },
    });

    // ---------------------------------------------------------------- freeze
    let pinned: Awaited<ReturnType<typeof db.freezeForPush>>;
    await test("PREVIEW freeze: no pages is 409, then one PUSH version per page, a second call reuses them", async () => {
      await rejectsWith(() => db.freezeForPush({ ...ctx }, empty.id, "PREVIEW"), 409);
      await rejectsWith(() => db.freezeForPush({ ...ctx }, "no-such-project", "PREVIEW"), 404);
      await rejectsWith(() => db.freezeForPush({ ...ctx, orgId: orgB }, projectId, "PREVIEW"), 404);

      pinned = await db.freezeForPush(ctx, projectId, "PREVIEW");
      assert.equal(pinned.approvalId, null);
      assert.equal(pinned.pages.length, 2);
      assert.equal(pinned.pages[0].pageId, home.id, "home first");
      assert.equal(typeof pinned.dsRevision, "number");
      for (const p of pinned.pages) {
        const v = await prisma.wbPageVersion.findFirstOrThrow({ where: { id: p.versionId } });
        assert.equal(v.reason, "PUSH");
        assert.equal(v.immutable, true);
        assert.equal(v.pageId, p.pageId);
        assert.equal(v.organizationId, orgA);
      }
      const again = await db.freezeForPush(ctx, projectId, "PREVIEW");
      assert.deepEqual(again.pages, pinned.pages);
      assert.equal(await prisma.wbPageVersion.count({ where: { pageId: home.id } }), 1);
    });

    await test("PREVIEW freeze after an edit writes version 2 for that page only", async () => {
      const cur = await pages.getPage(orgA, about.id);
      assert.ok(cur);
      await prisma.wbPage.update({ where: { id: about.id }, data: { seo: JSON.stringify({ title: "เกี่ยวกับ", metadesc: "", focuskw: "" }) } });
      const next = await db.freezeForPush(ctx, projectId, "PREVIEW");
      assert.equal(next.pages.find((p) => p.pageId === home.id)?.versionId, pinned.pages.find((p) => p.pageId === home.id)?.versionId);
      assert.notEqual(next.pages.find((p) => p.pageId === about.id)?.versionId, pinned.pages.find((p) => p.pageId === about.id)?.versionId);
      assert.equal(await prisma.wbPageVersion.count({ where: { pageId: about.id } }), 2);
      pinned = next;
    });

    await test("FINAL is refused while the project is not approved", async () => {
      const e = await rejectsWith(() => db.freezeForPush(ctx, projectId, "FINAL"), 409);
      assert.equal(e.message, "ต้องให้ลูกค้าอนุมัติก่อนจึงจะ push ขึ้นเว็บจริงได้");
    });

    // ---------------------------------------------------------------- assets
    await test("listPushAssets: only this org's asset, before and after saveRemoteAsset", async () => {
      const before = await db.listPushAssets(orgA, projectId, pinned, CONN);
      assert.equal(before.length, 1);
      assert.equal(before[0].assetId, asset.id);
      assert.equal(before[0].sha256, `sha256:${sha}`);
      assert.equal(before[0].name, "hero.png");
      assert.equal(before[0].alt, "ภาพหลัก");
      assert.equal(before[0].bytes, PNG.length);
      assert.equal(before[0].remote, null);

      await db.saveRemoteAsset(orgA, asset.id, CONN, { attachmentId: 77, url: `${SITE}/wp-content/hero.png`, sha256: `sha256:${sha}` });
      const after = await db.listPushAssets(orgA, projectId, pinned, CONN);
      assert.deepEqual(after[0].remote, { attachmentId: 77, url: `${SITE}/wp-content/hero.png` });
      const other = await db.listPushAssets(orgA, projectId, pinned, CONN2);
      assert.equal(other[0].remote, null, "another connection has no attachment");
      await rejectsWith(() => db.saveRemoteAsset(orgB, asset.id, CONN, { attachmentId: 1, url: "u", sha256: "s" }), 404);
      await db.saveRemoteAsset(orgA, asset.id, CONN2, { attachmentId: 5, url: `${SITE}/x.png`, sha256: "s" });
      const row = await prisma.wbAsset.findFirstOrThrow({ where: { id: asset.id } });
      assert.deepEqual(Object.keys(JSON.parse(row.remoteMap)).sort(), [CONN, CONN2].sort());
      await db.dropRemoteAssets(orgA, [asset.id], CONN2);
      const row2 = await prisma.wbAsset.findFirstOrThrow({ where: { id: asset.id } });
      assert.deepEqual(Object.keys(JSON.parse(row2.remoteMap)), [CONN]);
    });

    await test("saveRemoteAsset in parallel keeps every connection", async () => {
      const ids = ["p1", "p2", "p3", "p4", "p5"].map((s) => `${s}-${stamp}`);
      await Promise.all(ids.map((c, i) => db.saveRemoteAsset(orgA, asset.id, c, { attachmentId: 100 + i, url: `${SITE}/${i}.png`, sha256: "s" })));
      const row = await prisma.wbAsset.findFirstOrThrow({ where: { id: asset.id } });
      const keys = Object.keys(JSON.parse(row.remoteMap));
      for (const c of ids) assert.ok(keys.indexOf(c) >= 0, `lost ${c}`);
      await db.dropRemoteAssets(orgA, [asset.id], ids[0]);
      await Promise.all(ids.slice(1).map((c) => db.dropRemoteAssets(orgA, [asset.id], c)));
      const row2 = await prisma.wbAsset.findFirstOrThrow({ where: { id: asset.id } });
      assert.deepEqual(Object.keys(JSON.parse(row2.remoteMap)), [CONN]);
    });

    await test("readPushAssetBytes: ok, wrong org, tampered blob, missing blob, 'sha256:' prefix column", async () => {
      const ok = await db.readPushAssetBytes(orgA, asset.id);
      assert.ok(ok);
      assert.equal(Buffer.compare(Buffer.from(ok.bytes), PNG), 0);
      assert.equal(ok.mimeType, "image/png");
      assert.equal(ok.name, "hero.png");
      assert.equal(ok.alt, "ภาพหลัก");
      assert.equal(await db.readPushAssetBytes(orgB, asset.id), null);

      await prisma.wbAsset.update({ where: { id: asset.id }, data: { sha256: `sha256:${sha}` } });
      assert.ok(await db.readPushAssetBytes(orgA, asset.id), "prefixed column accepted");
      const listed = await db.listPushAssets(orgA, projectId, pinned, CONN);
      assert.equal(listed[0].sha256, `sha256:${sha}`);
      await prisma.wbAsset.update({ where: { id: asset.id }, data: { sha256: sha } });

      await prisma.wbAssetBlob.update({ where: { id: asset.id }, data: { data: Buffer.concat([PNG, Buffer.from([0])]) } });
      assert.equal(await db.readPushAssetBytes(orgA, asset.id), null, "tampered");
      await prisma.wbAssetBlob.delete({ where: { id: asset.id } });
      assert.equal(await db.readPushAssetBytes(orgA, asset.id), null, "missing blob");
      await prisma.wbAssetBlob.create({ data: { id: asset.id, organizationId: orgA, data: PNG } });
      assert.ok(await db.readPushAssetBytes(orgA, asset.id));
    });

    // ---------------------------------------------------------------- build
    const args = (deploymentId: string, connectionId: string, mode: "preview" | "final" = "preview") => ({
      projectId, deploymentId, connectionId, siteUrl: SITE, mode, pinned, caps: EXAMPLE_CAPS,
    });
    let built: Awaited<ReturnType<typeof db.buildPushPackage>>;
    const dep1 = `itestdep1${stamp.replace(/[^0-9a-z]/gi, "")}`;
    deploymentIds.push(dep1);

    await test("buildPushPackage refuses while the asset has no attachment on that connection, succeeds after", async () => {
      const refused = await db.buildPushPackage(orgA, args(dep1, CONN2));
      assert.equal(refused.ok, false);
      if (!refused.ok) assert.deepEqual(refused.issues.map((i) => i.code), ["E_ASSET_NOT_UPLOADED"]);

      built = await db.buildPushPackage(orgA, args(dep1, CONN));
      if (!built.ok) assert.fail(`build failed: ${JSON.stringify(built.issues)}`);
      assert.deepEqual(built.pkg.manifest.target, { siteUrl: SITE, mode: "preview" });
      assert.equal(built.pkg.manifest.counts.pages, 2);
      assert.equal(built.pkg.manifest.counts.assets, 1);
      assert.equal(built.pkg.manifest.deploymentId, dep1);
      assert.equal(built.pkg.manifest.projectId, projectId);
      assert.match(built.packageHash, /^sha256:[0-9a-f]{64}$/);
      assert.equal(built.packageHash, built.pkg.manifest.packageHash);
      assert.ok(built.pkg.files.length >= 9);

      const byPath: Record<string, string> = {};
      for (const f of built.pkg.files) byPath[f.path] = f.text;
      const seo = JSON.parse(byPath["seo.json"]);
      assert.equal(JSON.stringify(seo).includes('"noindex":false'), false, "preview: every page is noindex");
      assert.equal(JSON.stringify(seo).includes('"noindex":true'), true);
      const nav = JSON.parse(byPath["navigation.json"]);
      assert.ok(JSON.stringify(nav).includes(about.id));
      const site = JSON.parse(byPath["site-settings.json"]);
      assert.ok(JSON.stringify(site).includes(home.id), "front page is the home page");
      assert.ok(byPath["design-system.json"].includes("Push project"), "identity.name = project name");
    });

    await test("buildPushPackage is deterministic", async () => {
      const again = await db.buildPushPackage(orgA, args(dep1, CONN));
      assert.ok(again.ok && built.ok);
      if (again.ok && built.ok) assert.equal(again.packageHash, built.packageHash);
      // Final mode changes the manifest (and drops the forced noindex), so the hash differs.
      const fin = await db.buildPushPackage(orgA, args(dep1, CONN, "final"));
      assert.ok(fin.ok);
      if (fin.ok && built.ok) assert.notEqual(fin.packageHash, built.packageHash);
    });

    await test("a compile error comes back as issues with code and message only", async () => {
      const bad = await db.buildPushPackage(orgA, { ...args(dep1, CONN), siteUrl: "not a url" });
      assert.equal(bad.ok, false);
      if (!bad.ok) {
        assert.ok(bad.issues.length > 0);
        for (const i of bad.issues) assert.deepEqual(Object.keys(i).sort(), ["code", "message"]);
      }
      await rejectsWith(() => db.buildPushPackage(orgB, args(dep1, CONN)), 404);
    });

    // ---------------------------------------------------------------- storage
    await test("storePackage then loadPackage: same hash, byte-identical files; other org and tampering give null", async () => {
      assert.ok(built.ok);
      if (!built.ok) return;
      assert.equal(await db.loadPackage(orgA, dep1), null);
      const pkg = built.pkg;
      const id = await db.storePackage(orgA, dep1, pkg);
      assert.equal(id, `wbpkg_${dep1}`);
      const raw = await prisma.wbAssetBlob.findFirstOrThrow({ where: { id } });
      assert.equal(raw.organizationId, orgA);
      assert.equal(raw.data[0], 0x1f, "gzip magic");
      assert.equal(raw.data[1], 0x8b);
      // Storing twice replaces.
      await db.storePackage(orgA, dep1, built.pkg);
      assert.equal(await prisma.wbAssetBlob.count({ where: { id } }), 1);

      const back = await db.loadPackage(orgA, dep1);
      assert.ok(back);
      assert.equal(back.manifest.packageHash, built.packageHash);
      assert.deepEqual(back.manifest, built.pkg.manifest);
      assert.equal(back.files.length, built.pkg.files.length);
      back.files.forEach((f, i) => {
        const o = pkg.files[i];
        assert.equal(f.path, o.path);
        assert.equal(f.sha256, o.sha256);
        assert.equal(f.size, o.size);
        assert.equal(Buffer.compare(Buffer.from(f.bytes), Buffer.from(o.bytes)), 0);
      });
      assert.equal(await db.loadPackage(orgB, dep1), null);
      await rejectsWith(() => db.storePackage(orgB, dep1, pkg), 404);

      // A damaged file text no longer matches the manifest hash.
      const zlib = await import("node:zlib");
      const obj = JSON.parse(zlib.gunzipSync(raw.data).toString("utf8"));
      obj.files[0].text = obj.files[0].text + " ";
      await prisma.wbAssetBlob.update({ where: { id }, data: { data: zlib.gzipSync(Buffer.from(JSON.stringify(obj))) } });
      assert.equal(await db.loadPackage(orgA, dep1), null);
      await prisma.wbAssetBlob.update({ where: { id }, data: { data: Buffer.from("not gzip") } });
      assert.equal(await db.loadPackage(orgA, dep1), null);

      await db.deletePackage(orgB, dep1);
      assert.equal(await prisma.wbAssetBlob.count({ where: { id } }), 1, "other org cannot delete");
      await db.deletePackage(orgA, dep1);
      assert.equal(await prisma.wbAssetBlob.count({ where: { id } }), 0);
      await db.deletePackage(orgA, dep1);
      assert.equal(await db.loadPackage(orgA, dep1), null);
    });

    await test("dropRemoteAssets makes the build refuse again", async () => {
      await db.dropRemoteAssets(orgA, [asset.id, "no-such-asset"], CONN);
      const listed = await db.listPushAssets(orgA, projectId, pinned, CONN);
      assert.equal(listed[0].remote, null);
      const r = await db.buildPushPackage(orgA, args(dep1, CONN));
      assert.equal(r.ok, false);
      await db.dropRemoteAssets(orgA, [], CONN);
    });

    await test("pinnedPageIndex: title, slug and version of each pinned page", async () => {
      const idx = await db.pinnedPageIndex(orgA, pinned);
      assert.deepEqual(Object.keys(idx).sort(), [home.id, about.id].sort());
      assert.deepEqual(idx[home.id], { title: "หน้าแรก", slug: "home", versionId: pinned.pages.find((p) => p.pageId === home.id)?.versionId });
      assert.equal(idx[about.id].slug, "about");
      assert.deepEqual(await db.pinnedPageIndex(orgB, pinned), {});
      assert.deepEqual(await db.pinnedPageIndex(orgA, { pages: [], approvalId: null, dsRevision: 0 }), {});
    });

    // ---------------------------------------------------------------- FINAL
    await test("FINAL after approval: pins the approved versions; a changed treeHash is refused", async () => {
      const out = await rv.createPreview(orgA, user, projectId, {});
      const resolved = await rv.resolvePreviewToken(out.token);
      assert.ok(resolved);
      await rv.submitApproval({ kind: "client", resolved }, {
        decision: "APPROVED", approverName: "ลูกค้า", snapshotHash: resolved.snapshot.snapshotHash,
      });
      const fin = await db.freezeForPush(ctx, projectId, "FINAL");
      assert.ok(fin.approvalId);
      assert.deepEqual(fin.pages.map((p) => p.versionId).sort(), resolved.snapshot.pages.map((p) => p.versionId).sort());
      assert.equal(fin.dsRevision, resolved.snapshot.designSystem.revision);
      await rejectsWith(() => db.freezeForPush({ ...ctx, orgId: orgB }, projectId, "FINAL"), 404);

      const victim = fin.pages[0].versionId;
      const original = await prisma.wbPageVersion.findFirstOrThrow({ where: { id: victim } });
      try {
        await prisma.wbPageVersion.update({ where: { id: victim }, data: { treeHash: "f".repeat(64) } });
        await rejectsWith(() => db.freezeForPush(ctx, projectId, "FINAL"), 409);
        await prisma.wbPageVersion.update({ where: { id: victim }, data: { treeHash: original.treeHash, immutable: false } });
        await rejectsWith(() => db.freezeForPush(ctx, projectId, "FINAL"), 409);
      } finally {
        await prisma.wbPageVersion.update({ where: { id: victim }, data: { treeHash: original.treeHash, immutable: original.immutable } });
      }
      assert.ok(await db.freezeForPush(ctx, projectId, "FINAL"));
    });
  } finally {
    for (const d of deploymentIds) await prisma.wbAssetBlob.deleteMany({ where: { id: `wbpkg_${d}` } });
    await prisma.wbAssetBlob.deleteMany({ where: { id: { in: assetIds } } });
    await prisma.wbAsset.deleteMany({ where: { id: { in: assetIds } } });
    for (const org of [orgA, orgB]) {
      await prisma.wbApproval.deleteMany({ where: { organizationId: org } });
      await prisma.wbPreview.deleteMany({ where: { organizationId: org } });
      await prisma.wbPageVersion.deleteMany({ where: { organizationId: org } });
      await prisma.wbPage.deleteMany({ where: { organizationId: org } });
      await prisma.wbDesignSystem.deleteMany({ where: { organizationId: org } });
      await prisma.wbProject.deleteMany({ where: { organizationId: org } });
      await prisma.wbCustomer.deleteMany({ where: { organizationId: org } });
    }
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
