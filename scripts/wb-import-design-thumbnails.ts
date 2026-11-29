/**
 * Attaches thumbnails and sets the order (source date, Trending / Popular ranks) of the Design Library of the LOCAL
 * database from a ZIP without manifest.csv: `thumbnails/<style_id>.webp` and/or a root `order.csv`.
 * order.csv is imported first, then the thumbnails.
 *
 * Run (local database only):
 *   L='postgresql://postgres:localdev@127.0.0.1:15432/plans_seo_local?schema=plans_seo_pipeline'
 *   DATABASE_URL="$L" DIRECT_URL="$L" npx tsx scripts/wb-import-design-thumbnails.ts --zip <path> [--org <id>] [--user <id>]
 *
 * The ZIP is untrusted input: it is read in memory through src/lib/website-builder/zip-read.ts, never extracted to disk.
 * Exit code 0 only when no thumbnail failed.
 */
import { readFileSync } from "node:fs";
import { readZipEntries, readZipEntry } from "../src/lib/website-builder/zip-read";
import {
  DESIGN_ORDER_LIMITS,
  DESIGN_THUMBNAIL_LIMITS,
  type DesignOrderItem,
  type DesignThumbnailItem,
} from "../src/lib/website-builder/design-library-types";
import { parseOrderCsv } from "../src/components/website-builder/design-library/import-plan";

const MAX_ORDER_CSV_BYTES = 2_000_000;

const BATCH = DESIGN_THUMBNAIL_LIMITS.maxItemsPerBatch;
const ENTRY_RE = /^thumbnails\/([0-9a-f-]{36})\.(webp|png|jpe?g)$/;

function fail(msg: string): never {
  console.error(msg);
  process.exit(1);
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main() {
  if (!(process.env.DATABASE_URL || "").includes("127.0.0.1") || !(process.env.DIRECT_URL || "").includes("127.0.0.1")) {
    fail('REFUSED: DATABASE_URL and DIRECT_URL must both contain "127.0.0.1" (local database only). Nothing was read or written.');
  }
  const zipPath = arg("--zip");
  if (!zipPath) fail("Usage: npx tsx scripts/wb-import-design-thumbnails.ts --zip <path> [--org <id>] [--user <id>]");

  // 1. Read the whole ZIP before touching the database.
  const zip = new Uint8Array(readFileSync(zipPath));
  const entries = readZipEntries(zip);
  const problems: { styleId: string; reason: string }[] = [];
  const items: DesignThumbnailItem[] = [];
  const seen = new Set<string>();
  const orderEntry = entries.find((e) => e.name === "order.csv");
  let orderItems: DesignOrderItem[] = [];
  const orderProblems: { styleId: string; reason: string }[] = [];
  if (orderEntry) {
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(await readZipEntry(zip, orderEntry, MAX_ORDER_CSV_BYTES));
      const parsed = parseOrderCsv(text);
      orderItems = parsed.items;
      orderProblems.push(...parsed.problems);
    } catch (err) {
      orderProblems.push({ styleId: "order.csv", reason: err instanceof Error ? err.message : "cannot read" });
    }
  }
  for (const e of entries) {
    const m = ENTRY_RE.exec(e.name);
    if (!m) continue;
    const styleId = m[1];
    if (seen.has(styleId)) {
      problems.push({ styleId, reason: "duplicate style_id in the ZIP" });
      continue;
    }
    seen.add(styleId);
    try {
      const bytes = await readZipEntry(zip, e, DESIGN_THUMBNAIL_LIMITS.maxImageBytes);
      items.push({ styleId, dataBase64: Buffer.from(bytes).toString("base64") });
    } catch (err) {
      problems.push({ styleId, reason: err instanceof Error ? err.message : "cannot read" });
    }
  }
  if (items.length + problems.length + orderItems.length + orderProblems.length === 0 && !orderEntry) {
    fail("The ZIP has no order.csv and no thumbnails/<style_id>.webp entries.");
  }

  // 2. Database.
  const { prisma } = await import("../src/lib/prisma");
  const { importDesignOrder } = await import("../src/lib/website-builder/design-order-server");
  const { importDesignThumbnails } = await import("../src/lib/website-builder/design-thumbnails-server");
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

    // order.csv first
    let orderSet = 0, orderUnchanged = 0, orderFailed = orderProblems.length;
    const orderFailures: { styleId: string; reason: string }[] = [...orderProblems];
    for (let i = 0; i < orderItems.length; i += DESIGN_ORDER_LIMITS.maxItemsPerBatch) {
      const res = await importDesignOrder(organizationId, orderItems.slice(i, i + DESIGN_ORDER_LIMITS.maxItemsPerBatch));
      orderSet += res.set;
      orderUnchanged += res.unchanged;
      orderFailed += res.failed;
      for (const r of res.results) if (r.outcome === "failed") orderFailures.push({ styleId: r.styleId, reason: r.reason ?? "" });
    }

    let set = 0, unchanged = 0, failed = problems.length;
    const failures: { styleId: string; reason: string }[] = [...problems];
    for (let i = 0; i < items.length; i += BATCH) {
      const res = await importDesignThumbnails(organizationId, userId, items.slice(i, i + BATCH));
      set += res.set;
      unchanged += res.unchanged;
      failed += res.failed;
      for (const r of res.results) if (r.outcome === "failed") failures.push({ styleId: r.styleId, reason: r.reason ?? "" });
    }
    const withThumbnail = await prisma.wbDesignLibrary.count({ where: { organizationId, thumbnailAssetId: { not: null } } });
    console.log(JSON.stringify({
      order: orderEntry
        ? { rows: orderItems.length + orderProblems.length, set: orderSet, unchanged: orderUnchanged, failed: orderFailed, failures: orderFailures.slice(0, 50) }
        : null,
      zipEntries: items.length + problems.length, set, unchanged, failed, failures: failures.slice(0, 50),
      rowsWithThumbnail: withThumbnail, organizationId,
    }, null, 2));
    process.exitCode = failed === 0 && orderFailed === 0 ? 0 : 1;
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e) => {
  console.error("FAILED:", e instanceof Error ? e.message : "error");
  process.exit(1);
});
