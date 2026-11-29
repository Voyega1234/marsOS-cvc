/**
 * Imports the Refero DESIGN.md ZIP into the Website Builder Design Library of the LOCAL database.
 *
 * Run (local database only):
 *   L='postgresql://postgres:localdev@127.0.0.1:15432/plans_seo_local?schema=plans_seo_pipeline'
 *   DATABASE_URL="$L" DIRECT_URL="$L" npx tsx scripts/wb-import-design-md.ts --zip <path> [--org <id>] [--user <id>]
 *
 * The ZIP is untrusted input: it is read in memory through src/lib/website-builder/zip-read.ts, never extracted to disk.
 * Nothing is written until every manifest row has its file with matching size and SHA-256.
 */
import { readFileSync } from "node:fs";
import { parseCsv, findManifestEntry, readZipEntries, readZipEntry, sha256Hex } from "../src/lib/website-builder/zip-read";
import { DESIGN_IMPORT_LIMITS, type DesignImportItem } from "../src/lib/website-builder/design-library-types";

const BATCH = 40;

function fail(msg: string): never {
  console.error(msg);
  process.exit(1);
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

interface ManifestRow {
  name: string;
  styleId: string;
  websiteUrl: string;
  referoUrl: string;
  file: string;
  bytes: number;
  sha256: string;
}

async function main() {
  if (!(process.env.DATABASE_URL || "").includes("127.0.0.1") || !(process.env.DIRECT_URL || "").includes("127.0.0.1")) {
    fail('REFUSED: DATABASE_URL and DIRECT_URL must both contain "127.0.0.1" (local database only). Nothing was read or written.');
  }
  const zipPath = arg("--zip");
  if (!zipPath) fail("Usage: npx tsx scripts/wb-import-design-md.ts --zip <path> [--org <id>] [--user <id>]");

  // 1. Read and check the whole ZIP before touching the database.
  const zip = new Uint8Array(readFileSync(zipPath));
  const entries = readZipEntries(zip);
  const manifestEntry = entries.find((e) => e.name === "manifest.csv");
  if (!manifestEntry) fail("manifest.csv not found in the ZIP");
  const strictUtf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  const manifestRaw = parseCsv(strictUtf8.decode(await readZipEntry(zip, manifestEntry, 8 * 1024 * 1024)));
  for (const col of ["name", "style_id", "website_url", "refero_url", "file", "bytes", "sha256"]) {
    if (manifestRaw.length === 0 || !(col in manifestRaw[0])) fail(`manifest.csv has no "${col}" column`);
  }
  const rows: ManifestRow[] = manifestRaw.map((r) => ({
    name: r.name, styleId: r.style_id, websiteUrl: r.website_url, referoUrl: r.refero_url, file: r.file, bytes: Number(r.bytes), sha256: r.sha256.toLowerCase(),
  }));

  const problems: string[] = [];
  const seen = new Set<string>();
  const docs = new Map<string, string>();
  for (const r of rows) {
    if (seen.has(r.styleId)) {
      problems.push(`duplicate style_id ${r.styleId}`);
      continue;
    }
    seen.add(r.styleId);
    const entry = findManifestEntry(entries, r.file, r.styleId);
    if (!entry) {
      problems.push(`no file for ${r.styleId}`);
      continue;
    }
    try {
      const bytes = await readZipEntry(zip, entry, DESIGN_IMPORT_LIMITS.maxDocumentBytes);
      if (bytes.length !== r.bytes) problems.push(`bytes differ for ${r.styleId}`);
      else if ((await sha256Hex(bytes)) !== r.sha256) problems.push(`sha256 differs for ${r.styleId}`);
      else docs.set(r.styleId, strictUtf8.decode(bytes));
    } catch (e) {
      problems.push(`cannot read ${r.styleId}: ${e instanceof Error ? e.message : "error"}`);
    }
  }
  if (problems.length > 0) {
    console.error(JSON.stringify({ stage: "zip-check", manifestRows: rows.length, problems: problems.slice(0, 50), problemCount: problems.length }, null, 2));
    fail("ZIP does not match its manifest. Nothing was written.");
  }

  // 2. Database.
  const { prisma } = await import("../src/lib/prisma");
  const { importDesigns, verifyDesigns } = await import("../src/lib/website-builder/design-library-server");
  try {
    let organizationId = arg("--org");
    if (!organizationId) {
      const orgs = await prisma.organization.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } });
      if (orgs.length === 0) fail("No Organization row in the local database.");
      if (orgs.length > 1) fail(`Several organizations; pass --org <id>:\n${orgs.map((o) => `  ${o.id}  ${o.name}`).join("\n")}`);
      organizationId = orgs[0].id;
    } else {
      const found = await prisma.organization.findUnique({ where: { id: organizationId }, select: { id: true } });
      if (!found) fail("--org does not match any Organization.");
    }
    let userId = arg("--user");
    if (!userId) {
      const admin = await prisma.user.findFirst({ where: { organizationId, role: "ADMIN" }, select: { id: true }, orderBy: { id: "asc" } });
      const any = admin ?? (await prisma.user.findFirst({ where: { organizationId }, select: { id: true }, orderBy: { id: "asc" } }));
      if (!any) fail("No user in that organization; pass --user <id>.");
      userId = any.id;
    }

    const items: DesignImportItem[] = rows.map((r) => ({
      name: r.name, styleId: r.styleId, websiteUrl: r.websiteUrl, referoUrl: r.referoUrl, sha256: r.sha256, designMd: docs.get(r.styleId)!,
    }));
    let added = 0, updated = 0, unchanged = 0, failed = 0;
    const failedStyleIds: string[] = [];
    for (let i = 0; i < items.length; i += BATCH) {
      const res = await importDesigns(organizationId, userId, items.slice(i, i + BATCH));
      added += res.added;
      updated += res.updated;
      unchanged += res.unchanged;
      failed += res.failed;
      for (const r of res.results) if (r.outcome === "failed") failedStyleIds.push(r.styleId);
    }

    // 3. Read back and compare every manifest row.
    const verified = await verifyDesigns(organizationId, "refero");
    const byId = new Map(verified.rows.map((r) => [r.styleId, r]));
    const missing: string[] = [];
    const contentMismatch: string[] = [];
    const fieldMismatch: string[] = [];
    let found = 0;
    for (const r of rows) {
      const v = byId.get(r.styleId);
      if (!v) {
        missing.push(r.styleId);
        continue;
      }
      found++;
      if (v.sha256 !== r.sha256 || v.bytes !== r.bytes) contentMismatch.push(r.styleId);
      if (v.name !== r.name || v.websiteUrl !== r.websiteUrl || v.referoUrl !== r.referoUrl) fieldMismatch.push(r.styleId);
    }
    const parseGroups = await prisma.wbDesignLibrary.groupBy({ by: ["tokenStatus"], where: { organizationId, source: "refero" }, _count: { _all: true } });
    const parse = { PARSED: 0, PARTIAL: 0, PENDING: 0 };
    for (const g of parseGroups) if (g.tokenStatus in parse) parse[g.tokenStatus as keyof typeof parse] = g._count._all;

    const complete = failed === 0 && missing.length === 0 && contentMismatch.length === 0 && fieldMismatch.length === 0 && found === rows.length;
    console.log(JSON.stringify({
      manifestRows: rows.length, added, updated, unchanged, failed, failedStyleIds,
      verify: { found, missing, contentMismatch, fieldMismatch },
      complete, parse, organizationId,
    }, null, 2));
    process.exitCode = complete ? 0 : 1;
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error("FAILED:", e instanceof Error ? e.message : "error");
  process.exit(1);
});
