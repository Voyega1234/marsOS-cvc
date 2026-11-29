/**
 * Website Builder public client preview (render, review bar, comments page, form handlers, asset and comments routes)
 * against the LOCAL database only.
 * Run: L='postgresql://postgres:localdev@127.0.0.1:15432/plans_seo_local?schema=plans_seo_pipeline' \
 *      DATABASE_URL="$L" DIRECT_URL="$L" npx tsx src/lib/website-builder/reviews-public.itest.ts
 */
import test from "node:test";
import assert from "node:assert/strict";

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
  const pub = await import("./reviews-public");
  const homeRoute = await import("@/app/share/wb/[token]/route");
  const pageRoute = await import("@/app/share/wb/[token]/p/[pageId]/route");
  const assetRoute = await import("@/app/share/wb/[token]/a/[assetId]/route");
  const commentsRoute = await import("@/app/share/wb/[token]/comments/route");
  const { EXAMPLE_TREE_INPUT } = await import("./tree/fixtures/example-tree");

  const stamp = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  const orgA = `itest-wbp-orgA-${stamp}`;
  const user = `itest-wbp-user-${stamp}`;
  const HEADING = "2b7d4f1";
  const CONTAINER = "a1c3e50";
  const XSS = "<script>alert(1)</script>";

  try {
    const cust = await customers.createCustomer(orgA, user, {
      name: "Public Co", industry: null, website: null, contactName: null, contactEmail: null, contactPhone: null, notes: null,
    });
    const proj = await projects.createProject(orgA, user, { customerId: cust.id, name: "Public project", language: "th", siteType: null, brief: null });
    const projectId = proj.id;
    const xssProj = await projects.createProject(orgA, user, { customerId: cust.id, name: XSS, language: "th", siteType: null, brief: null });

    const usedAsset = await prisma.wbAsset.create({
      data: { organizationId: orgA, projectId, kind: "IMAGE", name: "used.png", mimeType: "image/png", sizeBytes: 4, sha256: "a".repeat(64), width: 10, height: 10, createdById: user },
    });
    await prisma.wbAssetBlob.create({ data: { id: usedAsset.id, organizationId: orgA, data: Buffer.from([1, 2, 3, 4]) } });
    const freeAsset = await prisma.wbAsset.create({
      data: { organizationId: orgA, projectId, kind: "IMAGE", name: "free.png", mimeType: "image/png", sizeBytes: 4, sha256: "b".repeat(64), createdById: user },
    });
    await prisma.wbAssetBlob.create({ data: { id: freeAsset.id, organizationId: orgA, data: Buffer.from([5, 6, 7, 8]) } });

    const homeDoc = {
      ...EXAMPLE_TREE_INPUT,
      nodes: {
        ...EXAMPLE_TREE_INPUT.nodes,
        [CONTAINER]: { ...EXAMPLE_TREE_INPUT.nodes[CONTAINER], assets: { "style.backgroundImage": { assetId: usedAsset.id, decorative: true } } },
      },
    };
    const home = await pages.createPage(orgA, user, projectId, { title: "หน้าแรก", slug: "home", isHome: true, doc: homeDoc, seo: { title: "SEO หน้าแรก", metadesc: "", focuskw: "" } });
    const about = await pages.createPage(orgA, user, projectId, { title: "เกี่ยวกับเรา", slug: "about" });
    const xssPage = await pages.createPage(orgA, user, xssProj.id, { title: 'Tom & "Jerry"', slug: "x", isHome: true });

    const link = await rv.createPreview(orgA, user, projectId, { label: "public" });
    const token = link.token;
    const resolved = (await rv.resolvePreviewToken(token))!;
    assert.ok(resolved);

    // ---------------------------------------------------------------- render
    await test("render: home and second page, review bar, no script, links and image src go through the token", async () => {
      const h = await pub.renderPublicPage(token, resolved, null);
      assert.ok(h);
      const a = await pub.renderPublicPage(token, resolved, about.id);
      assert.ok(a);
      for (const html of [h, a]) {
        assert.equal(html.toLowerCase().includes("<script"), false);
        assert.ok(html.includes('class="wbr-bar"'));
        assert.ok(html.includes("Public project"));
        assert.ok(html.includes("รออนุมัติ"));
        assert.ok(html.includes("ลิงก์หมดอายุ"));
        assert.ok(html.includes(`href="/share/wb/${token}/comments"`));
        assert.ok(html.includes(`href="/share/wb/${token}"`));
        assert.ok(html.includes(`href="/share/wb/${token}/p/${about.id}"`));
        assert.ok(html.includes("noindex"));
        // The bar sits directly after <body> and before the page's own root element.
        assert.ok(html.indexOf('<body><div class="wbr-bar"') > 0);
        assert.ok(html.indexOf('class="wbr-bar"') < html.indexOf("elementor wb-doc"));
        assert.ok(html.indexOf("</head>") > html.indexOf("wbr-bar{"));
      }
      assert.ok(h.includes("<title>SEO หน้าแรก</title>"));
      assert.ok(a.includes("<title>เกี่ยวกับเรา</title>"));
      assert.ok(h.includes('aria-current="page"'));
      assert.ok(h.includes(`/share/wb/${token}/a/${usedAsset.id}`));
      assert.equal(h.includes(freeAsset.id), false);
      assert.equal(h.includes("/api/website-builder"), false);
      // Explicit home id renders the same page as null.
      const again = await pub.renderPublicPage(token, resolved, home.id);
      assert.equal(again, h);
    });

    await test("render: an edit of the live page afterwards does not change the public HTML", async () => {
      const before = (await pub.renderPublicPage(token, resolved, home.id))!;
      const doc = (await pages.getPage(orgA, home.id))!;
      await pages.applyPagePatch(orgA, user, home.id, {
        baseRevision: doc.page.revision,
        patch: { pageId: home.id, baseRevision: doc.page.revision, origin: "editor", ops: [{ op: "set", id: HEADING, path: "content.text", value: "แก้หลังส่งให้ลูกค้า", expectHash: doc.doc.nodes[HEADING].h }] },
      });
      const after = (await pub.renderPublicPage(token, resolved, home.id))!;
      assert.equal(after, before);
      assert.equal(after.includes("แก้หลังส่งให้ลูกค้า"), false);
    });

    await test("dead tokens and foreign pages give null / the same 404", async () => {
      const second = await rv.createPreview(orgA, user, projectId, { replaceEarlier: false, expiresInDays: 1 });
      const res2 = (await rv.resolvePreviewToken(second.token))!;
      assert.ok(res2);
      assert.ok(await pub.renderPublicPage(second.token, res2, null));
      await prisma.wbPreview.update({ where: { id: second.preview.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
      for (const bad of [second.token, "short", "x".repeat(43), "A".repeat(43), ""]) {
        const r = await rv.resolvePreviewToken(bad);
        assert.equal(r, null);
        const resp = await homeRoute.GET(new Request("http://localhost/share/wb/x"), { params: { token: bad } });
        assert.equal(resp.status, 404);
      }
      const revoked = await rv.createPreview(orgA, user, projectId, { replaceEarlier: false });
      await rv.revokePreview(orgA, revoked.preview.id);
      assert.equal(await rv.resolvePreviewToken(revoked.token), null);

      // A page of another project is not in this snapshot.
      assert.equal(await pub.renderPublicPage(token, resolved, xssPage.id), null);
      assert.equal(await pub.renderPublicPage(token, resolved, "nope"), null);

      const nf = pub.notFoundResponse();
      assert.equal(nf.status, 404);
      assert.match(nf.headers.get("content-security-policy") || "", /script-src 'none'/);
      assert.equal(nf.headers.get("cache-control"), "private, no-store");
      const bodies = new Set<string>();
      bodies.add(await nf.text());
      const r1 = await homeRoute.GET(new Request("http://localhost/x"), { params: { token: "x".repeat(43) } });
      const r2 = await pageRoute.GET(new Request("http://localhost/x"), { params: { token, pageId: xssPage.id } });
      const r3 = await commentsRoute.GET(new Request("http://localhost/x"), { params: { token: "bad" } });
      for (const r of [r1, r2, r3]) {
        assert.equal(r.status, 404);
        bodies.add(await r.text());
      }
      assert.equal(bodies.size, 1);
    });

    await test("routes: home 200 with headers and view counted; page route; comments POST is a 404 while forms are off", async () => {
      assert.equal(pub.CLIENT_FORMS_ENABLED, false);
      const r = await homeRoute.GET(new Request("http://localhost/x"), { params: { token } });
      assert.equal(r.status, 200);
      assert.match(r.headers.get("content-type") || "", /text\/html/);
      assert.match(r.headers.get("x-robots-tag") || "", /noindex/);
      assert.equal(r.headers.get("referrer-policy"), "no-referrer");
      assert.ok((await r.text()).includes("wbr-bar"));
      const row = await prisma.wbPreview.findFirstOrThrow({ where: { id: resolved.preview.id } });
      assert.ok(row.viewCount >= 1);
      const p = await pageRoute.GET(new Request("http://localhost/x"), { params: { token, pageId: about.id } });
      assert.equal(p.status, 200);
      const c = await commentsRoute.GET(new Request("http://localhost/x?done=comment"), { params: { token } });
      assert.equal(c.status, 200);
      assert.ok((await c.text()).includes("ทีมงานจะบันทึกให้"));
      const post = await commentsRoute.POST(
        new Request("http://localhost/x", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "action=comment&body=hi&authorName=a&pageId=" + home.id }),
        { params: { token } },
      );
      assert.equal(post.status, 404);
      assert.equal(await prisma.wbComment.count({ where: { organizationId: orgA, projectId } }), 0);
    });

    await test("asset route: snapshot image served with safe headers; outside the snapshot, bad token and SVG are the same 404", async () => {
      const ok = await assetRoute.GET(new Request("http://localhost/x"), { params: { token, assetId: usedAsset.id } });
      assert.equal(ok.status, 200);
      assert.equal(ok.headers.get("content-type"), "image/png");
      assert.equal(ok.headers.get("content-length"), "4");
      assert.equal(ok.headers.get("x-content-type-options"), "nosniff");
      assert.equal(ok.headers.get("cross-origin-resource-policy"), "same-origin");
      assert.equal(ok.headers.get("content-disposition"), "inline");
      assert.deepEqual(Array.from(new Uint8Array(await ok.arrayBuffer())), [1, 2, 3, 4]);

      const notFoundBody = await pub.notFoundResponse().text();
      const outside = await assetRoute.GET(new Request("http://localhost/x"), { params: { token, assetId: freeAsset.id } });
      assert.equal(outside.status, 404);
      assert.equal(await outside.text(), notFoundBody);
      const badTok = await assetRoute.GET(new Request("http://localhost/x"), { params: { token: "bad", assetId: usedAsset.id } });
      assert.equal(badTok.status, 404);

      await prisma.wbAsset.update({ where: { id: usedAsset.id }, data: { mimeType: "image/svg+xml" } });
      const svg = await assetRoute.GET(new Request("http://localhost/x"), { params: { token, assetId: usedAsset.id } });
      assert.equal(svg.status, 404);
      assert.equal(await svg.text(), notFoundBody);
      await prisma.wbAsset.update({ where: { id: usedAsset.id }, data: { mimeType: "image/png" } });
    });

    await test("escaping: project name, page title and comment text appear escaped, never as markup", async () => {
      const xssLink = await rv.createPreview(orgA, user, xssProj.id, {});
      const xr = (await rv.resolvePreviewToken(xssLink.token))!;
      assert.ok(xr);
      const out = await pub.handleClientComment(xssLink.token, { body: `hello ${XSS}\nline2`, authorName: XSS, pageId: xssPage.id });
      assert.ok("redirect" in out, JSON.stringify(out));
      const page = (await pub.renderPublicPage(xssLink.token, xr, null))!;
      assert.ok(page);
      assert.equal(page.includes(XSS), false);
      assert.ok(page.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
      assert.ok(page.includes("Tom &amp; &quot;Jerry&quot;"));
      const html = await pub.renderCommentsPage(xssLink.token, xr);
      assert.equal(html.includes(XSS), false);
      assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
      assert.ok(html.includes("<br>line2"));
      assert.ok(html.includes("ลูกค้า"));
      assert.equal(html.toLowerCase().includes("<script"), false);
      assert.equal(html.includes("<form"), false);
    });

    await test("handlers: comment stored as CLIENT; wrong hash refused; right hash locks; later render shows state", async () => {
      const okC = await pub.handleClientComment(token, { body: "ข้อความทดสอบ", authorName: "คุณลูกค้า", pageId: about.id });
      assert.deepEqual(okC, { redirect: `/share/wb/${token}/comments?done=comment` });
      const stored = await prisma.wbComment.findMany({ where: { organizationId: orgA, projectId, previewId: resolved.preview.id } });
      assert.equal(stored.length, 1);
      assert.equal(stored[0].authorType, "CLIENT");
      const list = await pub.renderCommentsPage(token, resolved);
      assert.ok(list.includes("ข้อความทดสอบ"));

      const badC = await pub.handleClientComment(token, { body: "", authorName: "x", pageId: about.id });
      assert.ok("error" in badC);
      const noLink = await pub.handleClientComment("bad", { body: "x", authorName: "x", pageId: about.id });
      assert.ok("error" in noLink && noLink.status === 404);

      const wrong = await pub.handleClientDecision(token, { decision: "APPROVED", approverName: "คุณลูกค้า", snapshotHash: "0".repeat(64) });
      assert.ok("error" in wrong);
      assert.equal((await prisma.wbProject.findFirstOrThrow({ where: { id: projectId } })).lockedAt, null);

      const good = await pub.handleClientDecision(token, { decision: "APPROVED", approverName: "คุณลูกค้า", snapshotHash: resolved.snapshot.snapshotHash }, { userAgent: "itest" });
      assert.deepEqual(good, { redirect: `/share/wb/${token}/comments?done=decision` });
      assert.notEqual((await prisma.wbProject.findFirstOrThrow({ where: { id: projectId } })).lockedAt, null);

      const after = (await rv.resolvePreviewToken(token))!;
      assert.equal(after.locked, true);
      const html = (await pub.renderPublicPage(token, after, null))!;
      assert.ok(html.includes("อนุมัติแล้ว โดย คุณลูกค้า เมื่อ"));
      const lockedC = await pub.handleClientComment(token, { body: "ช้าไป", authorName: "x", pageId: about.id });
      assert.ok("error" in lockedC);
    });

    await test("csp and headers", () => {
      const csp = pub.publicCsp();
      assert.ok(csp.includes("script-src 'none'"));
      assert.ok(csp.includes("form-action 'none'"));
      assert.ok(csp.includes("frame-ancestors 'none'"));
      const h = pub.publicHeaders("text/html");
      assert.equal(h["Cache-Control"], "private, no-store");
      assert.equal(h["X-Content-Type-Options"], "nosniff");
      assert.match(h["X-Robots-Tag"], /noimageindex/);
    });
  } finally {
    const where = { organizationId: orgA };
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
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
