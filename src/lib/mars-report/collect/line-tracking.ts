/**
 * Mars Report source: LINE Tracking. Server only.
 *
 * Numbers come from the same service functions the project Overview page uses, with the same
 * definitions: a lead is a Lead row created in the window, a purchase is a lead whose status is
 * WON or PAID, a click is an AdClick row (unique visitor). No personal data of a lead is read.
 */
import { prisma } from "@/lib/prisma";
import type { CollectCtx, DataTable, ReportPeriod, SourceResult, SourceTarget } from "@/lib/mars-report/types";
import {
  getChannelBreakdown,
  getDailyLeads,
  getFunnel,
  getStatusDistribution,
} from "@/lib/line-tracking/services/projectService";
import { getLeadMetrics } from "@/lib/line-tracking/services/compareService";
import type { DailySeries } from "@/lib/line-tracking/overview";
import type { DateWindow } from "@/lib/line-tracking/compare";
import { pctChange, windowLabel } from "@/lib/line-tracking/compare";
import { costPerLead, OVERVIEW_SETTINGS_TYPE, monthLabel, parseOverviewSettings, spendForWindow } from "@/lib/line-tracking/overviewMode";
import { LEAD_STATUS_LABEL } from "@/lib/line-tracking/enums";
import type { LeadStatus } from "@/lib/line-tracking/enums";

export interface LineTrackingMetrics {
  leads: number;
  purchases: number;
  /** by the day of the sale, not the day the lead came in */
  revenue: number;
  /** how many sales `revenue` adds up; missing in reports saved before it was kept */
  sales?: number;
}

export interface LineTrackingData {
  projectName: string;
  clientName: string;
  currency: string;
  /** "SALE" = sales view (PeriodPerformance), "LEAD" = Lead / LINE / CPA view (LeadPeriodPerformance) */
  mode: "SALE" | "LEAD";
  periodLabel: string;
  compareLabel: string;
  current: LineTrackingMetrics;
  compared: LineTrackingMetrics;
  /** leads that reached "qualified" or beyond (cumulative, like the Overview) */
  qualified: number;
  /** unique visitors (AdClick rows) in the period */
  visitors: number;
  /** days in the period, both ends included */
  days: number;
  spend: number | null;
  cpa: number | null;
  comparedCpa: number | null;
  spendHint: string | null;
  daily: DailySeries;
  channels: { channelGroup: string; leads: number; purchases: number; revenue: number }[];
  statuses: { status: string; label: string; count: number }[];
}

const DAY_MS = 86_400_000;
const MAX_ROWS = 200;
const round1 = (n: number) => Math.round(n * 10) / 10;

