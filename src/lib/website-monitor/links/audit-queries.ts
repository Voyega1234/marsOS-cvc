/** Website Monitor site audit: reads behind the audit API routes. Every function is scoped by organizationId. */
import type { WmAuditRun } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { WmError, isMissingStorage } from "../util";
import { ISSUES_CSV_HEADER, issueCsvRow, toCsv, type CsvValue } from "./audit-csv";
import { parseStoredFacts } from "./audit-map";
import {
  AUDIT_EXPORT_TYPES,
  AUDIT_RULE_BY_ID,
  type AuditExportType,
  type AuditIssueListResponse,
  type AuditOverviewFields,
  type AuditReportResponse,
  type AuditRunDto,
  type AuditSummary,
} from "./audit-types";
import type { IssueOnly } from "./issue-tabs";
import { brokenStatusText } from "./labels";
import { openAtWhere, pickRound, type RoundPick } from "./report-history";

export const AUDIT_PAGE_SIZE = 50;
export const MAX_EXPORT_ROWS = 20_000;
const HISTORY_POINTS = 12;
/** Rounds offered in the round picker. The audit keeps the latest 60 runs of a site. */
export const MAX_ROUNDS = 60;

export const EMPTY_AUDIT_OVERVIEW: AuditOverviewFields = {
  healthScore: null, previousHealthScore: null, internalUrls: null, urlsWithErrors: null, errors: null, warnings: null, notices: null, newIssues: null, auditFinishedAt: null,
};

async function requireOrgMonitor(orgId: string, monitorId: string) {
  const m = await prisma.wmMonitor.findFirst({ where: { id: monitorId, organizationId: orgId }, select: { id: true, name: true, url: true } });
  if (!m) throw new WmError("ไม่พบเว็บนี้", 404);
  return m;
}

/** A run without its summary: what the round list and the round picker need. */
const RUN_LIGHT = {
  scanId: true, finishedAt: true, healthScore: true, internalUrls: true, urlsWithErrors: true,
  errors: true, warnings: true, notices: true, newIssues: true, fixedIssues: true,
} as const;
type LightRun = Pick<WmAuditRun, keyof typeof RUN_LIGHT>;

interface Round {
  /** Every kept round, newest first. */
  runs: LightRun[];
  pick: RoundPick<LightRun>;
  /** Start of the picked round: when its crawl started, or the end of the round before it. Null when neither is known. */
  from: Date | null;
  /** End of the picked round. Null when the site has no round yet. */
  to: Date | null;
}

/** The round a request asks for. No id, an unknown id or the newest id all answer the newest round (isLatest). */
async function loadRound(orgId: string, monitorId: string, scanId: string | null | undefined): Promise<Round> {
  const runs = await prisma.wmAuditRun.findMany({ where: { monitorId, organizationId: orgId }, orderBy: { finishedAt: "desc" }, take: MAX_ROUNDS, select: RUN_LIGHT });
  const pick = pickRound(runs, scanId);
  if (!pick.run) return { runs, pick, from: null, to: null };
  const scan = await prisma.wmLinkScan.findUnique({ where: { id: pick.run.scanId }, select: { startedAt: true } });
  return { runs, pick, from: scan?.startedAt ?? pick.previous?.finishedAt ?? null, to: pick.run.finishedAt };
}

export function runDto(r: LightRun): AuditRunDto {
  return {
    scanId: r.scanId,
    finishedAt: r.finishedAt.toISOString(),
    healthScore: r.healthScore,
    internalUrls: r.internalUrls,
    urlsWithErrors: r.urlsWithErrors,
    errors: r.errors,
    warnings: r.warnings,
    notices: r.notices,
    newIssues: r.newIssues,
    fixedIssues: r.fixedIssues,
  };
}

/**
 * GET .../audit: never throws for a missing table, it answers storageReady:false.
 * `scanId` picks an earlier round; without it (or with an unknown id) the newest round is answered.
 */
