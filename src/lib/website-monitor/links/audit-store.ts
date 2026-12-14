/**
 * Website Monitor site audit: every database step of the audit in one place (the page rows written during the crawl,
 * the "audit" phase, the cleanup, the Slack figures). Best effort by design: a missing wm_audit_* table or any audit
 * error must never fail or slow a link scan. The pure rules live in audit-rules.ts, the mapping in audit-map.ts.
 */
import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { isMissingStorage, sqlUtc } from "../util";
import { evaluateAudit } from "./audit-rules";
import { externalUrlInput, internalUrlInput, weekReportOf, type AuditPageRow, type LinkUrlRow, type PageRecord, type WeekGroupRow } from "./audit-map";
import { MAX_HEALTH_HISTORY, MAX_RULE_URLS, WEEK_ANCHOR_MS, type AuditMessageHealth, type AuditRefInput, type AuditUrlInput, type AuditWeekReport } from "./audit-model";
import { seoFiguresOf } from "./audit-report";
import { crawlHousekeeping, dropCrawlItemsOfMonitors } from "./crawler-store";
import { chunk } from "./store";
import { normalizeUrl, urlHash } from "./url";

const WRITE_CHUNK = 1000;
const READ_PAGE = 20_000;
const KEEP_RUNS = 60;
const RESOLVED_KEEP_MS = 90 * 86400_000;
const MAX_REDIRECT_FOLLOW = 5;

// ---------------------------------------------------------------------------
// Missing storage: remembered for 10 minutes so the crawl does not ask again for every URL
// ---------------------------------------------------------------------------

let missingUntil = 0;
let lastLoggedAt = 0;

export function auditStorageKnownMissing(): boolean {
  return Date.now() < missingUntil;
}

