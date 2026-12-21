/**
 * Mars Report: what each block looks like on a page of the PDF. One drawing a block, made from the block's own data.
 * A block whose data is missing a part (a report saved long ago) falls back to the first table of its source.
 */
import { STATUS_LABEL as BACKLINK_STATUS } from "@/lib/backlink-management/types";
import type { ArticlesData } from "../collect/articles";
import type { BacklinksData } from "../collect/backlinks";
import type { BrandRadarData } from "../collect/brand-radar";
import type { GscData } from "../collect/gsc";
import type { LineTrackingData } from "../collect/line-tracking";
import type { LocalSeoData } from "../collect/local-seo";
import type { WebsiteMonitorData } from "../collect/website-monitor";
import { countryName } from "../countries";
import { languageById } from "../language";
import { compareLabel, labels, periodLabel, tableIn, type Tr } from "../text";
import type { MarsReport, SourceResult } from "../types";
import { C, KPI_H, RANK_BANDS, barList, chartTitle, columnChart, esc, fmt, kpiRow, legend, lineChart, rankGrid, rowsIn, stackList, tableHtml, type Bar, type Cell, type Column, type Key, type Kpi, type Series } from "./charts";
import { sourceNumbers } from "./poster";

export interface Visual { html: string; /** needs the full width of the page: the text goes above it */ wide?: boolean }

interface Ctx { r: MarsReport; x: SourceResult; w: number; h: number; tr: Tr; day: (iso: string) => string; month: (iso: string) => string; now: Key; past: Key }
type Draw<T> = (d: T, c: Ctx) => string | null;

const stack = (...parts: (string | null)[]) => `<div style="display:flex;flex-direction:column;gap:22px">${parts.filter(Boolean).join("")}</div>`;
const titled = (title: string, body: string, keys?: Key[]) => (body ? `<div>${chartTitle(title)}${keys ? legend(keys) : ""}<div style="margin-top:6px">${body}</div></div>` : "");
/** Heights: a chart title, and a legend of one line */
const TITLE = 32;
const LEGEND = 24;
const GAP = 22;

const rate = (v: number | null | undefined) => (typeof v === "number" ? `${fmt(v * 100, 1)}%` : "–");
const dec = (v: number | null | undefined, digits = 1) => (typeof v === "number" && v > 0 ? fmt(v, digits) : "–");
/** An address without what every row has in common */
export function shortUrl(u: string): string {
  try {
    const url = new URL(u);
    const path = decodeURIComponent(url.pathname + url.search);
    return path === "/" ? url.host : path;
  } catch {
    return u;
  }
}

const kpis = (c: Ctx, max = 4) => {
  const items: Kpi[] = sourceNumbers(c.r, c.x).slice(0, max);
  return items.length ? kpiRow(c.w, items) : null;
};

/** One of the report's own tables, with the columns that matter on paper */
function table(c: Ctx, key: string, cols: [index: number, grow: number][], h = c.h, keep?: (row: SourceResult["tables"][number]["rows"][number]) => boolean): string | null {
  const all = c.x.tables.find((k) => k.key === key);
  const t = all && keep ? { ...all, rows: all.rows.filter(keep) } : all;
  if (!t || !t.rows.length) return null;
  const s = tableIn(c.r, t);
  const columns: Column[] = cols.map(([i, grow]) => ({ title: s.columns[i], grow, right: t.rows.some((row) => typeof row[i] === "number") }));
  const rows = s.rows.slice(0, rowsIn(h)).map((row) => cols.map(([i], n): Cell => {
    const v = row[i];
    const text = typeof v === "string" && /^https?:\/\//.test(v) ? shortUrl(v) : v;
    return n === 0 && typeof text === "string" ? { text, color: C.ink, bold: true } : text;
  }));
  return tableHtml({ w: c.w, columns, rows });
}

/** Few rows get taller rows, so a short list does not leave half of the page empty */
const grow = (room: number, rows: number, least: number) => Math.max(least, Math.min(68, Math.floor(room / Math.max(1, rows))));

