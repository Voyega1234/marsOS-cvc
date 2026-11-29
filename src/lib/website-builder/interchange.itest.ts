/**
 * Website Builder hand-off (Figma / Stitch files) against the LOCAL database only.
 * Run: L='postgresql://postgres:localdev@127.0.0.1:15432/plans_seo_local?schema=plans_seo_pipeline' \
 *      DATABASE_URL="$L" DIRECT_URL="$L" npx tsx src/lib/website-builder/interchange.itest.ts
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { WbError } from "./util";
import type { FigmaEditNode, FigmaExchange, FigmaFrameNode, FigmaProps } from "./interop/figma/exchange-types";
import { propsHash } from "./interop/figma/hash";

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
  const ix = await import("./interchange-server");
  const { MAX_HTML_BYTES } = await import("./interop/stitch/import-html");
  const { EXAMPLE_TREE_INPUT } = await import("./tree/fixtures/example-tree");

  const stamp = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  const orgA = `itest-wbx-orgA-${stamp}`;
  const orgB = `itest-wbx-orgB-${stamp}`;
  const user = `itest-wbx-user-${stamp}`;
  const HERO = "a1c3e50";
  const HEADING = "2b7d4f1";
  const TEXT = "5e09a3c";
  const HTML = readFileSync(join(__dirname, "interop", "stitch", "fixtures", "stitch-landing.html"), "utf8");

  try {
    const cust = await customers.createCustomer(orgA, user, {
      name: "Interchange Co", industry: null, website: null, contactName: null, contactEmail: null, contactPhone: null, notes: null,
    });
    const proj = await projects.createProject(orgA, user, { customerId: cust.id, name: "Interchange project", language: "th", siteType: null, brief: null });
    const created = await pages.createPage(orgA, user, proj.id, { title: "Example", slug: "example", doc: { ...EXAMPLE_TREE_INPUT, pageId: "x" } });
    const pageId = created.id;
    const counts = async () => ({
      versions: await prisma.wbPageVersion.count({ where: { organizationId: orgA, pageId } }),
      rows: await prisma.wbInterchange.count({ where: { organizationId: orgA, pageId } }),
      revision: (await pages.getPage(orgA, pageId))!.page.revision,
    });

    let exportId = "";
    let editsFile: unknown;
    let originalText: FigmaEditNode | undefined;

    const flatten = (bp: "desktop" | "tablet" | "mobile", file: FigmaExchange) => {
      const out: Record<string, { node: FigmaFrameNode; parent: string | null; index: number }> = {};
      const walk = (n: FigmaFrameNode, parent: string | null, index: number) => {
        out[n.id] = { node: n, parent, index };
        n.children.forEach((c, i) => walk(c, n.id, i));
      };
      file.frames[bp].children.forEach((c, i) => walk(c, null, i));
      return out;
    };

    await test("figma export: file, fileName and a recorded row", async () => {
      const r = await ix.figmaExport(orgA, user, pageId);
      exportId = r.interchangeId;
      assert.equal(r.fileName, "example.marsos-figma.json");
      const file = r.file as FigmaExchange;
      assert.equal(file.format, "marsos.figma-exchange");
      assert.equal(file.exportId, exportId);
      assert.equal(file.docId, pageId);
      assert.equal(file.baseRevision, 0);
      const row = await prisma.wbInterchange.findFirstOrThrow({ where: { id: exportId, organizationId: orgA } });
      assert.equal(row.target, "figma");
      assert.equal(row.direction, "export");
      assert.equal(row.status, "DONE");
      assert.equal(row.baseRevision, 0);

      const flat = flatten("desktop", file);
      const edit = (id: string, changes: Partial<FigmaProps>, extra: Partial<FigmaEditNode> = {}): FigmaEditNode => {
        const f = flat[id];
        assert.ok(f, `node ${id} missing in the export`);
        const props = { ...f.node.props, ...changes } as FigmaProps;
        return {
          figmaId: `f:${id}`, marsosId: id, bp: "desktop", hashAtExport: propsHash(f.node.props), hashNow: propsHash(props),
          parentMarsosId: f.parent, index: f.index, type: f.node.type, props, rejects: [], ...extra,
        };
      };
      originalText = edit(TEXT, {});
      editsFile = {
        format: "marsos.figma-edits", version: 1, docId: pageId, exportId, added: [], removed: [],
        nodes: [
          edit(HEADING, { text: "ข้อความใหม่จาก Figma" }),
          edit(TEXT, { color: "#123456" }),
          edit(HERO, {}, { hashNow: "00000001", rejects: [{ code: "ROTATION", value: 12 }] }),
        ],
      };
    });

    await test("figma preview: accept, flag and reject are shown, nothing is written", async () => {
      const before = await counts();
      const p = await ix.figmaPreview(orgA, pageId, editsFile);
      assert.equal(p.exportId, exportId);
      assert.equal(p.revisionChanged, false);
      assert.equal(p.treeChanged, false);
      assert.equal(p.pageChanged, false);
      assert.equal(p.counts.accept, 1);
      assert.equal(p.counts.flag, 1);
      assert.ok(p.counts.reject >= 1);
      const headingGroup = p.nodes.find((n) => n.nodeId === HEADING);
      assert.ok(headingGroup);
      assert.ok(headingGroup.label.startsWith("heading"));
      assert.equal(headingGroup.changes[0]?.id, `${HEADING}|desktop|text`);
      assert.equal(headingGroup.changes[0]?.status, "accept");
      assert.equal(headingGroup.changes[0]?.after, "ข้อความใหม่จาก Figma");
      assert.equal(headingGroup.changes[0]?.flagged, false);
      const flag = p.nodes.find((n) => n.nodeId === TEXT)?.changes[0];
      assert.ok(flag);
      assert.equal(flag.status, "flag");
      assert.equal(flag.reason, "COLOR_NOT_TOKEN");
      assert.equal(flag.flagged, true);
      assert.equal(flag.selectable, true);
      assert.ok(flag.reasonText.length > 0 && flag.reasonText !== "COLOR_NOT_TOKEN");
      const rot = p.rejected.find((r) => r.prop === "ROTATION");
      assert.ok(rot);
      assert.equal(rot.nodeId, HERO);
      assert.equal(rot.value, 12);
      assert.deepEqual(await counts(), before);
      // a foreign or damaged file
      await rejectsWith(() => ix.figmaPreview(orgA, pageId, { nope: true }), 400);
      await rejectsWith(() => ix.figmaPreview(orgA, pageId, { ...(editsFile as object), exportId: "does-not-exist" }), 404);
    });

    await test("figma apply: stale revision is 409 and the page is unchanged", async () => {
      const before = await counts();
      const e = await rejectsWith(() => ix.figmaApply(orgA, user, pageId, { baseRevision: 7, editsFile, acceptFlagged: [] }), 409);
      assert.equal((e as unknown as { extra: { revision: number } }).extra.revision, 0);
      assert.deepEqual(await counts(), before);
    });

    await test("figma apply without accepting the flagged change changes only the text; a version is saved; history has two rows", async () => {
      const beforeDoc = (await pages.getPage(orgA, pageId))!.doc;
      const r = await ix.figmaApply(orgA, user, pageId, { baseRevision: 0, editsFile, acceptFlagged: [] });
      assert.equal(r.revision, 1);
      assert.deepEqual(r.applied, [`${HEADING}|desktop|text`]);
      assert.ok(r.skipped.some((s) => s.status === "flag"));
      assert.ok(r.skipped.some((s) => s.reason === "ROTATION"));
      const heading = r.doc.nodes[HEADING] as unknown as { content: { text: string } };
      assert.equal(heading.content.text, "ข้อความใหม่จาก Figma");
      // the flagged colour was not taken
      const strip = (n: unknown) => {
        const c = JSON.parse(JSON.stringify(n)) as Record<string, unknown>;
        delete c.h;
        delete c.validation;
        return c;
      };
      assert.deepEqual(strip(r.doc.nodes[TEXT]), strip(beforeDoc.nodes[TEXT]));
      assert.deepEqual(strip(r.doc.nodes[HERO]), strip(beforeDoc.nodes[HERO]));
      const versions = await pages.listVersions(orgA, pageId);
      assert.equal(versions.length, 1);
      assert.equal(versions[0]?.reason, "AUTO");
      assert.equal(versions[0]?.label, "ก่อนนำเข้าจาก Figma");
      const history = await ix.listInterchanges(orgA, pageId);
      assert.equal(history.length, 2);
      assert.equal(history[0]?.direction, "import");
      assert.equal(history[0]?.status, "DONE");
      assert.equal(history[0]?.diff && (history[0].diff as { opCount: number }).opCount, 1);
      assert.equal(history[1]?.direction, "export");
      assert.equal(history[1]?.diff, null);
      assert.equal(originalText?.marsosId, TEXT);
    });

    await test("figma apply: the preview is recomputed, a ticked flagged change is applied", async () => {
      const rev = (await counts()).revision;
      // the page moved on: the old export no longer matches the heading, but the colour edit is still computed on the server
      const exp2 = await ix.figmaExport(orgA, user, pageId);
      const file2 = exp2.file as FigmaExchange;
      const flat = flatten("desktop", file2);
      const f = flat[TEXT]!;
      const props = { ...f.node.props, color: "#123456" } as FigmaProps;
      const edits2 = {
        format: "marsos.figma-edits", version: 1, docId: pageId, exportId: exp2.interchangeId, added: [], removed: [],
        nodes: [{
          figmaId: "f:t", marsosId: TEXT, bp: "desktop", hashAtExport: propsHash(f.node.props), hashNow: propsHash(props),
          parentMarsosId: f.parent, index: f.index, type: f.node.type, props, rejects: [],
        }],
      };
      const prev = await ix.figmaPreview(orgA, pageId, edits2);
      const id = prev.nodes[0]?.changes[0]?.id as string;
      assert.equal(prev.nodes[0]?.changes[0]?.status, "flag");
      const r = await ix.figmaApply(orgA, user, pageId, { baseRevision: rev, editsFile: edits2, acceptFlagged: [id] });
      assert.deepEqual(r.applied, [id]);
      assert.equal(r.revision, rev + 1);
      const text = r.doc.nodes[TEXT] as unknown as { style: { color?: unknown } };
      assert.ok(JSON.stringify(text.style.color).toLowerCase().includes("123456"));
    });

    await test("stitch export: prompt and DESIGN.md", async () => {
      const r = await ix.stitchExport(orgA, user, pageId);
      assert.ok(r.prompt.length > 20);
      assert.ok(r.designMd.length > 20);
      assert.ok(r.outline.length > 0);
      const row = await prisma.wbInterchange.findFirstOrThrow({ where: { id: r.interchangeId, organizationId: orgA } });
      assert.equal(row.target, "stitch");
      assert.equal(row.direction, "export");
    });

    await test("stitch preview of the fixture: issues and pending images, nothing is written", async () => {
      const before = await counts();
      const p = await ix.stitchPreview(orgA, pageId, { html: HTML, designMd: "# nothing here\n" });
      assert.ok(p.issues.some((i) => i.code === "IMAGE_NEEDS_UPLOAD"));
      assert.equal(p.pendingImages.length, 1);
      assert.equal(p.pendingImages[0]?.url, "https://images.example.test/team.jpg");
      assert.ok(p.stats.nodesCreated > 3);
      assert.equal(p.newNodes.length, 1);
      assert.equal(p.newNodes[0]?.type, "container");
      assert.ok(p.newNodes[0]!.children.length > 0);
      assert.ok(p.designMdDiff);
      assert.deepEqual(await counts(), before);
      assert.equal((await ix.stitchPreview(orgA, pageId, { html: HTML })).designMdDiff, null);
    });

    await test("stitch apply: pending images are refused unless dropped; the section lands at the end, hostile content is absent", async () => {
      const cur = (await pages.getPage(orgA, pageId))!;
      const rev = cur.page.revision;
      const before = await counts();
      const position = { parentId: null, index: cur.doc.roots.length };
      const refused = await rejectsWith(() => ix.stitchApply(orgA, user, pageId, { baseRevision: rev, html: HTML, position }), 422);
      assert.equal((refused as unknown as { extra: { code: string } }).extra.code, "PENDING_IMAGES");
      assert.deepEqual(await counts(), before);
      await rejectsWith(() => ix.stitchApply(orgA, user, pageId, { baseRevision: rev - 1, html: HTML, position, dropPendingImages: true }), 409);
      await rejectsWith(() => ix.stitchApply(orgA, user, pageId, { baseRevision: rev, html: HTML, position: { parentId: "nope000", index: 0 }, dropPendingImages: true }), 400);
      await rejectsWith(() => ix.stitchApply(orgA, user, pageId, { baseRevision: rev, html: HTML, position: { parentId: null, index: 99 }, dropPendingImages: true }), 400);

      const r = await ix.stitchApply(orgA, user, pageId, { baseRevision: rev, html: HTML, position, dropPendingImages: true });
      assert.equal(r.revision, rev + 1);
      assert.equal(r.droppedImages.length, 1);
      assert.equal(r.doc.roots.length, cur.doc.roots.length + 1);
      assert.equal(r.doc.roots[r.doc.roots.length - 1], r.rootId);
      assert.deepEqual(r.doc.roots.slice(0, cur.doc.roots.length), cur.doc.roots);
      for (const id of Object.keys(cur.doc.nodes)) {
        assert.deepEqual(r.doc.nodes[id], cur.doc.nodes[id], `existing node ${id} changed`);
      }
      assert.ok(r.insertedIds.length > 3);
      assert.ok(r.insertedIds.every((id) => r.doc.nodes[id] !== undefined));
      const noPending = r.insertedIds.every((id) => JSON.stringify((r.doc.nodes[id] as unknown as { assets: unknown }).assets).indexOf("stitch-pending") < 0);
      assert.equal(noPending, true);
      const stored = JSON.stringify((await pages.getPage(orgA, pageId))!.doc);
      for (const bad of ["<script", "onclick", "javascript:", "evil.test"]) assert.ok(stored.toLowerCase().indexOf(bad) < 0, `found ${bad}`);
      assert.equal((await counts()).versions, before.versions + 1);
      const last = (await ix.listInterchanges(orgA, pageId))[0];
      assert.equal(last?.target, "stitch");
      assert.equal(last?.direction, "import");
      assert.equal(last?.status, "DONE");
    });

    await test("oversize input: HTML 413, designMd 413, edits file 413", async () => {
      await rejectsWith(() => ix.stitchPreview(orgA, pageId, { html: "x".repeat(MAX_HTML_BYTES + 1) }), 413);
      await rejectsWith(() => ix.stitchPreview(orgA, pageId, { html: HTML, designMd: "x".repeat(200001) }), 413);
      const rev = (await counts()).revision;
      await rejectsWith(() => ix.stitchApply(orgA, user, pageId, { baseRevision: rev, html: "x".repeat(MAX_HTML_BYTES + 1), position: { parentId: null, index: 0 } }), 413);
      await rejectsWith(() => ix.figmaPreview(orgA, pageId, { format: "marsos.figma-edits", version: 1, pad: "x".repeat(2 * 1024 * 1024 + 10) }), 413);
    });

    await test("organization isolation: another org sees nothing and cannot export or apply", async () => {
      const before = await counts();
      const rev = before.revision;
      await rejectsWith(() => ix.figmaExport(orgB, user, pageId), 404);
      await rejectsWith(() => ix.stitchExport(orgB, user, pageId), 404);
      await rejectsWith(() => ix.figmaPreview(orgB, pageId, editsFile), 404);
      await rejectsWith(() => ix.figmaApply(orgB, user, pageId, { baseRevision: rev, editsFile, acceptFlagged: [] }), 404);
      await rejectsWith(() => ix.stitchPreview(orgB, pageId, { html: HTML }), 404);
      await rejectsWith(() => ix.stitchApply(orgB, user, pageId, { baseRevision: rev, html: HTML, position: { parentId: null, index: 0 }, dropPendingImages: true }), 404);
      await rejectsWith(() => ix.listInterchanges(orgB, pageId), 404);
      assert.deepEqual(await counts(), before);
      assert.equal(await prisma.wbInterchange.count({ where: { organizationId: orgB } }), 0);
    });
  } finally {
    for (const org of [orgA, orgB]) {
      const where = { organizationId: org };
      await prisma.wbInterchange.deleteMany({ where });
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
