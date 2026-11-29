/**
 * Design Library against the LOCAL database only (random organization ids, cleaned up at the end).
 * Run: L='postgresql://postgres:localdev@127.0.0.1:15432/plans_seo_local?schema=plans_seo_pipeline' \
 *      DATABASE_URL="$L" DIRECT_URL="$L" npx tsx src/lib/website-builder/design-library.itest.ts
 *
 * Uses small hand-written documents only. The *-server files import nothing from @/lib/auth.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { WbError } from "./util";
import { DESIGN_IMPORT_LIMITS, type DesignImportItem } from "./design-library-types";

const sha = (s: string) => createHash("sha256").update(Buffer.from(s, "utf8")).digest("hex");

function doc(title: string, tagline: string, body = "", accent = "#d63e26"): string {
  return [
    `# ${title} — Style Reference`,
    `> ${tagline}`,
    "",
    "**Theme:** light",
    "",
    "Source measurements are normalized; roles and recommendations are interpreted.",
    "",
    `${title} overview paragraph. ${body}`,
    "",
    "## Tokens — Colors",
    "",
    "| Name | Value | Token | Role |",
    "|------|-------|-------|------|",
    "| Paper | `#ffffff` | `--color-paper` | Page background |",
    "| Ink | `#111111` | `--color-ink` | Primary text and headings |",
    `| Accent | \`${accent}\` | \`--color-accent\` | Button background |`,
    "",
    "## Tokens — Typography",
    "",
    "### Inter — Everything",
    "- **Substitute:** Inter",
    "- **Weights:** 400, 600",
    "- **Role:** Body and headings",
    "",
  ].join("\n");
}

function item(styleId: string, name: string, md: string, extra: Partial<DesignImportItem> = {}): DesignImportItem {
  return { name, styleId, websiteUrl: `https://${styleId.toLowerCase()}.example.com`, referoUrl: `https://styles.example.com/style/${styleId}`, sha256: sha(md), designMd: md, ...extra };
}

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
  const { prisma } = await import("@/lib/prisma");
  const lib = await import("./design-library-server");
  const sys = await import("./design-system-server");

  const stamp = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  const orgA = `itest-wb-dl-orgA-${stamp}`;
  const orgB = `itest-wb-dl-orgB-${stamp}`;
  const user = `itest-wb-dl-user-${stamp}`;

  try {
    await test("import: added, unchanged, updated; sha mismatch fails only that item; id/name matching", async () => {
      const mdA = doc("Alpha Studio", "Calm and bright");
      const mdB = doc("Bravo Bank", "Trustworthy fintech");
      const r1 = await lib.importDesigns(orgA, user, [item("alpha-1", "Alpha Studio", mdA), item("bravo-1", "Bravo Bank", mdB)]);
      assert.deepEqual([r1.added, r1.updated, r1.unchanged, r1.failed], [2, 0, 0, 0]);
      const rowsAfter = await prisma.wbDesignLibrary.findMany({ where: { organizationId: orgA, source: "refero" } });
      assert.equal(rowsAfter.length, 2);
      const alpha = rowsAfter.find((r) => r.externalId === "alpha-1")!;
      assert.equal(alpha.usageRights, "reference-only");
      assert.equal(alpha.usageNotes, lib.REFERO_USAGE_NOTES);
      assert.equal(alpha.category, "general");
      assert.equal(alpha.description, "Calm and bright");
      assert.equal(alpha.theme, "light");
      assert.equal(alpha.tokenStatus, "PARSED");
      assert.equal(alpha.contentSha256, sha(mdA));
      assert.equal(alpha.sourceUrl, "https://alpha-1.example.com");
      assert.equal(alpha.referenceUrl, "https://styles.example.com/style/alpha-1");
      assert.equal(alpha.designMd, mdA);
      assert.equal(JSON.parse(alpha.preview).accent, "#d63e26");

      const r2 = await lib.importDesigns(orgA, user, [item("alpha-1", "Alpha Studio", mdA)]);
      assert.deepEqual([r2.added, r2.updated, r2.unchanged, r2.failed], [0, 0, 1, 0]);
      const same = await prisma.wbDesignLibrary.findUnique({ where: { id: alpha.id } });
      assert.equal(same!.updatedAt.getTime(), alpha.updatedAt.getTime(), "unchanged must not write");

      // Counters, category and tags survive an update.
      await prisma.wbDesignLibrary.update({ where: { id: alpha.id }, data: { useCount: 5, viewCount: 7, category: "agency", tags: '["x"]' } });
      const mdA2 = doc("Alpha Studio", "Calm and bright v2", "changed", "#0055ff");
      const r3 = await lib.importDesigns(orgA, user, [item("alpha-1", "Alpha Studio", mdA2)]);
      assert.deepEqual([r3.added, r3.updated, r3.unchanged, r3.failed], [0, 1, 0, 0]);
      const upd = await prisma.wbDesignLibrary.findUnique({ where: { id: alpha.id } });
      assert.equal(upd!.designMd, mdA2);
      assert.equal(upd!.contentSha256, sha(mdA2));
      assert.equal(JSON.parse(upd!.preview).accent, "#0055ff");
      assert.deepEqual([upd!.useCount, upd!.viewCount, upd!.category, upd!.tags, upd!.id], [5, 7, "agency", '["x"]', alpha.id]);

      // Name or URL change alone is an update too.
      const r3b = await lib.importDesigns(orgA, user, [item("alpha-1", "Alpha Studio Renamed", mdA2)]);
      assert.equal(r3b.updated, 1);
      const r3c = await lib.importDesigns(orgA, user, [item("alpha-1", "Alpha Studio Renamed", mdA2, { websiteUrl: "https://other.example.com" })]);
      assert.equal(r3c.updated, 1);
      await lib.importDesigns(orgA, user, [item("alpha-1", "Alpha Studio", mdA2)]);

      // One bad item never fails the batch.
      const mdC = doc("Charlie", "Third");
      const bad = item("charlie-1", "Charlie", mdC, { sha256: sha("something else") });
      const r4 = await lib.importDesigns(orgA, user, [bad, item("delta-1", "Delta", doc("Delta", "d"))]);
      assert.deepEqual([r4.added, r4.failed], [1, 1]);
      assert.equal(r4.results[0].outcome, "failed");
      assert.equal(r4.results[0].error, "ไฟล์ไม่ตรงกับ manifest (SHA-256)");
      assert.equal(await prisma.wbDesignLibrary.count({ where: { organizationId: orgA, externalId: "charlie-1" } }), 0);
    });

    await test("import: validation failures are per item and never echo the document", async () => {
      const md = doc("Valid", "v");
      const big = "x".repeat(DESIGN_IMPORT_LIMITS.maxDocumentBytes + 1);
      const res = await lib.importDesigns(orgA, user, [
        item("bad id!", "Bad id", md),
        item("ok-name-empty", "", md),
        item("http-url", "Http", md, { websiteUrl: "http://example.com" }),
        item("junk-url", "Junk", md, { referoUrl: "not a url" }),
        item("js-url", "Js", md, { websiteUrl: "javascript:alert(1)" }),
        item("empty-doc", "Empty", ""),
        item("nul-doc", "Nul", "a\u0000b"),
        item("huge-doc", "Huge", big),
        item("fine-1", "Fine", md),
        null as unknown as DesignImportItem,
      ]);
      assert.deepEqual([res.added, res.failed], [1, 9]);
      for (const r of res.results) if (r.error) assert.ok(!r.error.includes("Valid"));
      await assert.rejects(() => lib.importDesigns(orgA, user, "no" as unknown as DesignImportItem[]), WbError);
    });

    await test("same name with two styleIds gives two rows; concurrent import of one new style gives one row", async () => {
      const r = await lib.importDesigns(orgA, user, [item("twin-1", "Twin Name", doc("Twin", "one")), item("twin-2", "Twin Name", doc("Twin", "two"))]);
      assert.equal(r.added, 2);
      assert.equal(await prisma.wbDesignLibrary.count({ where: { organizationId: orgA, name: "Twin Name" } }), 2);
      const md = doc("Race", "race");
      const [a, b] = await Promise.all([
        lib.importDesigns(orgA, user, [item("race-1", "Race", md)]),
        lib.importDesigns(orgA, user, [item("race-1", "Race", md)]),
      ]);
      assert.equal(a.failed + b.failed, 0, JSON.stringify([a.results, b.results]));
      assert.equal(a.added + b.added, 1);
      assert.equal(await prisma.wbDesignLibrary.count({ where: { organizationId: orgA, externalId: "race-1" } }), 1);
    });

    await test("cross-org isolation", async () => {
      const mdX = doc("Xray", "Only in B");
      const rb = await lib.importDesigns(orgB, user, [item("alpha-1", "Alpha In B", doc("Alpha In B", "b")), item("xray-1", "Xray", mdX)]);
      assert.equal(rb.added, 2, "the same styleId may exist in another organization");
      const listA = await lib.listDesigns(orgA, { q: "xray" });
      assert.equal(listA.total, 0);
      const listB = await lib.listDesigns(orgB, {});
      assert.equal(listB.total, 2);
      const idA = (await prisma.wbDesignLibrary.findFirst({ where: { organizationId: orgA, externalId: "alpha-1" } }))!.id;
      await rejectsWith(() => lib.getDesign(orgB, idA), 404);
      await rejectsWith(() => lib.recordDesignView(orgB, idA), 404);
      await rejectsWith(() => lib.updateDesign(orgB, idA, { name: "hijack" }), 404);
      assert.equal((await lib.getDesign(orgA, idA)).name, "Alpha Studio");
      const va = await lib.verifyDesigns(orgA, "refero");
      const vb = await lib.verifyDesigns(orgB, "refero");
      assert.ok(!vb.rows.some((r) => r.styleId === "charlie-1" || r.styleId === "twin-1"));
      assert.ok(va.rows.every((r) => r.styleId !== "xray-1"));
      assert.equal(vb.count, 2);
    });

    await test("list never returns designMd or tokens; search is AND over name/description/tags/category/designMd", async () => {
      const list = await lib.listDesigns(orgA, {});
      assert.ok(list.total >= 5);
      const json = JSON.stringify(list);
      assert.ok(!json.includes("designMd"));
      assert.ok(!json.includes("overview paragraph"));
      assert.ok(!("tokens" in list.items[0]));
      assert.equal(list.pageSize, DESIGN_IMPORT_LIMITS.pageSize);

      await lib.importDesigns(orgA, user, [
        item("s-1", "Searchable Mint", doc("Mint", "fresh tonic", "uses zebra stripes")),
        item("s-2", "Searchable Plum", doc("Plum", "dark berry", "uses zebra stripes and violet")),
        item("s-3", "Other Thing", doc("Other", "nothing")),
      ]);
      await prisma.wbDesignLibrary.updateMany({ where: { organizationId: orgA, externalId: "s-3" }, data: { tags: '["gallery","violet"]' } });
      const q = async (s: string) => (await lib.listDesigns(orgA, { q: s })).items.map((i) => i.name).sort();
      assert.deepEqual(await q("zebra"), ["Searchable Mint", "Searchable Plum"]);
      assert.deepEqual(await q("zebra violet"), ["Searchable Plum"]);
      assert.deepEqual(await q("ZEBRA   Violet"), ["Searchable Plum"]);
      assert.deepEqual(await q("violet"), ["Other Thing", "Searchable Plum"]);
      assert.deepEqual(await q("like the zebra style for violet"), ["Searchable Plum"], "stop words are dropped");
      assert.deepEqual(await q("mint tonic"), ["Searchable Mint"], "name and description");
      assert.deepEqual(await q("general searchable zebra"), ["Searchable Mint", "Searchable Plum"], "category counts");
      assert.deepEqual(await q("zebra nonexistentword"), []);
      assert.equal((await lib.listDesigns(orgA, { q: "the and &" })).total, (await lib.listDesigns(orgA, {})).total, "only stop words = no filter");
      assert.deepEqual(await q("zebra zebra zebra zebra zebra zebra violet"), ["Searchable Mint", "Searchable Plum"], "only the first 6 words count, so the 7th (violet) does not narrow the result");
      assert.deepEqual(await q("100%_"), []);
      // theme and category filters
      assert.equal((await lib.listDesigns(orgA, { theme: "dark" })).total, 0);
      assert.ok((await lib.listDesigns(orgA, { theme: "light" })).total >= 5);
      assert.equal((await lib.listDesigns(orgA, { category: "GENERAL", q: "zebra" })).total, 2);
    });

    await test("sort orders and paging", async () => {
      for (let i = 0; i < 3; i++) {
        await lib.importDesigns(orgB, user, [item(`sort-${i}`, `Sort ${String.fromCharCode(65 + i)}`, doc(`Sort ${i}`, `s${i}`))]);
        await new Promise((r) => setTimeout(r, 15));
      }
      const set = async (name: string, useCount: number, viewCount: number) =>
        prisma.wbDesignLibrary.updateMany({ where: { organizationId: orgB, name }, data: { useCount, viewCount } });
      await set("Sort A", 9, 1);
      await set("Sort B", 1, 9);
      await set("Sort C", 1, 9);
      const names = async (sort: "trending" | "popular" | "newest") => (await lib.listDesigns(orgB, { sort, q: "sort" })).items.map((i) => i.name);
      assert.deepEqual((await names("trending")).slice(0, 3), ["Sort B", "Sort C", "Sort A"]); // views desc, then uses desc, then name
      assert.deepEqual((await names("popular")).slice(0, 3), ["Sort A", "Sort B", "Sort C"]); // uses desc, views desc, name asc
      assert.deepEqual((await names("newest")).slice(0, 3), ["Sort C", "Sort B", "Sort A"]);
      assert.equal((await lib.listDesigns(orgB, {})).items.length, 5);

      // paging: 30 rows, page size 24
      const many = Array.from({ length: 30 }, (_, i) => item(`page-${i}`, `Zqpaging ${String(i).padStart(2, "0")}`, doc(`Zqpaging ${i}`, "p")));
      await lib.importDesigns(orgB, user, many);
      const p1 = await lib.listDesigns(orgB, { q: "zqpaging", sort: "newest" });
      const p2 = await lib.listDesigns(orgB, { q: "zqpaging", sort: "newest", page: 2 });
      assert.equal(p1.items.length, 24);
      assert.equal(p1.hasMore, true);
      assert.equal(p2.items.length, 6);
      assert.equal(p2.hasMore, false);
      assert.equal(p1.total, 30);
      assert.equal(new Set([...p1.items, ...p2.items].map((i) => i.id)).size, 30);
    });

    await test("view counter, detail, manual create, update and archive", async () => {
      const id = (await prisma.wbDesignLibrary.findFirst({ where: { organizationId: orgA, externalId: "s-1" } }))!.id;
      await lib.recordDesignView(orgA, id);
      await lib.recordDesignView(orgA, id);
      const d = await lib.getDesign(orgA, id);
      assert.equal(d.viewCount, 2);
      assert.equal(d.source, "refero");
      assert.equal(d.externalId, "s-1");
      assert.equal(d.tokenStatus, "PARSED");
      assert.equal(d.tokens.fonts[0].family, "Inter");
      assert.equal(d.contentSha256, sha(d.designMd));

      const md = doc("Manual One", "hand made");
      const m = await lib.createManualDesign(orgA, user, { name: "Manual One", category: "retail", usageRights: "own", designMd: md, sourceUrl: "https://manual.example.com" });
      assert.equal(m.source, "manual");
      assert.equal(m.externalId, null);
      assert.equal(m.designMd, md);
      assert.equal(m.description, "hand made");
      // Two manual rows with a null externalId never collide on the unique index.
      const m2 = await lib.createManualDesign(orgA, user, { name: "Manual Two", category: "retail", usageRights: "unknown", designMd: md });
      assert.notEqual(m2.id, m.id);
      await rejectsWith(() => lib.createManualDesign(orgA, user, { name: "", category: "x", usageRights: "own", designMd: md }), 400);
      await rejectsWith(() => lib.createManualDesign(orgA, user, { name: "n", category: "x", usageRights: "weird", designMd: md }), 400);
      await rejectsWith(() => lib.createManualDesign(orgA, user, { name: "n", category: "x", usageRights: "own", designMd: "  " }), 400);
      await rejectsWith(() => lib.createManualDesign(orgA, user, { name: "n", category: "x", usageRights: "own", designMd: "a\u0000", }), 400);
      await rejectsWith(() => lib.createManualDesign(orgA, user, { name: "n", category: "x", usageRights: "own", designMd: md, sourceUrl: "http://x.com" }), 400);

      const u = await lib.updateDesign(orgA, m.id, { name: "Manual 1", tags: ["a", "a", " b "], usageNotes: "note", status: "ARCHIVED" });
      assert.equal(u.name, "Manual 1");
      assert.deepEqual(u.tags, ["a", "b"]);
      assert.equal("status" in u, false, "status is not part of the returned item");
      assert.equal((await lib.listDesigns(orgA, { q: "manual" })).items.some((i) => i.id === m.id), false, "archived items leave the list");
      assert.equal((await lib.getDesign(orgA, m.id)).name, "Manual 1");
      await lib.updateDesign(orgA, m.id, { status: "ACTIVE" });
      assert.equal((await lib.listDesigns(orgA, { q: "manual" })).items.some((i) => i.id === m.id), true);
      await rejectsWith(() => lib.updateDesign(orgA, m.id, { status: "DELETED" as unknown as "ACTIVE" }), 400);
      await rejectsWith(() => lib.updateDesign(orgA, m.id, { name: "  " }), 400);
      // The document and its hash are never editable through updateDesign.
      assert.equal((await lib.getDesign(orgA, m.id)).designMd, md);
    });

    await test("verify: read-back equals the input bytes (table, code fence, Thai, emoji, trailing whitespace, CRLF, BOM)", async () => {
      const tricky =
        doc("Tricky", "ยินดีต้อนรับ 🎨") +
        "\n## Notes  \r\n\r\n| a | b |\n|---|---|\n| 1 \\| 2 | `x` |\n\n```css\n.a { color: red; }   \n## not a heading\n```\n\nสวัสดีครับ 👍🏽 ทดสอบ\t\n\n   \n\n\n";
      const withBom = "﻿" + tricky.replace(/\n/g, "\r\n");
      const r = await lib.importDesigns(orgA, user, [item("tricky-1", "Tricky", tricky), item("tricky-2", "Tricky BOM", withBom)]);
      assert.equal(r.added, 2);
      const v = await lib.verifyDesigns(orgA, "refero");
      for (const [id, md] of [["tricky-1", tricky], ["tricky-2", withBom]] as const) {
        const row = v.rows.find((x) => x.styleId === id)!;
        assert.equal(row.sha256, sha(md));
        assert.equal(row.bytes, Buffer.byteLength(md, "utf8"));
      }
      const stored = await prisma.wbDesignLibrary.findFirst({ where: { organizationId: orgA, externalId: "tricky-1" } });
      assert.equal(stored!.designMd, tricky);
      // The read-back is real: damaging the stored text changes what verify reports even though contentSha256 is unchanged.
      await prisma.wbDesignLibrary.updateMany({ where: { organizationId: orgA, externalId: "tricky-1" }, data: { designMd: tricky + " " } });
      const v2 = await lib.verifyDesigns(orgA, "refero");
      const damaged = v2.rows.find((x) => x.styleId === "tricky-1")!;
      assert.notEqual(damaged.sha256, sha(tricky));
      assert.equal(damaged.bytes, Buffer.byteLength(tricky, "utf8") + 1);
      // More than one page of 100 rows is covered by paging through all of them.
      const bulk = Array.from({ length: 105 }, (_, i) => item(`bulk-${i}`, `Bulk ${i}`, doc(`Bulk ${i}`, "b")));
      for (let i = 0; i < bulk.length; i += 40) await lib.importDesigns(orgB, user, bulk.slice(i, i + 40));
      const vb = await lib.verifyDesigns(orgB, "refero");
      assert.equal(vb.rows.filter((x) => x.styleId.startsWith("bulk-")).length, 105);
      assert.equal(vb.count, vb.rows.length);
    });

    await test("applyDesignToProject: overrides sanitised, useCount only when the style changes, lock and archive refused, org isolation", async () => {
      const customer = await prisma.wbCustomer.create({ data: { organizationId: orgA, name: "Cust", createdById: user } });
      const project = await prisma.wbProject.create({ data: { organizationId: orgA, customerId: customer.id, name: "Proj", createdById: user } });
      const alpha = (await prisma.wbDesignLibrary.findFirst({ where: { organizationId: orgA, externalId: "alpha-1" } }))!;
      const mint = (await prisma.wbDesignLibrary.findFirst({ where: { organizationId: orgA, externalId: "s-1" } }))!;

      const empty = await sys.getProjectDesignSystem(orgA, project.id);
      assert.equal(empty.libraryId, null);
      assert.equal(empty.revision, 0);

      const a1 = await sys.applyDesignToProject(orgA, user, project.id, {
        libraryId: alpha.id,
        overrides: {
          headingFont: "Playfair Display",
          bodyFont: "Evil;}body{x:y",
          colors: { accent: "#00ff00", background: "red", text: "#fff; background:url(x)", border: "rgb(1,2,3)" },
        },
      });
      assert.equal(a1.libraryId, alpha.id);
      assert.equal(a1.libraryName, "Alpha Studio");
      assert.equal(a1.designMd, alpha.designMd);
      assert.equal(a1.revision, 1);
      assert.deepEqual(a1.overrides, { headingFont: "Playfair Display", bodyFont: "Evilbodyxy", colors: { accent: "#00ff00", border: "rgb(1,2,3)" } });
      assert.equal(a1.preview.accent, "#00ff00");
      assert.equal(a1.preview.headingFont, "Playfair Display");
      assert.equal(a1.preview.background, "#ffffff");
      const stored = await prisma.wbDesignSystem.findUnique({ where: { projectId: project.id } });
      assert.ok(!stored!.overrides.includes("url("));
      assert.equal(stored!.designMd, alpha.designMd);
      assert.equal(stored!.tokens, alpha.tokens);
      let p = await prisma.wbProject.findUnique({ where: { id: project.id } });
      assert.equal(p!.designLibraryId, alpha.id);
      assert.equal(p!.revision, 1);
      const useAfter1 = (await prisma.wbDesignLibrary.findUnique({ where: { id: alpha.id } }))!.useCount;
      assert.equal(useAfter1, 5 + 1, "alpha had useCount 5 from the earlier test");

      // Same style again: revisions move, useCount does not.
      const a2 = await sys.applyDesignToProject(orgA, user, project.id, { libraryId: alpha.id, overrides: {} });
      assert.equal(a2.revision, 2);
      assert.deepEqual(a2.overrides, {});
      p = await prisma.wbProject.findUnique({ where: { id: project.id } });
      assert.equal(p!.revision, 2);
      assert.equal((await prisma.wbDesignLibrary.findUnique({ where: { id: alpha.id } }))!.useCount, useAfter1);

      // A different style counts for the new one only.
      const mintBefore = mint.useCount;
      const a3 = await sys.applyDesignToProject(orgA, user, project.id, { libraryId: mint.id, overrides: {} });
      assert.equal(a3.libraryName, "Searchable Mint");
      assert.equal((await prisma.wbDesignLibrary.findUnique({ where: { id: mint.id } }))!.useCount, mintBefore + 1);
      assert.equal((await prisma.wbDesignLibrary.findUnique({ where: { id: alpha.id } }))!.useCount, useAfter1);
      const got = await sys.getProjectDesignSystem(orgA, project.id);
      assert.equal(got.libraryId, mint.id);
      assert.equal(got.revision, 3);

      // Unknown library item, other organization's project and library item.
      await rejectsWith(() => sys.applyDesignToProject(orgA, user, project.id, { libraryId: "nope", overrides: {} }), 404);
      await rejectsWith(() => sys.applyDesignToProject(orgA, user, project.id, { libraryId: "", overrides: {} }), 400);
      await rejectsWith(() => sys.applyDesignToProject(orgB, user, project.id, { libraryId: alpha.id, overrides: {} }), 404);
      await rejectsWith(() => sys.getProjectDesignSystem(orgB, project.id), 404);
      const bItem = (await prisma.wbDesignLibrary.findFirst({ where: { organizationId: orgB } }))!;
      await rejectsWith(() => sys.applyDesignToProject(orgA, user, project.id, { libraryId: bItem.id, overrides: {} }), 404);

      // Locked and archived projects are refused and nothing changes.
      await prisma.wbProject.update({ where: { id: project.id }, data: { lockedAt: new Date() } });
      await rejectsWith(() => sys.applyDesignToProject(orgA, user, project.id, { libraryId: alpha.id, overrides: {} }), 409);
      await prisma.wbProject.update({ where: { id: project.id }, data: { lockedAt: null, status: "ARCHIVED" } });
      await rejectsWith(() => sys.applyDesignToProject(orgA, user, project.id, { libraryId: alpha.id, overrides: {} }), 409);
      assert.equal((await sys.getProjectDesignSystem(orgA, project.id)).libraryId, mint.id);
      assert.equal((await prisma.wbDesignLibrary.findUnique({ where: { id: alpha.id } }))!.useCount, useAfter1);
    });
  } finally {
    for (const org of [orgA, orgB]) {
      await prisma.wbDesignSystem.deleteMany({ where: { organizationId: org } });
      await prisma.wbProject.deleteMany({ where: { organizationId: org } });
      await prisma.wbCustomer.deleteMany({ where: { organizationId: org } });
      await prisma.wbDesignLibrary.deleteMany({ where: { organizationId: org } });
    }
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