const bars = (c: Ctx, title: string, rows: Bar[], o: { max?: number; label?: number; row?: number; keys?: Key[]; w?: number; h?: number } = {}) => {
  const room = (o.h ?? c.h) - TITLE - 8 - (o.keys ? LEGEND : 0);
  const w = o.w ?? c.w;
  const fit = Math.max(1, Math.floor(room / (o.row ?? 40)));
  const row = grow(room, Math.min(rows.length, fit), o.row ?? 40);
  return titled(title, rows.length ? barList({ w, rows: rows.slice(0, fit), label: o.label ?? Math.round(w * 0.3), row, max: o.max }) : "", o.keys);
};

// Search Console -----------------------------------------------------------------------------------------------------

const gsc: Record<string, Draw<GscData>> = {
  "kpi-trend": (d, c) => {
    const h = Math.floor((c.h - KPI_H - GAP * 2) / 2);
    const line = (title: string, key: "clicks" | "impressions") => titled(title, lineChart({
      w: c.w, h: h - TITLE - LEGEND, labels: d.daily.map((p) => c.day(p.date)),
      series: [{ ...c.now, values: d.daily.map((p) => p[key]) }, { ...c.past, values: d.daily.map((_, i) => d.dailyPrev[i]?.[key] ?? null) }],
    }), [c.now, c.past]);
    return stack(kpis(c), line(c.tr("คลิกรายวัน"), "clicks"), line(c.tr("การแสดงผลรายวัน"), "impressions"));
  },
  buckets: (d, c) => {
    const was = new Map(d.positionBuckets.previous.map((b) => [b.bucket, b.count]));
    return bars(c, c.tr("จำนวนคำค้นหา"), d.positionBuckets.current.map((b) => ({ label: `${c.tr("อันดับ")} ${b.bucket}`, value: b.count, past: was.get(b.bucket) ?? 0, text: fmt(b.count) })), { row: 64, label: 140, keys: [c.now, c.past] });
  },
  queries: (_d, c) => table(c, "gsc-queries", [[0, 4], [1, 1], [2, 1.5], [3, 1.4], [4, 1.1], [5, 1]]),
  pages: (_d, c) => table(c, "gsc-pages", [[0, 4], [1, 1], [2, 1.5], [3, 1.4], [4, 1.1], [5, 1]]),
  articles: (_d, c) => table(c, "gsc-articles", [[0, 4], [2, 1], [3, 1.5], [4, 1.4]]),
  striking: (_d, c) => table(c, "gsc-striking", [[0, 4], [1, 1], [2, 1.4], [3, 1], [4, 1.1]]),
  "low-ctr": (d, c) => tableHtml({
    w: c.w,
    columns: [{ title: c.tr("คำค้นหา"), grow: 4 }, { title: c.tr("อันดับ"), right: true }, { title: c.tr("การแสดงผล"), grow: 1.4, right: true }, { title: "CTR", right: true }, { title: c.tr("CTR ที่ควรได้"), grow: 1.5, right: true }],
    rows: d.lowCtr.slice(0, rowsIn(c.h)).map((q) => [{ text: q.query, color: C.ink, bold: true }, dec(q.position), q.impressions, { text: rate(q.ctr), color: C.bad, bold: true }, rate(q.bucketAvgCtr)]),
  }),
  cannibalization: (d, c) => tableHtml({
    w: c.w, row: 40,
    columns: [{ title: c.tr("คำค้นหา"), grow: 2.4 }, { title: c.tr("หน้าที่แย่งอันดับกัน"), grow: 3.6 }, { title: c.tr("สัดส่วนคลิก"), grow: 1.1, right: true }, { title: c.tr("อันดับ"), grow: 0.8, right: true }],
    rows: d.cannibalization.flatMap((q) => q.pages.slice(0, 3).map((p, i): Cell[] => [i ? { text: "" } : { text: q.query, color: C.ink, bold: true }, shortUrl(p.page), rate(p.share), dec(p.position)])).slice(0, rowsIn(c.h, 40)),
  }),
  "devices-countries": (d, c) => {
    const each = Math.floor((c.h - GAP) / 2);
    const of = (title: string, rows: { name: string; clicks: number }[]) => bars(c, title, rows.map((x) => ({ label: x.name, value: x.clicks, text: fmt(x.clicks) })), { h: each });
    return stack(of(c.tr("คลิกตามอุปกรณ์"), d.devices.map((x) => ({ name: x.label, clicks: x.clicks }))), of(c.tr("คลิกตามประเทศ"), d.countries.slice(0, 6).map((x) => ({ name: countryName(x.label, x.name, c.r.language), clicks: x.clicks }))));
  },
};