export async function getAuditReport(orgId: string, monitorId: string, scanId?: string | null): Promise<AuditReportResponse> {
  await requireOrgMonitor(orgId, monitorId);
  try {
    const { runs, pick } = await loadRound(orgId, monitorId, scanId);
    const shown = pick.run;
    const full = shown
      ? await prisma.wmAuditRun.findFirst({ where: { monitorId, organizationId: orgId, scanId: shown.scanId }, select: { summary: true } })
      : null;
    return {
      storageReady: true,
      run: shown ? runDto(shown) : null,
      previous: pick.previous ? runDto(pick.previous) : null,
      // The chart ends at the round that is shown.
      history: shown
        ? runs.slice(pick.index, pick.index + HISTORY_POINTS).reverse().map((r) => ({ finishedAt: r.finishedAt.toISOString(), healthScore: r.healthScore }))
        : [],
      summary: full ? (full.summary as unknown as AuditSummary) : null,
      runs: runs.map(runDto),
      isLatest: pick.isLatest,
    };
  } catch (e) {
    if (isMissingStorage(e)) return { storageReady: false, run: null, previous: null, history: [], summary: null, runs: [], isLatest: true };
    throw e;
  }
}

/**
 * GET .../audit/issues. An unknown rule is a 400.
 * With the `scanId` of an earlier round the list is rebuilt as it was at the end of that round (see report-history.ts).
 *
 * `only` (optional) answers the URL list of one tab of the Issues card, so the list matches the count of the tab.
 * It decides the state itself, `state` is not read then:
 *   "new"       open, first found by the viewed round (the count "added + fresh")
 *   "existing"  open, found before the viewed round
 *   "fixed"     resolved by the viewed round, and only URLs that were crawled again (the count "removed")
 * The first round of a site has nothing to compare with: its counts name nothing new, so "new" is empty there
 * and "existing" is every open URL. Without `only` nothing changes.
 */
export async function getAuditIssues(
  orgId: string, monitorId: string, rule: string, state: "open" | "resolved", pageNo: number, scanId?: string | null, only?: IssueOnly | null,
): Promise<AuditIssueListResponse> {
  await requireOrgMonitor(orgId, monitorId);
  if (!AUDIT_RULE_BY_ID[rule]) throw new WmError("ไม่รู้จักกฎนี้", 400);
  const page = Number.isFinite(pageNo) && pageNo >= 1 ? Math.floor(pageNo) : 1;
  const skip = (page - 1) * AUDIT_PAGE_SIZE;
  const round = await loadRound(orgId, monitorId, scanId);
  const since = round.from;
  /** The end of an earlier round; null while the newest round (the live state) is shown. */
  const asOf = !round.pick.isLatest && round.to ? round.to : null;
  const base = { monitorId, organizationId: orgId, rule };
  if (only) state = only === "fixed" ? "resolved" : "open";
  /** With `only`: where the viewed round starts. Null on the first round, which has no "new". */
  const onlySince = round.pick.previous ? since : null;

  type Row = Awaited<ReturnType<typeof prisma.wmAuditIssue.findMany>>[number];
  let total: number;
  let rows: Row[];
  if (only === "fixed") {
    // Resolved between the start and the end of the viewed round, and the URL was crawled again.
    // Start unknown: nothing can be placed in this round, so the list is empty (never the fixes of other rounds).
    if (!since) {
      total = 0;
      rows = [];
    } else {
      const where = { ...base, resolvedHow: "fixed", resolvedAt: asOf ? { gte: since, lte: asOf } : { gte: since } };
      [total, rows] = await Promise.all([
        prisma.wmAuditIssue.count({ where }),
        prisma.wmAuditIssue.findMany({ where, orderBy: [{ resolvedAt: "desc" }, { url: "asc" }], skip, take: AUDIT_PAGE_SIZE }),
      ]);
    }
  } else if (only === "new" || only === "existing") {
    const open = asOf ? { ...base, ...openAtWhere(asOf) } : { ...base, resolvedAt: null };
    const where =
      only === "new"
        ? (onlySince ? { ...open, firstSeenAt: asOf ? { gte: onlySince, lte: asOf } : { gte: onlySince } } : null)
        : (onlySince ? { ...open, firstSeenAt: { lt: onlySince } } : open);
    if (!where) {
      total = 0;
      rows = [];
    } else {
      [total, rows] = await Promise.all([
        prisma.wmAuditIssue.count({ where }),
        prisma.wmAuditIssue.findMany({ where, orderBy: { url: "asc" }, skip, take: AUDIT_PAGE_SIZE }),
      ]);
    }
  } else if (state === "resolved") {
    const where = { ...base, resolvedAt: asOf ? { not: null, lte: asOf } : { not: null } };
    [total, rows] = await Promise.all([
      prisma.wmAuditIssue.count({ where }),
      prisma.wmAuditIssue.findMany({ where, orderBy: [{ resolvedAt: "desc" }, { url: "asc" }], skip, take: AUDIT_PAGE_SIZE }),
    ]);
  } else {
    const open = asOf ? { ...base, ...openAtWhere(asOf) } : { ...base, resolvedAt: null };
    // New first (found by the crawl of this round), then by URL inside each group; paged across the two groups.
    const newWhere = since ? { ...open, firstSeenAt: asOf ? { gte: since, lte: asOf } : { gte: since } } : null;
    const oldWhere = since ? { ...open, firstSeenAt: { lt: since } } : open;
    const [newCount, oldCount] = await Promise.all([newWhere ? prisma.wmAuditIssue.count({ where: newWhere }) : 0, prisma.wmAuditIssue.count({ where: oldWhere })]);
    total = newCount + oldCount;
    rows = [];
    const newTake = Math.max(0, Math.min(AUDIT_PAGE_SIZE, newCount - skip));
    if (newWhere && newTake > 0) rows.push(...(await prisma.wmAuditIssue.findMany({ where: newWhere, orderBy: { url: "asc" }, skip, take: newTake })));
    const oldTake = AUDIT_PAGE_SIZE - newTake;
    const oldSkip = Math.max(0, skip - newCount);
    if (oldTake > 0 && oldSkip < oldCount) rows.push(...(await prisma.wmAuditIssue.findMany({ where: oldWhere, orderBy: { url: "asc" }, skip: oldSkip, take: oldTake })));
  }
  // An issue that was open at an earlier round may be fixed today: in that view it is shown as still open.
  const hideResolved = asOf !== null && state === "open";
  return {
    rule,
    state,
    total,
    page,
    pageSize: AUDIT_PAGE_SIZE,
    items: rows.map((r) => ({
      url: r.url,
      detail: r.detail,
      isNew: only ? (onlySince ? r.firstSeenAt >= onlySince : false) : since ? r.firstSeenAt >= since : false,
      firstSeenAt: r.firstSeenAt.toISOString(),
      lastSeenAt: r.lastSeenAt.toISOString(),
      resolvedAt: r.resolvedAt && !hideResolved ? r.resolvedAt.toISOString() : null,
      resolvedHow: !hideResolved && (r.resolvedHow === "fixed" || r.resolvedHow === "missing") ? r.resolvedHow : null,
    })),
  };
}

