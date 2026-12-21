/**
 * Mars Report source: Google Search Console. Server only.
 *
 * Reuses the Upload Article report's own route handler (same queries, same 10-minute cache), so both pages agree.
 */
import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import type { CollectCtx, DataTable, ReportPeriod, SourceResult, SourceTarget } from "@/lib/mars-report/types";
import { parsePrefs } from "@/lib/upload-article/prefs-store";
import type { UploadGscReportPrefs } from "@/lib/upload-article/types";
import { POST as gscReport } from "@/app/api/upload-article/clients/[id]/report/route";
import type {
  CannibalRow, GscDailyPoint, GscDimensionRow, GscMetric, GscOverview, GscPageRow, GscQueryRow, LowCtrRow, PositionBuckets,
  StrikingDistanceRow, UploadedArticleReportRow,
} from "@/lib/upload-article/gsc-report";

export interface GscData {
  siteUrl: string;
  overview: GscOverview;
  daily: GscDailyPoint[];
  dailyPrev: GscDailyPoint[];
  queries: GscQueryRow[];
  pages: GscPageRow[];
  positionBuckets: PositionBuckets;
  strikingDistance: StrikingDistanceRow[];
  lowCtr: LowCtrRow[];
  cannibalization: CannibalRow[];
  devices: GscDimensionRow[];
  countries: (GscDimensionRow & { name: string })[];
  searchAppearance: GscDimensionRow[];
  uploadedArticles: UploadedArticleReportRow[];
}

/** rows kept per list: what the report shows and what the spreadsheet carries */
const KEEP = 200;

export async function listGscTargets(orgId: string): Promise<SourceTarget[]> {
  if (!orgId) return [];
  const rows = await prisma.uploadClient.findMany({
    where: { organizationId: orgId },
    select: { id: true, name: true, website: true, pushPrefs: true },
    orderBy: { updatedAt: "desc" },
  });
  return rows.flatMap((c) => {
    const siteUrl = (parsePrefs(c.pushPrefs).gscReport as UploadGscReportPrefs | undefined)?.siteUrl;
    if (!siteUrl) return [];
    return [{ id: c.id, name: c.name, sub: siteUrl, domain: c.website || siteUrl.replace(/^sc-domain:/, "") }];
  });
}

const ctr = (m: GscMetric) => Math.round(m.ctr * 10000) / 100;
const pos = (m: { position: number }) => (m.position ? Math.round(m.position * 10) / 10 : null);
const change = (now: number, was: number) => (was > 0 ? Math.round(((now - was) / was) * 1000) / 10 : null);