// Articles, backlinks ------------------------------------------------------------------------------------------------

const ARTICLE_STATUS: Record<string, string> = { pending: "รอเขียน", writing: "กำลังเขียน", review: "รอตรวจ", done: "เขียนแล้ว", approved: "Approved", pushed: "Pushed", failed: "Push ไม่สำเร็จ" };
const ARTICLE_SOURCE: Record<string, string> = { "seo-sme": "SEO SME", "upload-article": "Upload Article", pbn: "PBN Backlinks" };

const articles: Record<string, Draw<ArticlesData>> = {
  kpi: (d, c) => stack(kpis(c), bars(c, c.tr("บทความตามสถานะ"), d.byStatus.map((s) => ({ label: c.tr(ARTICLE_STATUS[s.status] ?? s.status), value: s.count, text: fmt(s.count) })), { h: c.h - KPI_H - GAP, row: 44 })),
  charts: (d, c) => {
    const low = TITLE + Math.max(1, d.bySource.length) * 40;
    return stack(
      titled(c.tr("บทความต่อวัน"), columnChart({ w: c.w, h: Math.min(360, c.h - low - GAP - TITLE), labels: d.byDay.map((x) => c.day(x.day)), series: [{ name: "", color: C.blue, values: d.byDay.map((x) => x.count) }] })),
      bars(c, c.tr("บทความตามระบบ"), d.bySource.map((s) => ({ label: ARTICLE_SOURCE[s.source] ?? s.source, value: s.count, text: fmt(s.count) })), { h: low }),
    );
  },
  table: (_d, c) => table(c, "articles-list", [[1, 4], [2, 2], [0, 1.4], [3, 1.5], [4, 1.2]]),
};

const backlinks: Record<string, Draw<BacklinksData>> = {
  kpi: (d, c) => stack(kpis(c), bars(c, c.tr("จำนวนคำขอตามสถานะ"), d.byStatus.map((s) => ({ label: c.tr((BACKLINK_STATUS as Record<string, string>)[s.status] ?? s.status), value: s.count, text: fmt(s.count) })), { h: c.h - KPI_H - GAP })),
  spend: (d, c) => {
    const each = Math.floor((c.h - GAP) / 2);
    const names = d.byMonth.map((m) => c.month(m.period));
    const keys: Series[] = [{ name: c.tr("คำขอ"), color: C.past, values: d.byMonth.map((m) => m.requests) }, { name: c.tr("เผยแพร่"), color: C.blue, values: d.byMonth.map((m) => m.published) }];
    return stack(
      titled(c.tr("ค่าใช้จ่ายรายเดือน (บาท)"), columnChart({ w: c.w, h: each - TITLE, labels: names, values: true, series: [{ name: "", color: C.blue, values: d.byMonth.map((m) => m.spend) }] })),
      titled(c.tr("คำขอและลิงก์ที่เผยแพร่รายเดือน"), columnChart({ w: c.w, h: each - TITLE - LEGEND, labels: names, values: true, series: keys }), keys),
    );
  },
  vendors: (_d, c) => table(c, "backlinks-sites", [[0, 3], [1, 1], [2, 1.2], [3, 1.2], [4, 1.8]]),
};

// Website Monitor, Local SEO -----------------------------------------------------------------------------------------

// One day is a dot and not a trend: it is written out as a table, without the days nobody checked
// (30 empty rows would push the one day that has numbers off the page)
const days = (list: (number | null)[]) => list.filter((v) => v !== null).length;
const dailyTable = (c: Ctx) => table(c, "website-monitor-daily", c.w > 900 ? [[0, 1.4], [1, 1], [2, 1.2], [3, 1], [4, 1.2], [5, 1], [6, 1]] : [[0, 1.4], [1, 1], [3, 1], [4, 1.2]], c.h, (row) => Number(row[3]) > 0);