export function isAuditExportType(v: string | null): v is AuditExportType {
  return !!v && (AUDIT_EXPORT_TYPES as readonly string[]).includes(v);
}

function fileStem(url: string): string {
  try {
    return new URL(url).hostname.replace(/[^a-z0-9.-]/gi, "_");
  } catch {
    return "site";
  }
}

/** Files that are built from the stored pages. Only the pages of the newest round are kept, so an earlier round cannot have them. */
export const LATEST_ONLY_EXPORTS: readonly AuditExportType[] = ["urls", "images-no-alt"];

/**
 * GET .../audit/export: the CSV text and its file name. At most MAX_EXPORT_ROWS rows.
 * With the `scanId` of an earlier round, "issues" and "broken-links" are rebuilt as of that round.
 */
export async function buildAuditExport(orgId: string, monitorId: string, type: AuditExportType, scanId?: string | null): Promise<{ filename: string; body: string }> {
  const monitor = await requireOrgMonitor(orgId, monitorId);
  const round = await loadRound(orgId, monitorId, scanId);
  const latest = round.runs[0] ?? null;
  const asOf = !round.pick.isLatest && round.to ? round.to : null;
  if (asOf && LATEST_ONLY_EXPORTS.includes(type)) throw new WmError("ไฟล์นี้มีเฉพาะรายงานรอบล่าสุด เพราะระบบเก็บรายการหน้าไว้แค่รอบล่าสุด", 400);
  const filename = `audit-${type}-${fileStem(monitor.url)}-${(asOf ?? new Date()).toISOString().slice(0, 10)}.csv`;

  if (type === "urls") {
    const header = ["url", "kind", "status", "redirect", "content type", "ttfb ms", "depth", "inlinks", "in sitemap", "title", "description", "h1", "canonical", "noindex", "nofollow", "errors", "warnings", "notices"];
    const pages = latest
      ? await prisma.wmAuditPage.findMany({ where: { monitorId, scanId: latest.scanId }, orderBy: [{ depth: "asc" }, { url: "asc" }], take: MAX_EXPORT_ROWS })
      : [];
    const rows: CsvValue[][] = pages.map((p) => [
      p.url, p.kind, p.error ?? p.httpStatus, p.redirectUrl, p.contentType, p.ttfbMs, p.depth, p.inlinks, p.inSitemap, p.title, p.description, p.h1, p.canonical, p.noindex, p.nofollow, p.errorCount, p.warningCount, p.noticeCount,
    ]);
    return { filename, body: toCsv(header, rows) };
  }

  if (type === "issues") {
    const issues = await prisma.wmAuditIssue.findMany({
      where: asOf ? { monitorId, organizationId: orgId, ...openAtWhere(asOf) } : { monitorId, organizationId: orgId, resolvedAt: null },
      orderBy: [{ level: "asc" }, { rule: "asc" }, { url: "asc" }],
      take: MAX_EXPORT_ROWS,
    });
    const order = { error: 0, warning: 1, notice: 2 } as Record<string, number>;
    issues.sort((a, b) => (order[a.level] ?? 3) - (order[b.level] ?? 3));
    const rows: CsvValue[][] = issues.map(issueCsvRow);
    return { filename, body: toCsv(ISSUES_CSV_HEADER, rows) };
  }

  if (type === "broken-links") {
    // Link rows are written at the start of the closing step of a scan, so the end of the scan is the safe cut.
    const linkScan = asOf && round.pick.run ? await prisma.wmLinkScan.findUnique({ where: { id: round.pick.run.scanId }, select: { finishedAt: true } }) : null;
    const linksAsOf = asOf ? linkScan?.finishedAt ?? asOf : null;
    const issues = await prisma.wmLinkIssue.findMany({
      where: linksAsOf ? { monitorId, organizationId: orgId, ...openAtWhere(linksAsOf) } : { monitorId, organizationId: orgId, resolvedAt: null },
      orderBy: [{ targetUrl: "asc" }, { sourceUrl: "asc" }],
      take: MAX_EXPORT_ROWS,
    });
    const rows: CsvValue[][] = issues.map((i) => [i.targetUrl, brokenStatusText(i.httpStatus, i.error), i.sourceUrl, i.anchor, i.area]);
    return { filename, body: toCsv(["broken url", "status", "page to fix", "anchor", "area"], rows) };
  }

  // images-no-alt
  const rows: CsvValue[][] = [];
  if (latest) {
    const pages = await prisma.wmAuditPage.findMany({
      where: { monitorId, scanId: latest.scanId, kind: "page", httpStatus: 200 },
      orderBy: { url: "asc" },
      select: { url: true, facts: true },
    });
    for (const p of pages) {
      for (const img of parseStoredFacts(p.facts).imagesNoAlt) {
        if (rows.length >= MAX_EXPORT_ROWS) break;
        rows.push([p.url, img]);
      }
    }
  }
  return { filename, body: toCsv(["page url", "image url"], rows) };
}