function hostOf(url: string | null): string | undefined {
  if (!url) return undefined;
  try {
    const u = new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`);
    return u.hostname.replace(/^www\./i, "") || undefined;
  } catch {
    return undefined;
  }
}

/** The organisation's LINE Tracking projects. Only projects owned by the organisation are listed. */
export async function listLineTrackingTargets(orgId: string): Promise<SourceTarget[]> {
  if (!orgId) return [];
  const rows = await prisma.ltProject.findMany({
    where: { organizationId: orgId },
    orderBy: { createdAt: "desc" },
    select: { id: true, name: true, clientName: true, websiteUrl: true },
  });
  return rows.map((r) => {
    const domain = hostOf(r.websiteUrl);
    return { id: r.id, name: r.name, sub: r.clientName || undefined, ...(domain ? { domain } : {}) };
  });
}

const bkkStart = (day: string) => new Date(`${day}T00:00:00.000+07:00`);
const bkkEnd = (day: string) => new Date(`${day}T23:59:59.999+07:00`);
const validDate = (d: Date) => !Number.isNaN(d.getTime());

export async function collectLineTracking(
  ctx: CollectCtx,
  targetId: string,
  period: ReportPeriod,
): Promise<SourceResult<LineTrackingData> | null> {
  // Ownership first: nothing else is read for a project of another organisation.
  const project = await prisma.ltProject.findFirst({
    where: { id: targetId, organizationId: ctx.orgId },
    select: {
      id: true,
      name: true,
      clientName: true,
      websiteUrl: true,
      currency: true,
      connections: { where: { type: OVERVIEW_SETTINGS_TYPE }, select: { configJson: true } },
    },
  });
  if (!project) return null;

  const target: SourceTarget = { id: project.id, name: project.name, sub: project.clientName || undefined };
  const domain = hostOf(project.websiteUrl);
  if (domain) target.domain = domain;

  const current: DateWindow = { from: bkkStart(period.from), to: bkkEnd(period.to) };
  const previous: DateWindow = { from: bkkStart(period.compareFrom), to: bkkEnd(period.compareTo) };
  if (!validDate(current.from) || !validDate(current.to) || !validDate(previous.from) || !validDate(previous.to)) {
    return {
      source: "line-tracking",
      target,
      period,
      empty: true,
      emptyReason: "ช่วงเวลาของรายงานไม่ถูกต้อง จึงอ่านข้อมูล LINE Tracking ไม่ได้",
      data: null,
      facts: {},
      tables: [],
      notes: [],
    };
  }

  const [cur, prev, funnel, channels, statusDist, daily] = await Promise.all([
    getLeadMetrics(project.id, current),
    getLeadMetrics(project.id, previous),
    getFunnel(project.id, current),
    getChannelBreakdown(project.id, current),
    getStatusDistribution(project.id, current),
    getDailyLeads(project.id, current),
  ]);

  const visitors = funnel.stages[0]?.count ?? 0;
  if (cur.leads === 0 && visitors === 0) {
    return {
      source: "line-tracking",
      target,
      period,
      empty: true,
      emptyReason: `ไม่มี lead และไม่มีผู้เข้าเว็บที่ LINE Tracking บันทึกไว้ในช่วง ${period.label}`,
      data: null,
      facts: {},
      tables: [],
      notes: [],
    };
  }

  const qualified = funnel.stages.find((s) => s.key === "qualified")?.count ?? 0;
  const settings = parseOverviewSettings(project.connections[0]?.configJson);
  const mode = settings.mode === "LEAD" ? "LEAD" : "SALE";
  const spend = spendForWindow(settings.adSpendByMonth, current);
  const prevSpend = spendForWindow(settings.adSpendByMonth, previous);
  const cpa = costPerLead(spend.amount, cur.leads);
  const comparedCpa = costPerLead(prevSpend.amount, prev.leads);
  const days = Math.max(1, Math.round((current.to.getTime() + 1 - current.from.getTime()) / DAY_MS));
  const spendHint = spend.missingMonths.length
    ? `ยังไม่ได้ใส่งบโฆษณาเดือน ${spend.missingMonths.map(monthLabel).join(", ")}`
    : null;

  const statuses = statusDist.map((s) => ({
    status: s.status,
    label: LEAD_STATUS_LABEL[s.status as LeadStatus] ?? s.status,
    count: s.count,
  }));

  const data: LineTrackingData = {
    projectName: project.name,
    clientName: project.clientName,
    currency: project.currency,
    mode,
    periodLabel: period.label,
    compareLabel: period.compareLabel,
    current: cur,
    compared: prev,
    qualified,
    visitors,
    days,
    spend: spend.amount,
    cpa,
    comparedCpa,
    spendHint,
    daily,
    channels,
    statuses,
  };

  // Best and worst day of the daily series (days with the same count: the earlier one).
  let best: { day: string; leads: number } | null = null;
  let worst: { day: string; leads: number } | null = null;
  for (const p of daily.points) {
    if (!best || p.leads > best.leads) best = { day: p.day, leads: p.leads };
    if (!worst || p.leads < worst.leads) worst = { day: p.day, leads: p.leads };
  }
  const closeRate = (m: LineTrackingMetrics) => (m.leads > 0 ? round1((m.purchases / m.leads) * 100) : null);
  const change = (c: number, p: number) => round1(pctChange(c, p));

  const facts: Record<string, unknown> = {
    currency: project.currency,
    view: mode === "LEAD" ? "lead" : "sales",
    period: { from: period.from, to: period.to, days },
    comparePeriod: { from: period.compareFrom, to: period.compareTo },
    totals: { leads: cur.leads, purchases: cur.purchases, revenue: Math.round(cur.revenue), visitors, qualified, closeRatePct: closeRate(cur) },
    previousTotals: { leads: prev.leads, purchases: prev.purchases, revenue: Math.round(prev.revenue), closeRatePct: closeRate(prev) },
    changePct: {
      leads: change(cur.leads, prev.leads),
      purchases: change(cur.purchases, prev.purchases),
      revenue: change(cur.revenue, prev.revenue),
    },
    topChannels: channels.slice(0, 8).map((c) => ({
      channel: c.channelGroup,
      leads: c.leads,
      purchases: c.purchases,
      revenue: Math.round(c.revenue),
    })),
    leadStatuses: statuses.map((s) => ({ status: s.label, count: s.count })),
    bestDay: best && best.leads > 0 ? best : null,
    worstDay: worst && daily.points.length > 1 ? worst : null,
  };
  if (mode === "LEAD") {
    facts.adSpend = spend.amount != null ? Math.round(spend.amount) : null;
    facts.cpa = cpa != null ? round1(cpa) : null;
    facts.previousCpa = comparedCpa != null ? round1(comparedCpa) : null;
  }

  const tables: DataTable[] = [
    {
      key: "line-tracking-daily",
      title: "LINE Tracking: Leads รายวัน",
      columns: ["วันที่", "Leads", "ปิดการขาย", "ยอดขาย"],
      rows: daily.points.slice(-MAX_ROWS).map((p) => [p.day, p.leads, p.purchases, Math.round(p.revenue)]),
    },
    {
      key: "line-tracking-channels",
      title: "LINE Tracking: Leads แยกตามช่องทาง",
      columns: ["ช่องทาง", "Leads", "ปิดการขาย", "ยอดขาย"],
      rows: channels.slice(0, MAX_ROWS).map((c) => [c.channelGroup, c.leads, c.purchases, Math.round(c.revenue)]),
    },
  ];

  const notes: string[] = [];
  if (mode === "SALE") notes.push("ยอดขายนับตามวันที่ขาย รวมการซื้อซ้ำ ส่วน Leads และจำนวนปิดการขายนับตามวันที่ lead เข้า");
  if (daily.capped) notes.push("กราฟรายวันแสดงไม่เกิน 90 วันล่าสุดของช่วงเวลา");
  if (daily.partialEnd) notes.push("วันสุดท้ายของช่วงยังไม่จบวัน ตัวเลขของวันนั้นยังไม่ครบ");
  if (mode === "LEAD" && spendHint) notes.push(`${spendHint} จึงยังคิด CPA ไม่ได้`);
  notes.push(`เทียบกับ ${windowLabel(previous)}`);

  return { source: "line-tracking", target, period, empty: false, data, facts, tables, notes };
}