const monitor: Record<string, Draw<WebsiteMonitorData>> = {
  kpi: (d, c) => stack(kpis(c), days(d.daily.map((x) => x.uptime)) < 2 ? dailyTable(c) : titled(c.tr("Uptime รายวัน (%)"), lineChart({ w: c.w, h: Math.min(380, c.h - KPI_H - GAP - TITLE), loose: true, max: 100, labels: d.daily.map((x) => c.day(x.day)), series: [{ name: "Uptime", color: C.blue, values: d.daily.map((x) => x.uptime) }] }))),
  response: (d, c) => days(d.daily.map((x) => x.avgMs)) < 2 ? dailyTable(c) : titled(c.tr("เวลาตอบกลับเฉลี่ยรายวัน (ms)"), lineChart({ w: c.w, h: Math.min(460, c.h - TITLE), labels: d.daily.map((x) => c.day(x.day)), series: [{ name: "", color: C.blue, values: d.daily.map((x) => x.avgMs) }] })),
  incidents: (_d, c) => {
    const t = c.x.tables.find((k) => k.key === "website-monitor-incidents");
    return t ? table(c, t.key, t.columns.map((_, i): [number, number] => [i, 1]).slice(0, c.w > 900 ? 7 : 5)) : null;
  },
};

const rankKeys = (c: Ctx): Key[] => RANK_BANDS.map((b) => ({ name: b.max === Infinity ? c.tr("ไม่ติด 20 อันดับแรก") : `${c.tr("อันดับ")} ${b.label}`, color: b.color }));

const local: Record<string, Draw<LocalSeoData>> = {
  summary: (d, c) => {
    const sum = d.overall;
    const share = (n: number) => (sum.points ? `${fmt((n / sum.points) * 100, 0)}%` : "–");
    const items: Kpi[] = [...sourceNumbers(c.r, c.x).slice(0, 2), { label: c.tr("จุดที่ติด 3 อันดับแรก"), value: share(sum.top3) }, { label: c.tr("จุดที่ติด 10 อันดับแรก"), value: share(sum.top10) }];
    return stack(kpiRow(c.w, items), tableHtml({
      w: c.w,
      columns: [{ title: c.tr("คำค้นหา"), grow: 3.4 }, { title: c.tr("อันดับเฉลี่ย"), grow: 1.4, right: true }, { title: c.tr("อันดับดีที่สุด"), grow: 1.5, right: true }, { title: "Top 3", right: true }, { title: "Top 10", right: true }, { title: c.tr("จุดที่พบ"), grow: 1.2, right: true }],
      rows: d.keywords.slice(0, rowsIn(c.h - KPI_H - GAP)).map((k) => [{ text: k.keyword, color: C.ink, bold: true }, dec(k.summary.avgRank), k.summary.bestRank, k.summary.top3, k.summary.top10, `${k.summary.found}/${k.summary.points}`]),
    }));
  },
  grids: (d, c) => {
    const list = d.keywords.slice(0, 6);
    const cols = Math.min(3, Math.max(list.length, 1));
    const lines = Math.ceil(list.length / cols);
    const side = Math.floor(Math.min((c.w - 36 * (cols - 1)) / cols, (c.h - LEGEND - 14 - 24 * (lines - 1)) / lines - TITLE));
    return `${legend(rankKeys(c))}<div style="margin-top:14px;display:grid;grid-template-columns:repeat(${cols},${side}px);justify-content:space-between;gap:24px 0">${list.map((k) => `<div style="min-width:0"><p style="margin:0 0 4px;font-size:15px;line-height:28px;height:28px;font-weight:600;color:${C.ink};white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(k.keyword)}</p>${rankGrid(k.grid.size, k.grid.cells.map((p) => ({ ...p, done: p.status === "DONE" })), side)}</div>`).join("")}</div>`;
  },
  gap: (d, c) => tableHtml({
    w: c.w,
    columns: [{ title: c.tr("ชื่อธุรกิจ"), grow: 3.6 }, { title: c.tr("อันดับเฉลี่ย"), grow: 1.4, right: true }, { title: c.tr("พบในกี่จุด (%)"), grow: 1.6, right: true }, { title: "Top 3", right: true }, { title: c.tr("คะแนนรีวิว"), grow: 1.3, right: true }, { title: c.tr("จำนวนรีวิว"), grow: 1.3, right: true }],
    rows: d.competitors.slice(0, rowsIn(c.h)).map((k) => [{ text: k.isUs ? `${k.title} (${c.tr("ร้านเรา")})` : k.title, color: k.isUs ? C.blue : C.ink, bold: true }, dec(k.avgRank), rate(k.share), k.top3, k.rating, k.votesCount]),
  }),
};

