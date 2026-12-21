/**
 * Mars Report source: Backlink Management. Server only.
 *
 * Reuses the Report tab's own route handler, so the numbers on both pages are the same by construction.
 * The module stores the budget month of a request, not a day: the smallest unit here is one calendar month.
 */
import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import type { CollectCtx, DataTable, ReportPeriod, SourceResult, SourceTarget } from "@/lib/mars-report/types";
import { isMissingTable, listAllProjects, projectInfo } from "@/lib/backlink-management/projects";
import { STATUS_LABEL, type BlmStatus } from "@/lib/backlink-management/types";
import { GET as blmReport } from "@/app/api/backlink-management/report/route";
import { addDays, monthsLabel } from "@/lib/mars-report/period";

export interface BacklinksData {
  /** Totals of the month(s) before; missing in reports made before this was stored */
  previous?: BacklinksData["totals"];
  from: string;
  to: string;
  totals: {
    requests: number; published: number; verifiedLive: number; lost: number; nofollow: number;
    spendActual: number; costPerLiveLink: number | null;
  };
  byMonth: { period: string; requests: number; published: number; live: number; spend: number }[];
  byVendor: { domain: string; requests: number; published: number; live: number; spend: number; liveRate: number | null }[];
  byStatus: { status: string; count: number }[];
}

const pctChange = (now: number, was: number) => (was > 0 ? Math.round(((now - was) / was) * 1000) / 10 : null);
export const backlinkStatusLabel = (s: string) => STATUS_LABEL[s as BlmStatus] ?? s;

/** Projects that have at least one backlink request */
export async function listBacklinksTargets(orgId: string): Promise<SourceTarget[]> {
  if (!orgId) return [];
  try {
    const [used, all] = await Promise.all([
      prisma.blmRequest.findMany({ where: { organizationId: orgId }, distinct: ["projectId"], select: { projectId: true } }),
      listAllProjects(orgId),
    ]);
    const ids = new Set(used.map((r) => r.projectId));
    const picked = all.filter((p) => ids.has(p.id));
    const sites = await prisma.project.findMany({
      where: { organizationId: orgId, id: { in: picked.map((p) => p.id) } },
      select: { id: true, website: true },
    });
    const site = new Map(sites.map((s) => [s.id, s.website]));
    return picked.map((p) => ({
      id: p.id,
      name: p.name,
      ...(p.clientName && p.clientName !== p.name ? { sub: p.clientName } : {}),
      ...(site.get(p.id) ? { domain: site.get(p.id) as string } : {}),
    }));
  } catch (e) {
    if (isMissingTable(e)) return [];
    throw e;
  }
}

async function readReport(projectId: string, from: string, to: string): Promise<BacklinksData> {
  const q = new URLSearchParams({ projectId, from, to });
  const res = await blmReport(new NextRequest(`http://internal/api/backlink-management/report?${q}`));
  const body = await res.json();
  if (!res.ok) throw new Error(typeof body?.error === "string" ? body.error : "อ่านรายงาน Backlink ไม่สำเร็จ");
  const { totals, byMonth, byVendor, byStatus } = body as BacklinksData;
  return { from, to, totals, byMonth, byVendor, byStatus };
}

export async function collectBacklinks(
  ctx: CollectCtx,
  targetId: string,
  period: ReportPeriod,
): Promise<SourceResult<BacklinksData> | null> {
  const info = (await projectInfo(ctx.orgId, [targetId])).get(targetId);
  if (!info) return null;
  const target: SourceTarget = { id: targetId, name: info.name, ...(info.clientName && info.clientName !== info.name ? { sub: info.clientName } : {}) };

  const month = (day: string) => day.slice(0, 7);
  const from = month(period.from);
  const to = month(period.to);
  // The month(s) right before, as many as the report covers, so whole months are always compared with whole months.
  const count = (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5)) - Number(from.slice(5)) + 1;
  const before = (m: string, n: number) => {
    const d = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5)) - 1 - n, 1));
    return d.toISOString().slice(0, 7);
  };
  const [cur, prev] = await Promise.all([
    readReport(targetId, from, to),
    readReport(targetId, before(from, count), before(from, 1)),
  ]);

  if (cur.totals.requests === 0) {
    return {
      source: "backlinks", target, period, empty: true,
      emptyReason: `ไม่มีคำขอ Backlink ที่ลงงบในเดือน ${monthsLabel(from, to)}`,
      data: null, facts: {}, tables: [], notes: [],
    };
  }

  const t = cur.totals;
  const p = prev.totals;
  const facts: Record<string, unknown> = {
    currency: "THB",
    months: { from, to },
    compareMonths: { from: prev.from, to: prev.to },
    totals: {
      requests: t.requests, published: t.published, liveLinksChecked: t.verifiedLive, lostLinks: t.lost,
      nofollowLinks: t.nofollow, spend: Math.round(t.spendActual), costPerLiveLink: t.costPerLiveLink == null ? null : Math.round(t.costPerLiveLink),
    },
    previousTotals: { requests: p.requests, published: p.published, liveLinksChecked: p.verifiedLive, lostLinks: p.lost, spend: Math.round(p.spendActual) },
    changePct: { requests: pctChange(t.requests, p.requests), published: pctChange(t.published, p.published), spend: pctChange(t.spendActual, p.spendActual) },
    requestStatuses: cur.byStatus.map((s) => ({ status: backlinkStatusLabel(s.status), count: s.count })),
    topSitesBySpend: cur.byVendor.slice(0, 10).map((v) => ({ site: v.domain, requests: v.requests, published: v.published, live: v.live, spend: Math.round(v.spend), stillLivePct: v.liveRate })),
  };

  const tables: DataTable[] = [
    {
      key: "backlinks-monthly", title: "Backlink: รายเดือน",
      columns: ["เดือน", "คำขอ", "เผยแพร่", "ลิงก์ปกติ", "ค่าใช้จ่ายจริง (บาท)"],
      rows: cur.byMonth.map((m) => [m.period, m.requests, m.published, m.live, m.spend]),
    },
    {
      key: "backlinks-sites", title: "Backlink: เว็บที่ใช้จ่ายสูงสุด",
      columns: ["เว็บ", "คำขอ", "เผยแพร่", "ลิงก์ปกติ", "ค่าใช้จ่ายจริง (บาท)", "ลิงก์ยังอยู่ (%)"],
      rows: cur.byVendor.map((v) => [v.domain, v.requests, v.published, v.live, v.spend, v.liveRate]),
    },
    {
      key: "backlinks-status", title: "Backlink: สถานะคำขอ",
      columns: ["สถานะ", "จำนวน"],
      rows: cur.byStatus.map((s) => [backlinkStatusLabel(s.status), s.count]),
    },
  ];

  const notes: string[] = [];
  const wholeMonths = period.from.endsWith("-01") && addDays(period.to, 1).endsWith("-01");
  if (!wholeMonths) notes.push(`Backlink เก็บงบเป็นรายเดือน ส่วนนี้จึงนับทั้งเดือน ${monthsLabel(from, to)}`);
  notes.push(`เทียบกับเดือน ${monthsLabel(prev.from, prev.to)}`);

  return { source: "backlinks", target, period, empty: false, data: { ...cur, previous: p }, facts, tables, notes };
}
