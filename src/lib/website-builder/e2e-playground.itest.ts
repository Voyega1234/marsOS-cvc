/**
 * End-to-end check of push, QA and handover against the LOCAL database and LOCAL WordPress Playground sites
 * (127.0.0.1:9400 "source", 127.0.0.1:9402 "fresh"). Real deploy-server / deploy-build / bridge client / WordPress.
 * No fake bridge, no fake build, no AI call.
 *
 * Run from the project root:
 *   L='postgresql://postgres:localdev@127.0.0.1:15432/plans_seo_local?schema=plans_seo_pipeline' \
 *   DATABASE_URL="$L" DIRECT_URL="$L" WB_ALLOW_LOCAL_WP=1 WB_E2E_PLAYGROUND_ROOT=/path/to/folder \
 *     npx tsx src/lib/website-builder/e2e-playground.itest.ts [--keep]
 *
 * WB_E2E_PLAYGROUND_ROOT is the folder that contains wp-playground/source and wp-playground/fresh.
 * Before each run the "fresh" site needs the Bridge plugin folder present, the plugin active and a working
 * Application Password, because the handover step of the previous run removes the plugin and revokes the password.
 *
 * --keep leaves every row it created in the database and prints their ids. WordPress pages stay either way.
 */
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { deflateSync } from "node:zlib";
import { existsSync, readFileSync } from "node:fs";

const react = createRequire(`${process.cwd()}/`)("react") as { cache?: unknown };
if (typeof react.cache !== "function") react.cache = <T,>(fn: T): T => fn;

/* eslint-disable @typescript-eslint/no-explicit-any */
// Folder that holds wp-playground/source and wp-playground/fresh (each with a wp-content folder mounted into its
// Playground site). It differs per computer, so it comes from the environment.
const SCRATCH = (process.env.WB_E2E_PLAYGROUND_ROOT || "").replace(/\/+$/, "");
if (!SCRATCH) {
  console.error("Set WB_E2E_PLAYGROUND_ROOT to the folder that contains wp-playground/source and wp-playground/fresh.");
  process.exit(2);
}
const SITES = {
  source: { url: "http://127.0.0.1:9400", dir: `${SCRATCH}/wp-playground/source/wp-content` },
  fresh: { url: "http://127.0.0.1:9402", dir: `${SCRATCH}/wp-playground/fresh/wp-content` },
};

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const KEEP = process.argv.indexOf("--keep") !== -1;