/** A missing table or column (Prisma P2021 / P2022, or the P2010 / 42P01 that a raw query throws). */
export function isAuditStorageMissing(e: unknown): boolean {
  if (isMissingStorage(e)) return true;
  const err = e as { code?: unknown; meta?: { code?: unknown; message?: unknown } } | null;
  const pg = err?.meta?.code;
  if (err?.code === "P2010" && (pg === "42P01" || pg === "42703")) return true;
  const msg = e instanceof Error ? e.message : "";
  return /wm_audit_[a-z]+".*does not exist|relation "[^"]*wm_audit_[a-z]+" does not exist/i.test(msg);
}

export function noteAuditMissing(e: unknown): boolean {
  if (!isAuditStorageMissing(e)) return false;
  missingUntil = Date.now() + 10 * 60_000;
  return true;
}

/** Log one line per minute at most, so a broken audit does not flood the log. */
function logOnce(message: string, e?: unknown): void {
  if (Date.now() - lastLoggedAt < 60_000) return;
  lastLoggedAt = Date.now();
  console.warn(`[website-monitor audit] ${message}${e === undefined ? "" : `: ${e instanceof Error ? e.message : String(e)}`}`);
}

/** Runs an audit step; returns its value, or null when the audit tables are missing or the step failed. Never throws. */
export async function auditBestEffort<T>(label: string, fn: () => Promise<T>): Promise<T | null> {
  if (auditStorageKnownMissing()) return null;
  try {
    return await fn();
  } catch (e) {
    if (noteAuditMissing(e)) {
      logOnce("the wm_audit_* tables are missing, the audit is skipped (run scripts/sql/add-website-monitor-links-channels-tables.sql)");
    } else {
      logOnce(`${label} failed`, e);
    }
    return null;
  }
}

const clean = (s: string | null): string | null => (s === null ? null : s.replace(/\u0000/g, ""));

// ---------------------------------------------------------------------------
// During the crawl: one row per internal URL
// ---------------------------------------------------------------------------

export async function upsertAuditPage(monitor: { monitorId: string; scanId: string }, rec: PageRecord): Promise<void> {
  const hash = urlHash(rec.url);
  const data = {
    monitorId: monitor.monitorId,
    url: rec.url,
    kind: rec.kind,
    httpStatus: rec.httpStatus,
    error: rec.error,
    redirectUrl: clean(rec.redirectUrl),
    contentType: rec.contentType,
    ttfbMs: rec.ttfbMs === null ? null : Math.max(0, Math.round(rec.ttfbMs)),
    title: clean(rec.title),
    description: clean(rec.description),
    h1: clean(rec.h1),
    h1Count: rec.h1Count,
    canonical: clean(rec.canonical),
    noindex: rec.noindex,
    nofollow: rec.nofollow,
    inSitemap: rec.inSitemap,
    facts: JSON.parse(JSON.stringify(rec.facts).replace(/\\u0000/g, "")) as Prisma.InputJsonValue,
  };
  await prisma.wmAuditPage.upsert({
    where: { scanId_urlHash: { scanId: monitor.scanId, urlHash: hash } },
    create: { scanId: monitor.scanId, urlHash: hash, ...data },
    update: data,
  });
}

// ---------------------------------------------------------------------------
// The audit phase
// ---------------------------------------------------------------------------

export interface AuditScanRef {
  id: string;
  monitorId: string;
  organizationId: string;
  startedAt: Date;
}

/** Follows a redirecting start page to the page that really is the start of the site. */
function resolveHome(home: string, pageByHash: Map<string, AuditPageRow>): string {
  let hash = urlHash(home);
  for (let i = 0; i < MAX_REDIRECT_FOLLOW; i++) {
    const p = pageByHash.get(hash);
    if (!p?.redirectUrl) break;
    const next = normalizeUrl(p.redirectUrl, p.redirectUrl);
    if (!next) break;
    const nextHash = urlHash(next);
    if (nextHash === hash || !pageByHash.has(nextHash)) break;
    hash = nextHash;
  }
  return hash;
}

/**
 * The URLs this scan actually fetched. A row that was never fetched has no status and no error, which the rules would
 * read as "did not answer" and report as broken on every page that links to it: it is left out instead.
 */
async function loadLinkUrls(scanId: string): Promise<(LinkUrlRow & { internal: boolean })[]> {
  const out: (LinkUrlRow & { internal: boolean })[] = [];
  let cursor: bigint | undefined;
  for (;;) {
    const rows = await prisma.wmLinkUrl.findMany({
      where: { scanId, state: "DONE" },
      orderBy: { id: "asc" },
      take: READ_PAGE,
      ...(cursor !== undefined ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: { id: true, urlHash: true, url: true, internal: true, kind: true, httpStatus: true, error: true, finalUrl: true, foundOn: true },
    });
    if (!rows.length) break;
    for (const r of rows) out.push({ urlHash: r.urlHash, url: r.url, internal: r.internal, kind: r.kind, httpStatus: r.httpStatus, error: r.error, finalUrl: r.finalUrl, foundOn: r.foundOn });
    cursor = rows[rows.length - 1].id;
    if (rows.length < READ_PAGE) break;
  }
  return out;
}

async function loadAuditPages(scanId: string): Promise<Map<string, AuditPageRow>> {
  const out = new Map<string, AuditPageRow>();
  let cursor: bigint | undefined;
  for (;;) {
    const rows = await prisma.wmAuditPage.findMany({
      where: { scanId },
      orderBy: { id: "asc" },
      take: READ_PAGE,
      ...(cursor !== undefined ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    if (!rows.length) break;
    for (const r of rows) out.set(r.urlHash, r);
    cursor = rows[rows.length - 1].id;
    if (rows.length < READ_PAGE) break;
  }
  return out;
}

async function loadRefs(scanId: string): Promise<AuditRefInput[]> {
  const out: AuditRefInput[] = [];
  let cursor: bigint | undefined;
  for (;;) {
    const rows = await prisma.wmLinkRef.findMany({
      where: { scanId },
      orderBy: { id: "asc" },
      take: READ_PAGE,
      ...(cursor !== undefined ? { cursor: { id: cursor }, skip: 1 } : {}),
      select: { id: true, sourceHash: true, targetHash: true, area: true },
    });
    if (!rows.length) break;
    for (const r of rows) out.push({ sourceHash: r.sourceHash, targetHash: r.targetHash, area: r.area });
    cursor = rows[rows.length - 1].id;
    if (rows.length < READ_PAGE) break;
  }
  return out;
}

/**
 * Evaluates the crawl and writes issues, page figures and the run row. Safe to run again for the same scan.
 * Returns true when the run row was written. Throws on a database error: call it through auditBestEffort.
 */
export async function runAuditPhase(scan: AuditScanRef, home: string, now: Date = new Date()): Promise<boolean> {
  const { monitorId } = scan;
  const scanRow = await prisma.wmLinkScan.findUnique({ where: { id: scan.id }, select: { truncated: true } });
  const [links, pageByHash, refs] = await Promise.all([loadLinkUrls(scan.id), loadAuditPages(scan.id), loadRefs(scan.id)]);

  const urls: AuditUrlInput[] = [];
  const internalHashes: string[] = [];
  for (const l of links) {
    if (l.internal) {
      urls.push(internalUrlInput(l, pageByHash.get(l.urlHash) ?? null));
      internalHashes.push(l.urlHash);
    } else {
      urls.push(externalUrlInput(l));
    }
  }

  const openRows = await prisma.wmAuditIssue.findMany({
    where: { monitorId, firstSeenAt: { lt: scan.startedAt }, OR: [{ resolvedAt: null }, { resolvedAt: { gte: scan.startedAt } }] },
    select: { rule: true, urlHash: true },
  });
  const previousRun = await prisma.wmAuditRun.findFirst({ where: { monitorId, scanId: { not: scan.id } }, orderBy: { finishedAt: "desc" }, select: { scanId: true } });
  const crawledHashes = new Set<string>();
  const crawledPageHashes = new Set<string>();
  if (previousRun) {
    const rows = await prisma.wmAuditPage.findMany({
      where: { monitorId, scanId: previousRun.scanId },
      select: { urlHash: true, kind: true, httpStatus: true, redirectUrl: true },
    });
    for (const r of rows) {
      crawledHashes.add(r.urlHash);
      // Live pages only (200, no redirect): the same test evaluateAudit applies to the pages of this crawl.
      if (r.kind === "page" && r.httpStatus === 200 && r.redirectUrl == null) crawledPageHashes.add(r.urlHash);
    }
  }

  const result = evaluateAudit({
    homeHash: resolveHome(home, pageByHash),
    urls,
    refs,
    truncated: scanRow?.truncated ?? false,
    previous: { hasPrevious: !!previousRun, openIssues: openRows, crawledHashes, crawledPageHashes: previousRun ? crawledPageHashes : null },
  });

  // Issues: new or reopened rows start now; a row that stays open keeps its first-seen date and newUrl.
  const nowSql = sqlUtc(now);
  const startedSql = sqlUtc(scan.startedAt);
  for (const part of chunk(result.issues, WRITE_CHUNK)) {
    await prisma.$executeRaw`
      INSERT INTO "plans_seo_pipeline"."wm_audit_issues"
        ("id", "monitorId", "organizationId", "scanId", "rule", "level", "url", "urlHash", "detail", "newUrl", "firstSeenAt", "lastSeenAt")
      SELECT t.id, ${monitorId}, ${scan.organizationId}, ${scan.id}, t.rule, t.level, t.url, t.h, t.detail, t.new_url,
             ${nowSql}::text::timestamp, ${nowSql}::text::timestamp
      FROM unnest(${part.map(() => randomUUID())}::text[], ${part.map((i) => i.rule)}::text[], ${part.map((i) => i.level)}::text[],
                  ${part.map((i) => i.url)}::text[], ${part.map((i) => i.urlHash)}::text[], ${part.map((i) => i.detail)}::text[],
                  ${part.map((i) => i.newUrl)}::boolean[]) AS t(id, rule, level, url, h, detail, new_url)
      ON CONFLICT ("monitorId", "rule", "urlHash") DO UPDATE SET
        "scanId" = EXCLUDED."scanId",
        "level" = EXCLUDED."level",
        "url" = EXCLUDED."url",
        "detail" = EXCLUDED."detail",
        "lastSeenAt" = EXCLUDED."lastSeenAt",
        "firstSeenAt" = CASE WHEN "wm_audit_issues"."resolvedAt" IS NOT NULL AND "wm_audit_issues"."resolvedAt" < ${startedSql}::text::timestamp
                             THEN EXCLUDED."firstSeenAt" ELSE "wm_audit_issues"."firstSeenAt" END,
        "newUrl" = CASE WHEN "wm_audit_issues"."resolvedAt" IS NOT NULL AND "wm_audit_issues"."resolvedAt" < ${startedSql}::text::timestamp
                        THEN EXCLUDED."newUrl" ELSE "wm_audit_issues"."newUrl" END,
        "resolvedAt" = NULL,
        "resolvedHow" = NULL`;
  }

  // Resolve what this scan did not find again.
  await prisma.$executeRaw`
    UPDATE "plans_seo_pipeline"."wm_audit_issues" SET
      "resolvedAt" = ${nowSql}::text::timestamp,
      "resolvedHow" = CASE WHEN "urlHash" = ANY(${internalHashes}::text[]) THEN 'fixed' ELSE 'missing' END
    WHERE "monitorId" = ${monitorId} AND "resolvedAt" IS NULL AND "scanId" <> ${scan.id}`;

  // Figures per page.
  for (const part of chunk(result.pages, WRITE_CHUNK)) {
    await prisma.$executeRaw`
      UPDATE "plans_seo_pipeline"."wm_audit_pages" p SET
        "depth" = t.depth, "inlinks" = t.inlinks, "errorCount" = t.e, "warningCount" = t.w, "noticeCount" = t.n
      FROM unnest(${part.map((p) => p.urlHash)}::text[], ${part.map((p) => p.depth)}::int[], ${part.map((p) => p.inlinks)}::int[],
                  ${part.map((p) => p.errorCount)}::int[], ${part.map((p) => p.warningCount)}::int[], ${part.map((p) => p.noticeCount)}::int[]) AS t(h, depth, inlinks, e, w, n)
      WHERE p."scanId" = ${scan.id} AND p."urlHash" = t.h`;
  }

  const runData = {
    monitorId,
    organizationId: scan.organizationId,
    finishedAt: now,
    healthScore: result.healthScore,
    internalUrls: result.internalUrls,
    urlsWithErrors: result.urlsWithErrors,
    errors: result.errors,
    warnings: result.warnings,
    notices: result.notices,
    newIssues: result.newIssues,
    fixedIssues: result.fixedIssues,
    summary: JSON.parse(JSON.stringify(result.summary)) as Prisma.InputJsonValue,
  };
  await prisma.wmAuditRun.upsert({ where: { scanId: scan.id }, create: { scanId: scan.id, ...runData }, update: runData });
  return true;
}

// ---------------------------------------------------------------------------
// Slack figures
// ---------------------------------------------------------------------------

export interface AuditSlackData {
  healthScore: number;
  previousHealthScore: number | null;
  errors: number;
  previousErrors: number | null;
  warnings: number;
  notices: number;
  internalUrls: number;
  week: AuditWeekReport;
  health: AuditMessageHealth;
}

/** No issue was first seen before this, and none was resolved after FAR_FUTURE: the bounds of a first audit. */
const FAR_PAST = new Date("1970-01-01T00:00:00.000Z");
const FAR_FUTURE = new Date("9999-01-01T00:00:00.000Z");

/**
 * Finish time of the audit the weekly report compares with: the newest audit of the site that finished
 * WEEK_ANCHOR_MS or more before this scan started, else the oldest earlier one. Null on the first audit.
 */
async function weekAnchor(scan: AuditScanRef): Promise<Date | null> {
  const earlier = { monitorId: scan.monitorId, scanId: { not: scan.id } };
  const weekAgo = await prisma.wmAuditRun.findFirst({
    where: { ...earlier, finishedAt: { lte: new Date(scan.startedAt.getTime() - WEEK_ANCHOR_MS) } },
    orderBy: { finishedAt: "desc" },
    select: { finishedAt: true },
  });
  if (weekAgo) return weekAgo.finishedAt;
  const oldest = await prisma.wmAuditRun.findFirst({
    where: { ...earlier, finishedAt: { lt: scan.startedAt } },
    orderBy: { finishedAt: "asc" },
    select: { finishedAt: true },
  });
  return oldest?.finishedAt ?? null;
}

/**
 * The issues of the site in the parts of the weekly report, grouped in the database: one row per rule, level and part
 * with its count and 3 URLs. An audit writes the same time into its run row and into the issues it opens or resolves,
 * so "after the audit of `since`" is an exact comparison.
 */
async function loadWeekReport(scan: AuditScanRef): Promise<AuditWeekReport> {
  const since = await weekAnchor(scan);
  const freshAfter = sqlUtc(since ?? FAR_PAST);
  const resolvedAfter = sqlUtc(since ?? FAR_FUTURE);
  const rows = await prisma.$queryRaw<WeekGroupRow[]>`
    SELECT t."rule", t."level", t.part, COUNT(*)::int AS n, (array_agg(t."url" ORDER BY t."url"))[1:${MAX_RULE_URLS}::int] AS urls
    FROM (
      SELECT "rule", "level", "url",
             CASE WHEN "resolvedAt" IS NULL AND "firstSeenAt" > ${freshAfter}::text::timestamp THEN 'fresh'
                  WHEN "resolvedAt" IS NULL THEN 'open'
                  WHEN "resolvedHow" = 'fixed' THEN 'fixed'
                  ELSE 'gone' END AS part
      FROM "plans_seo_pipeline"."wm_audit_issues"
      WHERE "monitorId" = ${scan.monitorId}
        AND ("resolvedAt" IS NULL OR "resolvedAt" > ${resolvedAfter}::text::timestamp)
    ) t
    GROUP BY t."rule", t."level", t.part`;
  return weekReportOf(rows, since);
}

/** The figures of the audit run of this scan, or null when it has none (tables missing, audit failed). Never throws. */
export async function loadAuditSlackData(scan: AuditScanRef): Promise<AuditSlackData | null> {
  return auditBestEffort("load the audit figures", async () => {
    const run = await prisma.wmAuditRun.findUnique({ where: { scanId: scan.id } });
    if (!run) return null;
    const previous = await prisma.wmAuditRun.findFirst({ where: { monitorId: scan.monitorId, scanId: { not: scan.id } }, orderBy: { finishedAt: "desc" } });
    // The Health score of the latest rounds up to this one, for the chart of the SEO Health card.
    const rounds = await prisma.wmAuditRun.findMany({
      where: { monitorId: scan.monitorId, finishedAt: { lte: run.finishedAt } },
      orderBy: { finishedAt: "desc" },
      take: MAX_HEALTH_HISTORY,
      select: { finishedAt: true, healthScore: true },
    });
    return {
      healthScore: run.healthScore,
      previousHealthScore: previous?.healthScore ?? null,
      errors: run.errors,
      previousErrors: previous?.errors ?? null,
      warnings: run.warnings,
      notices: run.notices,
      internalUrls: run.internalUrls,
      week: await loadWeekReport(scan),
      health: { ...seoFiguresOf(run.summary), history: rounds.reverse().map((r) => ({ at: r.finishedAt, score: r.healthScore })) },
    };
  });
}

// ---------------------------------------------------------------------------
// Cleanup
// ---------------------------------------------------------------------------

/** After a scan is DONE: the page rows of every older scan of the monitor go. */
export async function dropOlderAuditPages(monitorId: string, keepScanId: string): Promise<void> {
  await auditBestEffort("remove the previous audit pages", async () => {
    // Only when this scan has an audit run: otherwise the older pages are still what the next audit compares with.
    if (!(await prisma.wmAuditRun.findUnique({ where: { scanId: keepScanId }, select: { id: true } }))) return;
    await prisma.wmAuditPage.deleteMany({ where: { monitorId, scanId: { not: keepScanId } } });
  });
}

export async function dropAuditPagesOfScan(scanId: string): Promise<void> {
  await auditBestEffort("remove the audit pages of a failed scan", () => prisma.wmAuditPage.deleteMany({ where: { scanId } }));
}

/** Everything the audit keeps for these monitors (used when a monitor is deleted). Never throws. */
export async function dropAuditRowsOfMonitors(monitorIds: string[]): Promise<void> {
  if (!monitorIds.length) return;
  await auditBestEffort("remove the audit rows of deleted monitors", async () => {
    await prisma.wmAuditPage.deleteMany({ where: { monitorId: { in: monitorIds } } });
    await prisma.wmAuditIssue.deleteMany({ where: { monitorId: { in: monitorIds } } });
    await prisma.wmAuditRun.deleteMany({ where: { monitorId: { in: monitorIds } } });
  });
  // Its own guard: the Crawler table and the audit tables can be missing independently.
  await dropCrawlItemsOfMonitors(monitorIds);
}

/** Hourly: rows of deleted monitors, leftovers of failed scans, runs beyond the latest 60, issues resolved 90 days ago. */
export async function auditHousekeeping(now: Date): Promise<void> {
  await auditBestEffort("audit housekeeping", async () => {
    const cut = sqlUtc(new Date(now.getTime() - RESOLVED_KEEP_MS));
    await prisma.$executeRaw`DELETE FROM "plans_seo_pipeline"."wm_audit_pages" WHERE "monitorId" NOT IN (SELECT "id" FROM "plans_seo_pipeline"."wm_monitors")`;
    await prisma.$executeRaw`DELETE FROM "plans_seo_pipeline"."wm_audit_issues" WHERE "monitorId" NOT IN (SELECT "id" FROM "plans_seo_pipeline"."wm_monitors")`;
    await prisma.$executeRaw`DELETE FROM "plans_seo_pipeline"."wm_audit_runs" WHERE "monitorId" NOT IN (SELECT "id" FROM "plans_seo_pipeline"."wm_monitors")`;
    await prisma.$executeRaw`
      DELETE FROM "plans_seo_pipeline"."wm_audit_pages"
      WHERE "scanId" NOT IN (SELECT "id" FROM "plans_seo_pipeline"."wm_link_scans" WHERE "status" = 'RUNNING')
        AND "scanId" NOT IN (SELECT "scanId" FROM "plans_seo_pipeline"."wm_audit_runs")`;
    await prisma.$executeRaw`
      DELETE FROM "plans_seo_pipeline"."wm_audit_runs" WHERE "id" IN (
        SELECT "id" FROM (
          SELECT "id", ROW_NUMBER() OVER (PARTITION BY "monitorId" ORDER BY "finishedAt" DESC) AS rn
          FROM "plans_seo_pipeline"."wm_audit_runs"
        ) s WHERE s.rn > ${KEEP_RUNS})`;
    await prisma.$executeRaw`DELETE FROM "plans_seo_pipeline"."wm_audit_issues" WHERE "resolvedAt" IS NOT NULL AND "resolvedAt" < ${cut}::text::timestamp`;
  });
  await crawlHousekeeping();
}