// LINE Tracking ------------------------------------------------------------------------------------------------------

const line: Record<string, Draw<LineTrackingData>> = {
  performance: (d, c) => {
    const money = d.mode === "SALE" || d.current.revenue > 0;
    const h = Math.floor((c.h - KPI_H) / (money ? 3 : 2)) - GAP;
    const pair = (title: string, now: number, was: number): string => bars(c, title, [{ label: periodLabel(c.r), value: now, text: fmt(now) }, { label: compareLabel(c.r), value: was, color: C.past, text: fmt(was) }], { label: 230, row: 36, h });
    return stack(kpis(c), pair("Leads", d.current.leads, d.compared.leads), pair(c.tr("ปิดการขาย"), d.current.purchases, d.compared.purchases), money ? pair(`${c.tr("ยอดขาย")} (${d.currency})`, d.current.revenue, d.compared.revenue) : null);
  },
  daily: (d, c) => {
    const p = d.daily.points;
    const names = p.map((x) => c.day(x.day));
    const money = p.some((x) => x.revenue > 0);
    const h = money ? Math.floor((c.h - GAP) / 2) : Math.min(460, c.h);
    return stack(
      titled(c.tr("Lead รายวัน"), lineChart({ w: c.w, h: h - TITLE, labels: names, series: [{ name: "Leads", color: C.blue, values: p.map((x) => x.leads) }] })),
      money ? titled(`${c.tr("ยอดขายรายวัน")} (${d.currency})`, columnChart({ w: c.w, h: h - TITLE, labels: names, series: [{ name: "", color: C.blue, values: p.map((x) => x.revenue) }] })) : null,
    );
  },
  donuts: (d, c) => {
    const each = Math.floor((c.h - GAP) / 2);
    return stack(
      bars(c, c.tr("Lead ตามช่องทาง"), d.channels.map((x) => ({ label: x.channelGroup, value: x.leads, text: fmt(x.leads) })), { h: each }),
      bars(c, c.tr("Lead ตามสถานะ"), d.statuses.filter((x) => x.count > 0).map((x) => ({ label: c.tr(x.label), value: x.count, text: fmt(x.count) })), { h: each }),
    );
  },
  channels: (_d, c) => {
    const t = c.x.tables.find((k) => k.key === "line-tracking-channels");
    return t ? table(c, t.key, t.columns.map((_, i): [number, number] => [i, i ? 1 : 2])) : null;
  },
};

// Brand Radar --------------------------------------------------------------------------------------------------------

const KINDS = [
  { key: "both", label: "กล่าวถึงและอ้างอิง", color: "#1D4ED8" },
  { key: "mention_only", label: "กล่าวถึงอย่างเดียว", color: "#60A5FA" },
  { key: "citation_only", label: "อ้างอิงอย่างเดียว", color: "#D97706" },
  { key: "none", label: "ไม่พบแบรนด์", color: C.line },
] as const;
const TONES = [
  { key: "positive", label: "มุมบวก", color: "#047857" },
  { key: "neutral", label: "มุมกลาง", color: C.past },
  { key: "mixed", label: "มุมผสม", color: "#D97706" },
  { key: "negative", label: "มุมลบ", color: "#B91C1C" },
] as const;
const keysOf = (c: Ctx, list: readonly { label: string; color: string }[]): Key[] => list.map((k) => ({ name: c.tr(k.label), color: k.color }));
const GRADE = { good: { label: "ดี", color: C.good }, fair: { label: "พอใช้", color: "#92400E" }, poor: { label: "ต้องปรับปรุง", color: C.bad } } as const;
const METRIC = { mention: "อัตราการกล่าวถึง", citation: "อัตราการอ้างอิงเว็บเรา", position: "ลำดับเฉลี่ยในคำตอบ" } as const;

