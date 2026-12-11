/** Website Monitor site audit: reads behind the audit API routes. Every function is scoped by organizationId. */
import type { WmAuditRun } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { WmError, isMissingStorage } from "../util";
import { toCsv, type CsvValue } from "./audit-csv";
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
import { brokenStatusText } from "./labels";

export const AUDIT_PAGE_SIZE = 50;
export const MAX_EXPORT_ROWS = 20_000;
const HISTORY_POINTS = 12;

export const EMPTY_AUDIT_OVERVIEW: AuditOverviewFields = {
  healthScore: null, previousHealthScore: null, internalUrls: null, urlsWithErrors: null, errors: null, warnings: null, notices: null, newIssues: null, auditFinishedAt: null,
};

async function requireOrgMonitor(orgId: string, monitorId: string) {
  const m = await prisma.wmMonitor.findFirst({ where: { id: monitorId, organizationId: orgId }, select: { id: true, name: true, url: true } });
  if (!m) throw new WmError("ไม่พบเว็บนี้", 404);
  return m;
}

export function runDto(r: WmAuditRun): AuditRunDto {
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

/** GET .../audit: never throws for a missing table, it answers storageReady:false. */
export async function getAuditReport(orgId: string, monitorId: string): Promise<AuditReportResponse> {
  await requireOrgMonitor(orgId, monitorId);
  try {
    const runs = await prisma.wmAuditRun.findMany({ where: { monitorId, organizationId: orgId }, orderBy: { finishedAt: "desc" }, take: HISTORY_POINTS });
    const latest = runs[0] ?? null;
    return {
      storageReady: true,
      run: latest ? runDto(latest) : null,
      previous: runs[1] ? runDto(runs[1]) : null,
      history: runs.slice().reverse().map((r) => ({ finishedAt: r.finishedAt.toISOString(), healthScore: r.healthScore })),
      summary: latest ? (latest.summary as unknown as AuditSummary) : null,
    };
  } catch (e) {
    if (isMissingStorage(e)) return { storageReady: false, run: null, previous: null, history: [], summary: null };
    throw e;
  }
}

/** GET .../audit/issues. An unknown rule is a 400. */
export async function getAuditIssues(orgId: string, monitorId: string, rule: string, state: "open" | "resolved", pageNo: number): Promise<AuditIssueListResponse> {
  await requireOrgMonitor(orgId, monitorId);
  if (!AUDIT_RULE_BY_ID[rule]) throw new WmError("ไม่รู้จักกฎนี้", 400);
  const page = Number.isFinite(pageNo) && pageNo >= 1 ? Math.floor(pageNo) : 1;
  const skip = (page - 1) * AUDIT_PAGE_SIZE;
  const latest = await prisma.wmAuditRun.findFirst({ where: { monitorId, organizationId: orgId }, orderBy: { finishedAt: "desc" }, select: { scanId: true } });
  const scan = latest ? await prisma.wmLinkScan.findUnique({ where: { id: latest.scanId }, select: { startedAt: true } }) : null;
  const since = scan?.startedAt ?? null;
  const base = { monitorId, organizationId: orgId, rule };

  type Row = Awaited<ReturnType<typeof prisma.wmAuditIssue.findMany>>[number];
  let total: number;
  let rows: Row[];
  if (state === "resolved") {
    const where = { ...base, resolvedAt: { not: null } };
    [total, rows] = await Promise.all([
      prisma.wmAuditIssue.count({ where }),
      prisma.wmAuditIssue.findMany({ where, orderBy: [{ resolvedAt: "desc" }, { url: "asc" }], skip, take: AUDIT_PAGE_SIZE }),
    ]);
  } else {
    const open = { ...base, resolvedAt: null };
    // New first (found by the latest crawl), then by URL inside each group; paged across the two groups.
    const newWhere = since ? { ...open, firstSeenAt: { gte: since } } : null;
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
  return {
    rule,
    state,
    total,
    page,
    pageSize: AUDIT_PAGE_SIZE,
    items: rows.map((r) => ({
      url: r.url,
      detail: r.detail,
      isNew: since ? r.firstSeenAt >= since : false,
      firstSeenAt: r.firstSeenAt.toISOString(),
      lastSeenAt: r.lastSeenAt.toISOString(),
      resolvedAt: r.resolvedAt ? r.resolvedAt.toISOString() : null,
      resolvedHow: r.resolvedHow === "fixed" || r.resolvedHow === "missing" ? r.resolvedHow : null,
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

/** GET .../audit/export: the CSV text and its file name. At most MAX_EXPORT_ROWS rows. */
export async function buildAuditExport(orgId: string, monitorId: string, type: AuditExportType): Promise<{ filename: string; body: string }> {
  const monitor = await requireOrgMonitor(orgId, monitorId);
  const filename = `audit-${type}-${fileStem(monitor.url)}-${new Date().toISOString().slice(0, 10)}.csv`;
  const latest = await prisma.wmAuditRun.findFirst({ where: { monitorId, organizationId: orgId }, orderBy: { finishedAt: "desc" }, select: { scanId: true } });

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
      where: { monitorId, organizationId: orgId, resolvedAt: null },
      orderBy: [{ level: "asc" }, { rule: "asc" }, { url: "asc" }],
      take: MAX_EXPORT_ROWS,
    });
    const order = { error: 0, warning: 1, notice: 2 } as Record<string, number>;
    issues.sort((a, b) => (order[a.level] ?? 3) - (order[b.level] ?? 3));
    const rows: CsvValue[][] = issues.map((i) => [i.level, i.rule, AUDIT_RULE_BY_ID[i.rule]?.title ?? i.rule, i.url, i.detail, i.firstSeenAt.toISOString()]);
    return { filename, body: toCsv(["level", "rule id", "rule title", "url", "detail", "first seen"], rows) };
  }

  if (type === "broken-links") {
    const issues = await prisma.wmLinkIssue.findMany({
      where: { monitorId, organizationId: orgId, resolvedAt: null },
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