/* ------------------------------------------------------------------ reporting */
const results: Array<{ step: string; ok: boolean }> = [];
let current = "";
function say(msg: string) {
  console.log(`    ${msg}`);
}
function verdict(step: string, ok: boolean, evidence: string) {
  results.push({ step, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${step}${evidence ? " - " + evidence : ""}`);
}
/** Runs a step; a thrown error is a FAIL with its message, and the script goes on. */
async function step(name: string, fn: () => Promise<{ ok: boolean; evidence: string }>): Promise<boolean> {
  current = name;
  console.log(`\n=== ${name}`);
  try {
    const r = await fn();
    verdict(name, r.ok, r.evidence);
    return r.ok;
  } catch (e) {
    const msg = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
    verdict(name, false, `threw ${msg.slice(0, 400)}`);
    if (e instanceof Error && e.stack) say(e.stack.split("\n").slice(1, 4).join(" | "));
    return false;
  }
}

/* ------------------------------------------------------------------ small PNG (no dependency) */
function crc32(buf: Uint8Array): number {
  let c: number;
  let crc = 0xffffffff;
  for (let n = 0; n < buf.length; n += 1) {
    c = (crc ^ buf[n]!) & 0xff;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function makePng(seed: number): Buffer {
  const w = 96, h = 64;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y += 1) {
    const row = y * (w * 3 + 1);
    raw[row] = 0;
    for (let x = 0; x < w; x += 1) {
      raw[row + 1 + x * 3] = (27 + x + seed) & 255;
      raw[row + 2 + x * 3] = (43 + y * 2) & 255;
      raw[row + 3 + x * 3] = (58 + seed * 7) & 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

/* ------------------------------------------------------------------ html helpers */
const decode = (t: string) => t.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&#8217;/g, "’").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
function head(html: string) {
  const pick = (re: RegExp) => {
    const m = re.exec(html);
    return m ? decode(m[1]) : null;
  };
  return {
    title: pick(/<title>([^<]*)<\/title>/i),
    description: pick(/<meta name="description" content="([^"]*)"/i),
    robots: pick(/<meta name=['"]robots['"] content=['"]([^'"]*)['"]/i),
  };
}
async function getHtml(url: string): Promise<{ status: number; html: string }> {
  const r = await fetch(url, { redirect: "follow" });
  return { status: r.status, html: await r.text() };
}

/* ------------------------------------------------------------------ main */
async function main(): Promise<number> {
  if (!(process.env.DATABASE_URL || "").includes("127.0.0.1") || !(process.env.DIRECT_URL || "").includes("127.0.0.1")) {
    console.error("Refused: DATABASE_URL and DIRECT_URL must both point at 127.0.0.1 (local database)");
    return 1;
  }
  if (process.env.WB_ALLOW_LOCAL_WP !== "1") {
    console.error("Refused: WB_ALLOW_LOCAL_WP=1 is required (local WordPress only)");
    return 1;
  }
  // The password cipher key is only needed to encrypt local throwaway Application Passwords in the local database.
  if (!process.env.WP_ENCRYPTION_KEY) process.env.WP_ENCRYPTION_KEY = "e2e-local-throwaway-key-not-a-secret";

  const { prisma } = await import("@/lib/prisma");
  const customers = await import("./customers-server");
  const projects = await import("./projects-server");
  const pages = await import("./pages-server");
  const assets = await import("./assets-server");
  const conns = await import("./connections-server");
  const D = await import("./deploy-server");
  const QA = await import("./qa-server");
  const HO = await import("./handover-server");
  const RV = await import("./reviews-server");
  const dsServer = await import("./design-system-server");
  const bridgeServer = await import("./bridge-server");
  const { EXAMPLE_TREE_INPUT } = await import("./tree/fixtures/example-tree");
  const { isDeployFinal } = await import("./deploy-types");

  const stamp = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  const MARK = `e2e-wb-${stamp}`;

  // ---- ids to print / clean
  const ids: Record<string, any> = { deployments: [] as string[] };
  let createdOrg = false;
  let createdUser = false;
  let ctx: any;
  let projectId = "";
  let customerId = "";
  const assetIds: string[] = [];

  try {
    /* ============================================================ 1 fixture */
    let homeId = "";
    let aboutId = "";
    let servicesId = "";
    const SEO: Record<string, { title: string; metadesc: string; focuskw: string }> = {
      home: { title: `E2E หน้าแรก | MarsOS ${stamp.slice(-6)}`, metadesc: `คำอธิบายหน้าแรกของการทดสอบ E2E ${stamp.slice(-6)} ต้องตรงทุกตัวอักษร`, focuskw: "ทดสอบเว็บไซต์" },
      about: { title: `E2E เกี่ยวกับเรา | MarsOS ${stamp.slice(-6)}`, metadesc: `คำอธิบายหน้าเกี่ยวกับเรา ${stamp.slice(-6)} สำหรับทดสอบ`, focuskw: "เกี่ยวกับเรา" },
      services: { title: `E2E บริการ | MarsOS ${stamp.slice(-6)}`, metadesc: `คำอธิบายหน้าบริการ ${stamp.slice(-6)} สำหรับทดสอบ`, focuskw: "บริการของเรา" },
    };
    const ABOUT_H1_OLD = "เกี่ยวกับเราเวอร์ชันแรก";
    const ABOUT_H1_NEW = "เกี่ยวกับเราเวอร์ชันแก้ไข";
    let imgAssetId = "";
    let imgSha = "";

    await step("1 fixture: org/user, customer, project, design, 3 pages, image asset, SEO", async () => {
      let org: { id: string } | null = null;
      let user: any = await prisma.user.findFirst({ where: { role: "ADMIN", organizationId: { not: null } }, orderBy: { id: "asc" } });
      if (user && user.organizationId) {
        org = { id: user.organizationId };
        say(`using existing organization and ADMIN user (ids printed with --keep)`);
      } else {
        const orgId = `${MARK}-org`;
        await prisma.organization.create({ data: { id: orgId, name: MARK, slug: MARK } });
        createdOrg = true;
        user = await prisma.user.create({ data: { id: `${MARK}-user`, email: `${MARK}@itest.local`, role: "ADMIN", organizationId: orgId } });
        createdUser = true;
        org = { id: orgId };
        say("no ADMIN in the local DB: created a throwaway organization and user");
      }
      ctx = { orgId: org.id, userId: user.id, role: "ADMIN", userName: user.name || "E2E", isAdmin: true };
      ids.organizationId = ctx.orgId;
      ids.userId = ctx.userId;

      const cust = await customers.createCustomer(ctx.orgId, ctx.userId, {
        name: `E2E Co ${stamp.slice(-6)}`, industry: null, website: null, contactName: null, contactEmail: null, contactPhone: null, notes: null,
      });
      customerId = cust.id;
      const proj = await projects.createProject(ctx.orgId, ctx.userId, { customerId, name: `E2E Project ${stamp.slice(-6)}`, language: "th", siteType: null, brief: null });
      projectId = proj.id;
      ids.customerId = customerId;
      ids.projectId = projectId;

      let design = "bare design system (project default)";
      const lib = await prisma.wbDesignLibrary.findFirst({ where: { organizationId: ctx.orgId }, orderBy: { createdAt: "asc" } });
      if (lib) {
        await dsServer.applyDesignToProject(ctx.orgId, ctx.userId, projectId, { libraryId: lib.id, overrides: {} } as any);
        design = `library design applied (${lib.id.slice(0, 8)})`;
      }

      const png = makePng(Number(stamp.slice(-3)) % 200);
      const a = await assets.createAsset(ctx.orgId, ctx.userId, { bytes: png, name: "e2e-hero.png", mimeType: "image/png", kind: "IMAGE", projectId });
      imgAssetId = a.id;
      assetIds.push(a.id);
      imgSha = createHash("sha256").update(png).digest("hex");
      await prisma.wbAsset.update({ where: { id: a.id }, data: { alt: "ภาพหลัก E2E" } });

      // The example hero page, with tokens a fresh project may not have mapped to ones it has.
      const TOKEN_MAP: Record<string, string> = { "type.lead": "type.body", "color.border": "color.muted", "color.accentText": "color.onPrimary" };
      const nodes: Record<string, any> = {};
      for (const nid of Object.keys(EXAMPLE_TREE_INPUT.nodes)) {
        const n = (EXAMPLE_TREE_INPUT.nodes as any)[nid];
        const tokens: Record<string, string> = {};
        for (const k of Object.keys(n.tokens || {})) tokens[k] = TOKEN_MAP[n.tokens[k]] || n.tokens[k];
        nodes[nid] = { ...n, tokens };
      }
      const pad = { top: 40, right: 24, bottom: 40, left: 24 };
      nodes["d1e2e01"] = {
        id: "d1e2e01", type: "container", parentId: null, children: ["d1e2e02"], content: { htmlTag: "section" },
        style: { contentWidth: "boxed", direction: "column", alignItems: "center", padding: pad }, advanced: {}, responsive: {}, tokens: {}, assets: {},
      };
      nodes["d1e2e02"] = {
        id: "d1e2e02", type: "image", parentId: "d1e2e01", children: [], content: { size: "large" }, style: { align: "center" },
        advanced: {}, responsive: {}, tokens: {}, assets: { "content.image": { assetId: imgAssetId, alt: "ภาพหลัก E2E" } },
      };
      const simpleDoc = (cid: string, hid: string, tid: string, h1: string, body: string, slug: string) => ({
        schemaVersion: 1, pageId: "x", kind: "page", revision: 0, roots: [cid],
        settings: { title: h1, slug, template: "elementor_header_footer", hideTitle: true },
        nodes: {
          [cid]: {
            id: cid, type: "container", parentId: null, children: [hid, tid], content: { htmlTag: "section" },
            style: { contentWidth: "boxed", direction: "column", alignItems: "center", padding: { top: 64, right: 24, bottom: 64, left: 24 } },
            advanced: {}, responsive: {}, tokens: { "style.background": "color.background" }, assets: {},
          },
          [hid]: {
            id: hid, type: "heading", parentId: cid, children: [], content: { text: h1, tag: "h1" }, style: { align: "center" },
            advanced: {}, responsive: {}, tokens: { "style.color": "color.primary", "style.typography": "type.h1" }, assets: {},
          },
          [tid]: {
            id: tid, type: "text", parentId: cid, children: [], content: { html: `<p>${body}</p>` }, style: { align: "center" },
            advanced: {}, responsive: {}, tokens: { "style.color": "color.text", "style.typography": "type.body" }, assets: {},
          },
        },
      });
      const about0 = await pages.createPage(ctx.orgId, ctx.userId, projectId, { title: "เกี่ยวกับเรา", slug: "about",
        doc: simpleDoc("a0b0c01", "a0b0c02", "a0b0c03", ABOUT_H1_OLD, "เราเป็นทีมที่สร้างเว็บไซต์บน Elementor ให้ลูกค้าแก้ไขเองได้", "about"), seo: SEO.about });
      aboutId = about0.id;
      nodes["9f2b6d8"] = { ...nodes["9f2b6d8"], content: { ...nodes["9f2b6d8"].content, link: { pageId: aboutId } } };
      const homeDoc = { ...EXAMPLE_TREE_INPUT, roots: [...EXAMPLE_TREE_INPUT.roots, "d1e2e01"], nodes };
      const home = await pages.createPage(ctx.orgId, ctx.userId, projectId, { title: "หน้าแรก", slug: "home", isHome: true, doc: homeDoc, seo: SEO.home });
      homeId = home.id;

      const services = await pages.createPage(ctx.orgId, ctx.userId, projectId, {
        title: "บริการ", slug: "services",
        doc: simpleDoc("b0c0d01", "b0c0d02", "b0c0d03", "บริการของเรา", "ออกแบบเว็บไซต์ สร้างเนื้อหา และส่งมอบให้ลูกค้าเป็นเจ้าของ", "services"),
        seo: SEO.services,
      });
      servicesId = services.id;

      const list = await pages.listPages(ctx.orgId, projectId);
      const seoOk = list.every((p: any) => p.seo && p.seo.title && p.seo.metadesc && p.seo.focuskw);
      return { ok: list.length === 3 && seoOk && !!imgAssetId, evidence: `pages=${list.length}, seo on every page=${seoOk}, asset=${imgAssetId}, ${design}` };
    });
    if (!projectId || !homeId) {
      console.log("\nFixture failed: nothing else can run.");
      return 1;
    }

    /* ---- driver for one push */
    const drive = async (id: string, label: string): Promise<any> => {
      let confirms = 0;
      let lastPhase = "";
      for (let i = 0; i < 600; i++) {
        const out = await D.advanceDeployment(ctx, id);
        const dep = out.deployment;
        const tag = `${dep.status}/${dep.phase ?? "-"}`;
        if (tag !== lastPhase) {
          say(`${label}: ${tag}${dep.progress ? ` ${dep.progress.done}/${dep.progress.total} ${dep.progress.unit}` : ""}`);
          lastPhase = tag;
        }
        if (isDeployFinal(dep.status)) return dep;
        if (out.next === "confirm" || dep.status === "NEEDS_CONFIRMATION") {
          if (dep.confirm && dep.confirm.kind === "force-drift" && confirms < 2) {
            say(`${label}: drift confirmation (${dep.confirm.pages.length} page(s), kit=${dep.confirm.kit}); sending FORCE`);
            await D.confirmDeployment(ctx, id, { action: "force-drift", confirm: "FORCE" });
            confirms += 1;
            continue;
          }
          return dep;
        }
        await sleep(Math.max(out.retryAfterMs || 0, 300));
      }
      throw new Error(`${label}: no final status after 600 advance calls`);
    };
    const printDeployment = (dep: any) => {
      say(`status=${dep.status} phase=${dep.phase} error=${dep.error ? dep.error.code + " " + dep.error.message : "none"}`);
      for (const l of dep.log) say(`log: ${l}`);
      if (dep.report) {
        for (const p of dep.report.pages) say(`page: ${p.slug} [${p.action}] wpId=${p.wpId} ${p.url}`);
        say(`kitChanged=${dep.report.kitChanged} seo=${JSON.stringify(dep.report.seo)} unpublished=${dep.report.unpublished} warnings=${JSON.stringify(dep.report.warnings)}`);
      }
    };
    const printQa = (qa: any) => {
      for (const p of qa.structural.pages) {
        say(`QA ${p.title} (HTTP ${p.httpStatus}) ok=${p.ok}`);
        for (const c of p.checks) if (!c.ok) say(`   FAILED ${c.key} "${c.label}" expected=[${c.expected}] actual=[${c.actual}]`);
      }
    };

    const readPassword = (site: "source" | "fresh") => readFileSync(`${SITES[site].dir}/marsos-app-password.txt`, "utf8").trim();
    const stripTags = (t: string) => decode(t.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim());
    const textOfHeading = async (url: string) => {
      const r = await getHtml(url);
      const h1s = Array.from(r.html.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/gi)).map((m) => stripTags(m[1]));
      const body = stripTags((/<body[\s\S]*<\/body>/i.exec(r.html)?.[0] ?? "").replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, " "));
      return { ...r, h1s, body };
    };
    // Test hygiene only: WordPress keeps pages after a run, and a leftover page owning a slug makes the Bridge store "home-2"
    // (E_VERIFY_FAILED, rolled back by the product). Remove leftovers with the throwaway admin before pushing.
    const purgeSlugs = async (site: "source" | "fresh") => {
      const auth = "Basic " + Buffer.from(`admin:${readPassword(site)}`).toString("base64");
      const r = await fetch(`${SITES[site].url}/wp-json/wp/v2/pages?status=any&per_page=100&slug=home,about,services,home-2,about-2,services-2&_fields=id,slug`, { headers: { Authorization: auth } });
      const list: any[] = r.ok ? await r.json() : [];
      for (const pg of list) await fetch(`${SITES[site].url}/wp-json/wp/v2/pages/${pg.id}?force=true`, { method: "DELETE", headers: { Authorization: auth } });
      say(`purged ${list.length} leftover page(s) on ${site}: ${list.map((x) => `${x.id}/${x.slug}`).join(", ") || "-"}`);
    };

    /* ============================================================ 2 connection A */
    let connA = "";
    await step("2 connection A (source 9400): createConnection + testConnection", async () => {
      const dto = await conns.createConnection(ctx.orgId, ctx.userId, {
        name: `${MARK}-A`, role: "PREVIEW", customerId, siteUrl: SITES.source.url, username: "admin", appPassword: readPassword("source"),
      } as any);
      connA = dto.id;
      ids.connectionA = connA;
      const t = await conns.testConnection(ctx.orgId, connA);
      const c: any = t.capabilities;
      say(`status=${t.status} lastError=${t.lastError}`);
      say(`caps: wpRest=${c?.wpRestOk} auth=${c?.authOk} admin=${c?.isAdmin} site="${c?.siteName}" elementor=${c?.elementor} pro=${c?.elementorPro} yoast=${c?.yoast} bridge=${c?.bridge}`);
      say(`bridgeStatus=${JSON.stringify(c?.bridgeStatus ?? null).slice(0, 300)}`);
      // blog_public through the Bridge capabilities (read only)
      let blogPublic: any = "unknown";
      try {
        blogPublic = await bridgeServer.withBridgeClient(ctx.orgId, connA, async (client: any) => (await client.capabilities()).wp.blogPublic);
      } catch (e) {
        blogPublic = `error ${(e as Error).message}`;
      }
      say(`Bridge capabilities wp.blogPublic on source = ${blogPublic} (false means "discourage search engines" is set)`);
      await prisma.wbProject.update({ where: { id: projectId }, data: { previewConnectionId: connA } });
      return { ok: t.status === "CONNECTED" && c?.bridge === true && c?.elementor === true && c?.yoast === true, evidence: `status=${t.status} bridge=${c?.bridge} elementor=${c?.elementor} yoast=${c?.yoast} blogPublic=${blogPublic}` };
    });

    /* ============================================================ 3 preview push */
    let dep1: any = null;
    await step("3 PREVIEW push to A: create + advance until final", async () => {
      await purgeSlugs("source");
      const d = await D.createDeployment(ctx, projectId, { kind: "PREVIEW", connectionId: connA });
      ids.deployments.push(d.id);
      dep1 = await drive(d.id, "preview#1");
      printDeployment(dep1);
      return { ok: dep1.status === "DONE" && dep1.report?.pages.length === 3, evidence: `status=${dep1.status}, pages=${dep1.report?.pages.length ?? 0}, actions=${(dep1.report?.pages || []).map((p: any) => p.action).join(",")}` };
    });

    /* ============================================================ 4 structural QA */
    await step("4 structural QA on the preview push (real fetch)", async () => {
      if (!dep1 || dep1.status !== "DONE") return { ok: false, evidence: "no DONE preview push" };
      const { qa } = await QA.runStructuralQa(ctx, dep1.id);
      printQa(qa);
      const s = qa.structural!;
      return { ok: s.ok, evidence: `report ok=${s.ok}; pages ok=${s.pages.filter((p: any) => p.ok).length}/${s.pages.length}; failing checks=${s.pages.reduce((n: number, p: any) => n + p.checks.filter((c: any) => !c.ok).length, 0)}` };
    });

    /* ============================================================ 5 public HTML */
    const { parse } = await import("node-html-parser");
    const checkPages = async (dep: any, opts: { noindex: boolean; label: string }) => {
      const fails: string[] = [];
      for (const rp of dep.report.pages) {
        const seo = SEO[rp.slug.replace(/-\d+$/, "")] ?? Object.values(SEO).find((_s, i) => ["home", "about", "services"][i] === rp.slug);
        const { status, html } = await getHtml(rp.url);
        const root = parse(html);
        const body = root.querySelector("body");
        const h1 = (body ? body.querySelectorAll("h1") : []).length;
        const h = head(html);
        const robots = h.robots || "";
        const widgets = (html.match(/data-widget_type="[^"]+"/g) || []).map((x) => x.slice(18, -1));
        const htmlWidgets = widgets.filter((w) => w.startsWith("html."));
        const pageFails: string[] = [];
        if (status !== 200) pageFails.push(`HTTP ${status}`);
        if (h1 !== 1) pageFails.push(`h1 count=${h1}`);
        if (seo) {
          if (h.title !== seo.title) pageFails.push(`title "${h.title}" != "${seo.title}"`);
          if (h.description !== seo.metadesc) pageFails.push(`description "${h.description}" != "${seo.metadesc}"`);
        } else pageFails.push(`no SEO fixture for slug ${rp.slug}`);
        if (opts.noindex && !/noindex/.test(robots)) pageFails.push(`expected noindex, robots="${robots}"`);
        if (!opts.noindex && /noindex/.test(robots)) pageFails.push(`expected indexable, robots="${robots}"`);
        if (widgets.length < 2) pageFails.push(`only ${widgets.length} elementor widgets`);
        if (htmlWidgets.length > 0) pageFails.push(`html widgets: ${htmlWidgets.length}`);
        if (/\[marsos/i.test(html)) pageFails.push("marsos shortcode present");
        const origin = new URL(rp.url).origin;
        const imgs = (body ? body.querySelectorAll("img") : []).map((i) => i.getAttribute("src") || "").filter((s) => /\/wp-content\/uploads\//.test(s) || /marsos|\/api\/website-builder/.test(s) || s.indexOf("http") === 0);
        const bad = imgs.filter((s) => /\/api\/website-builder|marsos\./i.test(s) || (/^https?:/.test(s) && s.indexOf(origin) !== 0 && !/gravatar|wp\.org|w\.org/.test(s)));
        if (bad.length) pageFails.push(`image served from outside WordPress: ${bad.join(",")}`);
        if (rp.slug === "home" || /^home/.test(rp.slug)) {
          const media = imgs.filter((s) => s.indexOf(origin + "/wp-content/uploads/") === 0);
          if (media.length < 1) pageFails.push("home page image is not a WordPress media-library URL");
          say(`${rp.slug}: images from media library=${media.length} (${media[0] ?? "-"})`);
        }
        say(`${rp.slug}: HTTP ${status}, h1=${h1}, widgets=${widgets.length} [${Array.from(new Set(widgets)).join(",")}], robots="${robots}", title="${h.title}"`);
        if (pageFails.length) fails.push(`${rp.slug}: ${pageFails.join("; ")}`);
      }
      for (const f of fails) say(`${opts.label} FAIL ${f}`);
      return fails;
    };
    await step("5 public HTML of preview pages: h1, Yoast title/description, noindex, media-library image, Elementor widgets", async () => {
      if (!dep1 || dep1.status !== "DONE") return { ok: false, evidence: "no DONE preview push" };
      const fails = await checkPages(dep1, { noindex: true, label: "preview" });
      return { ok: fails.length === 0, evidence: fails.length === 0 ? "all 3 pages pass" : fails.join(" || ").slice(0, 600) };
    });

    /* ============================================================ 6 second push + rollback */
    let dep2: any = null;
    let aboutUrl = "";
    await step("6a second PREVIEW push after one heading change: updated page differs, others unchanged", async () => {
      if (!dep1 || dep1.status !== "DONE") return { ok: false, evidence: "no DONE first push" };
      aboutUrl = dep1.report.pages.find((p: any) => p.pageId === aboutId)?.url ?? "";
      const beforeOthers: Record<string, string> = {};
      for (const pg of dep1.report.pages) if (pg.pageId !== aboutId) beforeOthers[pg.slug] = (await textOfHeading(pg.url)).body;
      const cur = await pages.getPage(ctx.orgId, aboutId);
      const doc: any = JSON.parse(JSON.stringify(cur!.doc));
      const hid = Object.keys(doc.nodes).find((k) => doc.nodes[k].type === "heading")!;
      doc.nodes[hid].content.text = ABOUT_H1_NEW;
      await pages.replacePageTree(ctx.orgId, ctx.userId, aboutId, { baseRevision: cur!.page.revision, doc } as any);
      const d = await D.createDeployment(ctx, projectId, { kind: "PREVIEW", connectionId: connA });
      ids.deployments.push(d.id);
      dep2 = await drive(d.id, "preview#2");
      printDeployment(dep2);
      const actions: Record<string, string> = {};
      for (const p of dep2.report?.pages || []) actions[p.slug] = p.action;
      const got = await textOfHeading(aboutUrl);
      const has = got.h1s.includes(ABOUT_H1_NEW) && !got.h1s.includes(ABOUT_H1_OLD);
      const sameOthers: string[] = [];
      for (const pg of dep2.report.pages) if (pg.pageId !== aboutId) sameOthers.push(`${pg.slug}=${(await textOfHeading(pg.url)).body === beforeOthers[pg.slug] ? "same" : "DIFFERENT"}`);
      const unchangedOthers = sameOthers.every((x) => x.endsWith("=same"));
      return {
        ok: dep2.status === "DONE" && actions.about === "updated" && has && unchangedOthers,
        evidence: `status=${dep2.status} bridgeActions=${JSON.stringify(actions)} h1 on about=${JSON.stringify(got.h1s)} newHeadingOnWordPress=${has} rendered text of other pages vs push#1: ${sameOthers.join(", ")}`,
      };
    });
    await step("6b rollbackDeployment of the second push: ROLLBACK row DONE, pushed row ROLLED_BACK, old heading back", async () => {
      if (!dep2 || dep2.status !== "DONE") return { ok: false, evidence: "no DONE second push" };
      const rb = await D.rollbackDeployment(ctx, dep2.id, { confirm: "ROLLBACK" });
      ids.deployments.push(rb.id);
      const fin = await drive(rb.id, "rollback");
      printDeployment(fin);
      const pushed = await D.getDeployment(ctx.orgId, dep2.id, true);
      const got = await textOfHeading(aboutUrl);
      const back = got.h1s.includes(ABOUT_H1_OLD) && !got.h1s.includes(ABOUT_H1_NEW);
      say(`pushed row now ${pushed?.status}, revertedById=${pushed?.revertedById === rb.id}`);
      return { ok: fin.status === "DONE" && fin.kind === "ROLLBACK" && pushed?.status === "ROLLED_BACK" && back, evidence: `rollback=${fin.status} pushed=${pushed?.status} oldHeadingBack=${back}` };
    });

    /* ============================================================ 7 approval */
    await step("7 preview link + client approval locks the project", async () => {
      const out = await RV.createPreview(ctx.orgId, ctx.userId, projectId, {});
      const resolved = await RV.resolvePreviewToken(out.token);
      if (!resolved) return { ok: false, evidence: "token did not resolve" };
      const r = await RV.submitApproval({ kind: "client", resolved }, { decision: "APPROVED", approverName: "ลูกค้า E2E", snapshotHash: resolved.snapshot.snapshotHash } as any);
      const p = await prisma.wbProject.findFirstOrThrow({ where: { id: projectId } });
      ids.approvalId = r.approval.id;
      return { ok: r.locked && !!p.lockedAt && p.status === "APPROVED" && p.approvedApprovalId === r.approval.id, evidence: `locked=${r.locked} lockedAt=${!!p.lockedAt} status=${p.status}` };
    });

    /* ============================================================ 8 final push to B */
    let connB = "";
    let depF: any = null;
    let qaFinalOk = false;
    let qaApproved = false;
    await step("8a connection B (fresh 9402, Bridge reinstalled to current version)", async () => {
      await purgeSlugs("fresh");
      const dir = `${SITES.fresh.dir}/plugins/marsos-website-bridge`;
      if (!existsSync(`${dir}/marsos-website-bridge.php`)) return { ok: false, evidence: "bridge plugin folder missing on fresh" };
      const ver = /Version:\s*([0-9.]+)/.exec(readFileSync(`${dir}/marsos-website-bridge.php`, "utf8"))?.[1];
      const dto = await conns.createConnection(ctx.orgId, ctx.userId, {
        name: `${MARK}-B`, role: "DESTINATION", customerId, siteUrl: SITES.fresh.url, username: "admin", appPassword: readPassword("fresh"),
      } as any);
      connB = dto.id;
      ids.connectionB = connB;
      const t = await conns.testConnection(ctx.orgId, connB);
      const c: any = t.capabilities;
      say(`status=${t.status} lastError=${t.lastError} bridge=${c?.bridge} bridgeStatus=${JSON.stringify(c?.bridgeStatus ?? null).slice(0, 200)}`);
      let blogPublic: any = "unknown";
      try {
        blogPublic = await bridgeServer.withBridgeClient(ctx.orgId, connB, async (client: any) => (await client.capabilities()).wp.blogPublic);
      } catch (e) {
        blogPublic = `error ${(e as Error).message}`;
      }
      say(`plugin file version ${ver}; wp.blogPublic on fresh = ${blogPublic}`);
      await prisma.wbProject.update({ where: { id: projectId }, data: { destinationConnectionId: connB } });
      return { ok: t.status === "CONNECTED" && c?.bridge === true, evidence: `status=${t.status} plugin=${ver} blogPublic=${blogPublic}` };
    });
    await step("8b FINAL push to B until DONE; project status DEPLOYED; pages not noindex", async () => {
      if (!connB) return { ok: false, evidence: "no connection B" };
      const d = await D.createDeployment(ctx, projectId, { kind: "FINAL", connectionId: connB });
      ids.deployments.push(d.id);
      depF = await drive(d.id, "final");
      printDeployment(depF);
      const proj = await prisma.wbProject.findFirstOrThrow({ where: { id: projectId } });
      say(`project status=${proj.status}`);
      let fails: string[] = ["no DONE final push"];
      if (depF.status === "DONE") fails = await checkPages(depF, { noindex: false, label: "final" });
      return { ok: depF.status === "DONE" && proj.status === "DEPLOYED" && fails.length === 0, evidence: `deployment=${depF.status} project=${proj.status} page checks=${fails.length === 0 ? "pass" : fails.join(" || ").slice(0, 500)}` };
    });
    await step("8c structural QA on the FINAL push, then approveQa", async () => {
      if (!depF || depF.status !== "DONE") return { ok: false, evidence: "no DONE final push" };
      const { qa } = await QA.runStructuralQa(ctx, depF.id);
      printQa(qa);
      qaFinalOk = !!qa.structural?.ok;
      if (!qaFinalOk) return { ok: false, evidence: `structural QA failed: ${qa.structural!.pages.reduce((n: number, p: any) => n + p.checks.filter((c: any) => !c.ok).length, 0)} failing check(s); approval NOT faked` };
      const ap = await QA.approveQa(ctx, depF.id, { confirm: "APPROVE", note: "e2e playground run" });
      qaApproved = !!ap.qa.approval;
      return { ok: qaApproved, evidence: `structural ok, approval recorded=${qaApproved}` };
    });

    /* ============================================================ 9 handover */
    let handoverId = "";
    await step("9 handover: create, advance with DISCONNECT/REVOKE, verify from outside", async () => {
      if (!depF || depF.status !== "DONE") return { ok: false, evidence: "no DONE final push" };
      const h0 = await HO.createHandover(ctx, projectId, { deploymentId: depF.id, notes: "e2e" });
      handoverId = h0.id;
      ids.handoverId = handoverId;
      let h: any = h0;
      let stuck = 0;
      let lastSig = "";
      for (let i = 0; i < 20 && h.status !== "DONE"; i++) {
        const body = h.needsConfirm ? { confirm: h.needsConfirm } : {};
        h = await HO.advanceHandover(ctx, handoverId, body as any);
        const sig = h.status + "|" + h.steps.map((s: any) => s.state).join(",");
        say(`handover: ${h.status} [${h.steps.map((s: any) => s.key + ":" + s.state).join(" ")}] needsConfirm=${h.needsConfirm}`);
        for (const s of h.steps) if ((s.state === "failed" || s.state === "skipped") && s.message) say(`   ${s.key} ${s.state}: ${s.message}`);
        stuck = sig === lastSig && !h.needsConfirm ? stuck + 1 : 0;
        lastSig = sig;
        if (stuck >= 2) break;
      }
      const proj = await prisma.wbProject.findFirstOrThrow({ where: { id: projectId } });

      // verify from outside
      const base = SITES.fresh.url;
      const routes: Array<[string, string]> = [
        ["GET", "/wp-json/marsos-bridge/v1/status"], ["GET", "/wp-json/marsos-bridge/v1/capabilities"], ["GET", "/wp-json/marsos-bridge/v1/drift"],
        ["POST", "/wp-json/marsos-bridge/v1/validate-package"], ["POST", "/wp-json/marsos-bridge/v1/import"], ["GET", "/wp-json/marsos-bridge/v1/import/job1"],
        ["POST", "/wp-json/marsos-bridge/v1/rollback"], ["POST", "/wp-json/marsos-bridge/v1/disconnect"], ["GET", "/wp-json/marsos-bridge/v1"],
      ];
      const codes: string[] = [];
      let all404 = true;
      for (const [m, p] of routes) {
        const r = await fetch(base + p, { method: m, headers: m === "POST" ? { "content-type": "application/json" } : {}, body: m === "POST" ? "{}" : undefined });
        codes.push(`${m} ${p.replace("/wp-json/marsos-bridge/v1", "")||"/"}=${r.status}`);
        if (r.status !== 404) all404 = false;
      }
      say(`bridge routes: ${codes.join(", ")}`);
      const folderGone = !existsSync(`${SITES.fresh.dir}/plugins/marsos-website-bridge`);
      const pw = readPassword("fresh");
      const me = await fetch(`${base}/wp-json/wp/v2/users/me`, { headers: { Authorization: "Basic " + Buffer.from(`admin:${pw}`).toString("base64") } });
      say(`old Application Password: GET users/me = ${me.status}; plugin folder gone=${folderGone}`);
      const pageChecks: string[] = [];
      let pagesOk = true;
      for (const rp of depF.report.pages) {
        const r = await getHtml(rp.url);
        const fixtureHeading = rp.slug.indexOf("about") === 0 ? ABOUT_H1_NEW : rp.slug.indexOf("services") === 0 ? "บริการของเรา" : "เว็บไซต์ที่ลูกค้าแก้เองได้";
        const ok = r.status === 200 && r.html.indexOf(fixtureHeading) !== -1;
        if (!ok) pagesOk = false;
        pageChecks.push(`${rp.slug}=${r.status}/${ok ? "content" : "NO CONTENT"}`);
      }
      say(`pages after handover: ${pageChecks.join(", ")}`);
      say(`project status=${proj.status}`);
      const ok = h.status === "DONE" && all404 && folderGone && me.status === 401 && pagesOk && proj.status === "HANDED_OVER";
      return { ok, evidence: `handover=${h.status} bridge404=${all404} folderGone=${folderGone} oldPassword=${me.status} pages=${pagesOk} project=${proj.status}` };
    });

    return 0;
  } finally {
    const failed = results.filter((r) => !r.ok);
    console.log(`\n=== SUMMARY: ${results.length - failed.length}/${results.length} steps PASS`);
    for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.step}`);

    if (KEEP) {
      console.log("\n--keep: rows left in the local database. Ids:");
      console.log(JSON.stringify({ ...ids, deploymentNote: "deployments in push order: preview#1, preview#2, rollback, final", usedExistingOrganization: !createdOrg }, null, 2));
    } else if (projectId || customerId) {
      try {
        const where = { organizationId: ctx.orgId, projectId };
        const depRows = await prisma.wbDeployment.findMany({ where, select: { id: true } });
        await prisma.wbHandover.deleteMany({ where });
        await prisma.wbDeployment.deleteMany({ where });
        await prisma.wbAssetBlob.deleteMany({ where: { id: { in: [...depRows.map((d: any) => `wbpkg_${d.id}`), ...assetIds] } } });
        await prisma.wbComment.deleteMany({ where });
        await prisma.wbProject.updateMany({ where: { id: projectId }, data: { approvedApprovalId: null } });
        await prisma.wbApproval.deleteMany({ where });
        await prisma.wbPreview.deleteMany({ where });
        await prisma.wbPageVersion.deleteMany({ where });
        await prisma.wbPage.deleteMany({ where });
        await prisma.wbAsset.deleteMany({ where: { id: { in: assetIds } } });
        await prisma.wbDesignSystem.deleteMany({ where });
        await prisma.wbProject.deleteMany({ where: { id: projectId } });
        await prisma.wbWpConnection.deleteMany({ where: { organizationId: ctx.orgId, name: { startsWith: MARK } } });
        if (customerId) {
          await prisma.wbCompanyProfile.deleteMany({ where: { organizationId: ctx.orgId, customerId } });
          await prisma.wbCustomer.deleteMany({ where: { id: customerId, organizationId: ctx.orgId } });
        }
        if (createdUser) await prisma.user.deleteMany({ where: { id: ctx.userId } });
        if (createdOrg) await prisma.organization.deleteMany({ where: { id: ctx.orgId } });
        console.log("cleanup: every database row created by this run was deleted (WordPress pages stay)");
      } catch (e) {
        console.error("cleanup failed:", e instanceof Error ? e.message : e);
      }
    }
    await prisma.$disconnect();
  }
}

main().then(
  (code) => {
    const failed = results.filter((r) => !r.ok).length;
    process.exit(code !== 0 ? code : failed > 0 ? 2 : 0);
  },
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