const radar: Record<string, Draw<BrandRadarData>> = {
  overview: ({ feed }, c) => {
    // Our own brand first and always in the first colour
    const own = feed.trend.series.filter((s) => s.entityType === "brand");
    const list = [...own, ...feed.trend.series.filter((s) => s.entityType !== "brand")].slice(0, 4);
    const series: Series[] = list.map((s, i) => {
      const at = feed.trend.series.indexOf(s);
      return { name: s.name, color: C.series[i], values: feed.trend.points.map((p) => (p.values[at] === null || p.values[at] === undefined ? null : p.values[at]! * 100)) };
    });
    return stack(kpis(c), titled(c.tr("อัตราการกล่าวถึงแบรนด์รายวัน (%)"), lineChart({ w: c.w, h: Math.min(400, c.h - KPI_H - GAP - TITLE - LEGEND * (c.w < 800 && list.length > 2 ? 2 : 1)), max: 100, labels: feed.trend.points.map((p) => c.day(p.date)), series }), series));
  },
  "sentiment-card": ({ feed }, c) => {
    const n = feed.insight.analyzed;
    const rows = feed.insight.entities.slice(0, 8).map((e) => ({ label: e.name, strong: e.entityType === "brand", parts: TONES.map((t) => ({ value: e.tones[t.key] ?? 0, color: t.color })), text: fmt(e.answers) }));
    const all = { label: c.tr("ทุกคำตอบ"), parts: TONES.map((t) => ({ value: feed.insight.overallTones[t.key] ?? 0, color: t.color })), text: fmt(n) };
    return titled(c.tr("มุมมองของ AI ต่อแต่ละแบรนด์ (จำนวนคำตอบ)"), stackList({ w: c.w, label: Math.round(c.w * 0.27), row: grow(c.h - TITLE - LEGEND - 8, rows.length || 1, 50), rows: rows.length ? rows : [all] }), keysOf(c, TONES));
  },
  "scan-progress": ({ feed }, c) => {
    const s = feed.scans ?? [];
    if (!s.length) return null;
    const series: Series[] = [
      { name: c.tr("กล่าวถึงแบรนด์"), color: C.series[0], values: s.map((x) => (x.mentionRate === null ? null : x.mentionRate * 100)) },
      { name: c.tr("อ้างอิงเว็บเรา"), color: C.series[1], values: s.map((x) => (x.citationRate === null ? null : x.citationRate * 100)) },
      { name: c.tr("ปรากฏอย่างใดอย่างหนึ่ง"), color: C.series[2], values: s.map((x) => (x.appearRate === null ? null : x.appearRate * 100)) },
    ];
    return titled(c.tr("อัตราการกล่าวถึงรายรอบสแกน (%)"), lineChart({ w: c.w, h: Math.min(460, c.h - TITLE - LEGEND * 2), max: 100, labels: s.map((x) => c.day(x.date.slice(0, 10))), series }), series);
  },
  answers: ({ feed }, c) => {
    const parts = (k: Record<string, number>) => KINDS.map((x) => ({ value: k[x.key] ?? 0, color: x.color }));
    return titled(c.tr("คำตอบของ AI แต่ละแพลตฟอร์ม (จำนวนคำตอบ)"), stackList({ w: c.w, label: Math.round(c.w * 0.24), row: grow(c.h - TITLE - LEGEND - 8, Math.min(8, feed.byProvider.length) + 1, 54), rows: [{ label: c.tr("ทุกแพลตฟอร์ม"), strong: true, parts: parts(feed.totals.kinds), text: fmt(feed.totals.asked) }, ...feed.byProvider.slice(0, 8).map((p) => ({ label: p.label, parts: parts(p.kinds), text: fmt(p.asked) }))] }), keysOf(c, KINDS));
  },
  "query-groups": ({ feed }, c) => {
    const groups = feed.insight.queryGroups;
    const top = groups.flatMap((g) => g.queries).sort((a, b) => b.searches - a.searches);
    const each = Math.floor((c.h - GAP) / 2);
    return stack(
      bars(c, c.tr("กลุ่มคำที่ AI ใช้ค้นหา"), groups.map((g) => ({ label: g.group, value: g.searches, text: fmt(g.searches) })), { h: each }),
      titled(c.tr("คำที่ AI ใช้ค้นหาบ่อยที่สุด"), top.length ? tableHtml({ w: c.w, columns: [{ title: c.tr("คำค้นหา"), grow: 5 }, { title: c.tr("จำนวนครั้ง"), right: true }], rows: top.slice(0, rowsIn(each - TITLE)).map((q) => [q.query, q.searches]) }) : ""),
    );
  },
  competitors: ({ feed }, c) => bars(c, c.tr("อัตราการกล่าวถึงเทียบคู่แข่ง"), [...feed.entities].sort((a, b) => (b.mentionRate ?? 0) - (a.mentionRate ?? 0)).map((e) => ({ label: e.name, strong: e.entityType === "brand", value: e.mentionRate, text: rate(e.mentionRate), color: e.entityType === "brand" ? C.blue : C.past })), { row: 46 }),
  sources: ({ feed }, c) => {
    const kinds = [{ key: "own", label: "เว็บของเรา", color: C.series[0] }, { key: "competitor", label: "เว็บคู่แข่ง", color: C.series[1] }, { key: "external", label: "เว็บอื่น", color: C.past }];
    return bars(c, c.tr("เว็บที่ AI อ้างอิงบ่อยที่สุด (จำนวนคำตอบ)"), feed.sources.map((s) => ({ label: s.domain, strong: s.ownerType === "own", value: s.answers, text: fmt(s.answers), color: kinds.find((k) => k.key === s.ownerType)?.color ?? C.past })), { row: 42, label: Math.round(c.w * 0.36), keys: keysOf(c, kinds) });
  },
  sentiment: ({ feed }, c) => {
    const own = feed.insight.entities.find((e) => e.entityType === "brand") ?? feed.insight.entities[0];
    if (!own) return null;
    return titled(c.tr("เรื่องที่ AI พูดถึงแบรนด์ (จำนวนคำตอบ)"), stackList({ w: c.w, label: Math.round(c.w * 0.36), row: grow(c.h - TITLE - LEGEND - 8, Math.min(10, own.factors.length), 46), rows: own.factors.slice(0, 10).map((f) => ({ label: c.tr(f.label), parts: [{ value: f.positive, color: TONES[0].color }, { value: f.neutral, color: TONES[1].color }, { value: f.negative, color: TONES[3].color }], text: fmt(f.answers) })) }), keysOf(c, TONES.filter((t) => t.key !== "mixed")));
  },
  latest: ({ feed }, c) => tableHtml({
    w: c.w,
    columns: [{ title: c.tr("คำถามที่ใช้ถาม AI"), grow: 5 }, { title: c.tr("แพลตฟอร์ม"), grow: 1.5 }, { title: c.tr("คำตอบ"), right: true }, { title: c.tr("กล่าวถึงแบรนด์"), grow: 1.4, right: true }, { title: c.tr("อ้างอิงเว็บเรา"), grow: 1.4, right: true }],
    rows: feed.items.slice(0, rowsIn(c.h)).map((i) => [{ text: i.promptText, color: C.ink, bold: true }, i.providerLabel, i.asked, i.mentioned, i.ownedCited]),
  }),
  scorecard: ({ feed }, c) => {
    const s = feed.scorecard;
    if (!s) return null;
    const show = (metric: string, v: number | null | undefined) => (metric === "position" ? dec(v) : rate(v));
    const months = [s.months.current, s.months.previous, s.months.first].filter((m): m is NonNullable<typeof m> => !!m).filter((m, i, l) => l.findIndex((k) => k.month === m.month) === i);
    const cards = s.grades.map((g) => {
      const grade = g.grade ? GRADE[g.grade] : null;
      const rival = g.bestCompetitor ? `${c.tr("คู่แข่งที่ดีที่สุด")}: ${g.bestCompetitor.name} ${show(g.metric, g.bestCompetitor.value)}` : "";
      return `<div style="border-top:3px solid ${C.blue};padding-top:10px;min-width:0"><p style="margin:0;font-size:15px;line-height:1.5;color:${C.muted}">${esc(c.tr(METRIC[g.metric]))}</p><p style="margin:0;font-size:38px;line-height:52px;font-weight:700;color:${C.ink}">${esc(show(g.metric, g.value))}</p><p style="margin:0;font-size:15px;line-height:1.6;font-weight:600;color:${grade?.color ?? C.muted}">${esc([grade ? c.tr(grade.label) : "", g.rank ? `${c.tr("อันดับ")} ${g.rank}/${g.outOf}` : ""].filter(Boolean).join("  "))}</p><p style="margin:2px 0 0;font-size:14px;line-height:1.6;color:${C.muted}">${esc(rival)}</p></div>`;
    }).join("");
    return stack(
      `<div style="display:grid;grid-template-columns:repeat(${Math.max(1, s.grades.length)},minmax(0,1fr));gap:0 28px">${cards}</div>`,
      months.length ? titled(c.tr("เทียบรายเดือน"), tableHtml({
        w: c.w,
        columns: [{ title: c.tr("เดือน"), grow: 1.4 }, { title: c.tr("คำตอบ"), right: true }, { title: c.tr("กล่าวถึงแบรนด์"), grow: 1.4, right: true }, { title: c.tr("อ้างอิงเว็บเรา"), grow: 1.4, right: true }, { title: c.tr("ลำดับเฉลี่ย"), grow: 1.2, right: true }],
        rows: months.map((m) => [{ text: c.month(m.month), color: C.ink, bold: true }, m.asked, rate(m.mentionRate), rate(m.citationRate), dec(m.avgPosition)]),
      })) : null,
    );
  },
};