export async function collectGsc(ctx: CollectCtx, targetId: string, period: ReportPeriod): Promise<SourceResult<GscData> | null> {
  const client = await prisma.uploadClient.findFirst({
    where: { id: targetId, organizationId: ctx.orgId },
    select: { id: true, name: true, website: true },
  });
  if (!client) return null;
  const target: SourceTarget = { id: client.id, name: client.name, ...(client.website ? { domain: client.website } : {}) };

  const res = await gscReport(
    new NextRequest(`http://internal/api/upload-article/clients/${client.id}/report`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ startDate: period.from, endDate: period.to, compare: "previous", searchType: "web" }),
    }),
    { params: { id: client.id } },
  );
  const body = await res.json();
  if (!res.ok) throw new Error(typeof body?.error === "string" ? body.error : "อ่านข้อมูล Search Console ไม่สำเร็จ");

  const siteUrl = String(body.period.siteUrl);
  target.sub = siteUrl;
  // The report compares with the same number of days right before the period, which is not always the calendar month before.
  const comparePeriod = { from: String(body.period.compareStart), to: String(body.period.compareEnd) };
  const data: GscData = {
    siteUrl,
    overview: body.overview,
    daily: body.daily,
    dailyPrev: body.dailyPrev,
    queries: body.queries.slice(0, KEEP),
    pages: body.pages.slice(0, KEEP),
    positionBuckets: body.positionBuckets,
    strikingDistance: body.opportunities.strikingDistance.slice(0, KEEP),
    lowCtr: body.opportunities.lowCtr.slice(0, KEEP),
    cannibalization: body.cannibalization.slice(0, KEEP),
    devices: body.devices,
    countries: body.countries.slice(0, KEEP),
    searchAppearance: body.searchAppearance,
    uploadedArticles: body.uploadedArticles.slice(0, KEEP),
  };

  const cur = data.overview.current;
  const prev = data.overview.previous;
  if (cur.impressions === 0 && cur.clicks === 0) {
    return {
      source: "gsc", target, period, empty: true, emptyReason: `Search Console ไม่มีข้อมูลของ ${siteUrl} ในช่วง ${period.label}`,
      data: null, facts: {}, tables: [], notes: [],
    };
  }

  const all: GscQueryRow[] = body.queries;
  const row = (q: GscQueryRow) => ({ query: q.query, clicks: q.clicks, previousClicks: q.prevClicks, impressions: q.impressions, position: pos(q) });
  const facts: Record<string, unknown> = {
    site: siteUrl,
    period: { from: period.from, to: period.to },
    comparePeriod,
    totals: { clicks: cur.clicks, impressions: cur.impressions, ctrPct: ctr(cur), avgPositionLowerIsBetter: pos(cur) },
    previousTotals: { clicks: prev.clicks, impressions: prev.impressions, ctrPct: ctr(prev), avgPositionLowerIsBetter: pos(prev) },
    changePct: { clicks: change(cur.clicks, prev.clicks), impressions: change(cur.impressions, prev.impressions) },
    topQueries: all.filter((q) => !q.isLost).slice(0, 15).map(row),
    queriesGainingClicks: all.filter((q) => q.changeClicks > 0).sort((a, b) => b.changeClicks - a.changeClicks).slice(0, 6).map(row),
    queriesLosingClicks: all.filter((q) => q.changeClicks < 0).sort((a, b) => a.changeClicks - b.changeClicks).slice(0, 6).map(row),
    topPages: data.pages.slice(0, 10).map((p) => ({ page: p.page, clicks: p.clicks, previousClicks: p.prevClicks, impressions: p.impressions, position: pos(p) })),
    queriesNearPageOne: data.strikingDistance.slice(0, 8).map((q) => ({ query: q.query, position: pos(q), impressions: q.impressions, clicks: q.clicks })),
    queriesWithLowCtr: data.lowCtr.slice(0, 6).map((q) => ({ query: q.query, impressions: q.impressions, ctrPct: ctr(q), position: pos(q) })),
    queriesWithCompetingPages: data.cannibalization.slice(0, 5).map((c) => ({ query: c.query, pages: c.pages.length, impressions: c.totalImpressions })),
    positionBuckets: data.positionBuckets.current.map((b, i) => ({
      bucket: b.bucket, queries: b.count, clicks: b.clicks, previousQueries: data.positionBuckets.previous[i]?.count ?? null,
    })),
    devices: data.devices.map((d) => ({ device: d.label, clicks: d.clicks, impressions: d.impressions })),
    topCountries: data.countries.slice(0, 5).map((c) => ({ country: c.name, clicks: c.clicks })),
    uploadedArticles: {
      count: body.uploadedArticles.length,
      clicks: (body.uploadedArticles as UploadedArticleReportRow[]).reduce((n, a) => n + a.clicks, 0),
      top: data.uploadedArticles.slice(0, 8).map((a) => ({ title: a.title, clicks: a.clicks, impressions: a.impressions })),
    },
  };

  const metricCols = ["คลิก", "คลิกช่วงก่อน", "การแสดงผล", "CTR (%)", "อันดับเฉลี่ย"];
  const metricRow = (m: GscMetric & { prevClicks?: number }) => [m.clicks, m.prevClicks ?? null, m.impressions, ctr(m), pos(m)];
  const tables: DataTable[] = [
    { key: "gsc-daily", title: "Search Console: รายวัน", columns: ["วันที่", "คลิก", "การแสดงผล", "CTR (%)", "อันดับเฉลี่ย"], rows: data.daily.map((d) => [d.date, d.clicks, d.impressions, ctr(d), pos(d)]) },
    { key: "gsc-queries", title: "Search Console: คำค้นหา", columns: ["คำค้นหา", ...metricCols], rows: data.queries.map((q) => [q.query, ...metricRow(q)]) },
    { key: "gsc-pages", title: "Search Console: หน้าเว็บ", columns: ["หน้าเว็บ", ...metricCols], rows: data.pages.map((p) => [p.page, ...metricRow(p)]) },
  ];
  if (data.strikingDistance.length) {
    tables.push({ key: "gsc-striking", title: "Search Console: คำใกล้หน้าแรก", columns: ["คำค้นหา", "อันดับ", "การแสดงผล", "คลิก", "CTR (%)"], rows: data.strikingDistance.map((q) => [q.query, pos(q), q.impressions, q.clicks, ctr(q)]) });
  }
  if (data.uploadedArticles.length) {
    tables.push({ key: "gsc-articles", title: "Search Console: บทความที่อัปโหลด", columns: ["บทความ", "URL", "คลิก", "คลิกช่วงก่อน", "การแสดงผล"], rows: data.uploadedArticles.map((a) => [a.title, a.url, a.clicks, a.prevClicks, a.impressions]) });
  }

  const notes = [`เทียบกับ ${comparePeriod.from} ถึง ${comparePeriod.to} (จำนวนวันเท่ากัน)`, "ข้อมูล Search Console มักช้ากว่าปัจจุบัน 2-3 วัน"];
  const last = data.daily[data.daily.length - 1]?.date;
  if (last && last < period.to) notes.push(`ข้อมูลล่าสุดที่ Google ส่งให้คือวันที่ ${last}`);
  if (all.length > KEEP) notes.push(`ตารางคำค้นหาเก็บ ${KEEP} คำแรกตามจำนวนคลิก`);

  return { source: "gsc", target, period, empty: false, data, facts, tables, notes };
}