/** The audit columns of the overview rows: from the latest and previous run of each monitor. Never throws; empty when the tables are missing. */
export async function loadAuditOverview(orgId: string, monitorIds: string[]): Promise<Map<string, AuditOverviewFields>> {
  const out = new Map<string, AuditOverviewFields>();
  if (!monitorIds.length) return out;
  try {
    const runs = await prisma.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM (
        SELECT "id", ROW_NUMBER() OVER (PARTITION BY "monitorId" ORDER BY "finishedAt" DESC) AS rn
        FROM "plans_seo_pipeline"."wm_audit_runs" WHERE "organizationId" = ${orgId}
      ) s WHERE s.rn <= 2`;
    if (!runs.length) return out;
    const rows = await prisma.wmAuditRun.findMany({ where: { id: { in: runs.map((r) => r.id) }, monitorId: { in: monitorIds } }, orderBy: { finishedAt: "desc" } });
    const by = new Map<string, WmAuditRun[]>();
    for (const r of rows) by.set(r.monitorId, [...(by.get(r.monitorId) ?? []), r]);
    for (const [id, list] of Array.from(by.entries())) {
      const [latest, previous] = list;
      out.set(id, {
        healthScore: latest.healthScore,
        previousHealthScore: previous?.healthScore ?? null,
        internalUrls: latest.internalUrls,
        urlsWithErrors: latest.urlsWithErrors,
        errors: latest.errors,
        warnings: latest.warnings,
        notices: latest.notices,
        newIssues: latest.newIssues,
        auditFinishedAt: latest.finishedAt.toISOString(),
      });
    }
  } catch (e) {
    if (!isMissingStorage(e) && !(e as { code?: unknown } | null)?.code?.toString().startsWith("P2010")) throw e;
  }
  return out;
}