const DRAW: Record<string, Record<string, Draw<never>>> = { gsc, articles, backlinks, "website-monitor": monitor, "local-seo": local, "line-tracking": line, "brand-radar": radar };
/** Drawings that read better across the whole page */
const WIDE = new Set(["website-monitor.incidents"]);

export const isWide = (blockId: string) => WIDE.has(blockId);

/** The first table of the source, as wide as the space */
function anyTable(c: Ctx): string | null {
  const t = c.x.tables.find((k) => k.rows.length);
  return t ? table(c, t.key, t.columns.map((_, i): [number, number] => [i, i ? 1 : 2]).slice(0, 7)) : null;
}

/** The drawing of a block in a space of w x h px, or null when there is nothing to draw */
export function visual(r: MarsReport, x: SourceResult, blockId: string, w: number, h: number): string | null {
  const tr = labels(r);
  const locale = languageById(r.language).locale;
  const date = (iso: string, o: Intl.DateTimeFormatOptions) => {
    const d = new Date(`${iso.length === 7 ? `${iso}-01` : iso.slice(0, 10)}T00:00:00Z`);
    return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString(locale, { ...o, timeZone: "UTC" }).replace("ค.ศ. ", "");
  };
  const c: Ctx = {
    r, x, w, h, tr,
    day: (iso) => date(iso, { day: "numeric", month: "short" }),
    month: (iso) => date(iso, { month: "short", year: "numeric" }),
    now: { name: tr("ช่วงนี้"), color: C.blue },
    past: { name: tr("ช่วงก่อน"), color: C.past, dash: false },
  };
  const [source, id] = [blockId.slice(0, blockId.indexOf(".")), blockId.slice(blockId.indexOf(".") + 1)];
  try {
    return DRAW[source]?.[id]?.(x.data as never, c) || anyTable(c);
  } catch {
    return anyTable(c); // a report saved before the field existed
  }
}
