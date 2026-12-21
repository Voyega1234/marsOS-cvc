/**
 * Mars Report source: articles from SEO SME, Upload Article and PBN. Server only.
 *
 * One target is one customer name: the same customer often has a project in more than one of the three systems, and the
 * report counts them together. An article belongs to the period by its publishing day in Bangkok time.
 */
import { prisma } from "@/lib/prisma";
import type { CollectCtx, DataTable, ReportPeriod, SourceResult, SourceTarget } from "@/lib/mars-report/types";
import { loadArticleOverview } from "@/lib/article-overview-server";
import { OVERVIEW_STATUSES, type ArticleSource, type OverviewArticle, type OverviewStatus } from "@/lib/article-overview";
import { normName } from "@/lib/mars-report/match";
import { addDays, daysBetween } from "@/lib/mars-report/period";

export interface ReportArticle {
  id: string;
  source: ArticleSource;
  title: string;
  keyword: string;
  status: OverviewStatus;
  day: string;
}

export interface ArticlesData {
  /** articles whose publishing day is inside the period, newest first (at most MAX_LIST) */
  articles: ReportArticle[];
  total: number;
  previousTotal: number;
  pushed: number;
  previousPushed: number;
  byStatus: { status: OverviewStatus; count: number }[];
  bySource: { source: ArticleSource; count: number; pushed: number }[];
  byDay: { day: string; count: number }[];
  /** articles of the customer without a publishing day (not counted in the period) */
  undated: number;
}

const MAX_LIST = 200;
const MAX_CHART_DAYS = 62;
const SOURCE_LABEL: Record<ArticleSource, string> = { "seo-sme": "SEO SME", "upload-article": "Upload Article", pbn: "PBN Backlinks" };
const STATUS_TEXT: Record<OverviewStatus, string> = {
  pending: "รอเขียน", writing: "กำลังเขียน", review: "รอตรวจ", done: "เขียนแล้ว", approved: "Approved", pushed: "Pushed", failed: "Push ไม่สำเร็จ",
};

/** Bangkok calendar day of an article, "" when no day is set */
export function bangkokDay(a: Pick<OverviewArticle, "date" | "publishAt">): string {
  if (a.publishAt) {
    const t = Date.parse(a.publishAt);
    if (!Number.isNaN(t)) return new Date(t + 7 * 3_600_000).toISOString().slice(0, 10);
  }
  return a.date;
}

const groupKey = (name: string) => normName(name) || name.trim().toLowerCase();

export async function listArticlesTargets(orgId: string): Promise<SourceTarget[]> {
  if (!orgId) return [];
  const [sme, upload] = await Promise.all([
    prisma.project.findMany({ where: { organizationId: orgId }, select: { name: true, clientName: true, website: true }, orderBy: { updatedAt: "desc" } }),
    prisma.uploadClient.findMany({ where: { organizationId: orgId }, select: { name: true, website: true }, orderBy: { updatedAt: "desc" } }),
  ]);
  const groups = new Map<string, SourceTarget & { systems: Set<string> }>();
  const add = (name: string, website: string | null, system: string) => {
    const id = groupKey(name);
    if (!id) return;
    const g = groups.get(id) ?? { id, name, systems: new Set<string>() };
    g.systems.add(system);
    if (!g.domain && website) g.domain = website;
    groups.set(id, g);
  };
  for (const p of sme) add(p.clientName || p.name, p.website, "SEO SME");
  for (const c of upload) add(c.name, c.website, "Upload Article / PBN");
  return Array.from(groups.values()).map(({ systems, ...t }) => ({ ...t, sub: Array.from(systems).join(" + ") }));
}

export async function collectArticles(
  ctx: CollectCtx,
  targetId: string,
  period: ReportPeriod,
): Promise<SourceResult<ArticlesData> | null> {
  const overview = await loadArticleOverview(ctx.orgId);
  const clients = overview.clients.filter((c) => groupKey(c.name) === targetId);
  if (clients.length === 0) return null;
  const target: SourceTarget = { id: targetId, name: clients[0].name };

  const mine = overview.articles.filter((a) => groupKey(a.clientName) === targetId).map((a) => ({ a, day: bangkokDay(a) }));
  const within = (from: string, to: string) => mine.filter((x) => x.day >= from && x.day <= to);
  const cur = within(period.from, period.to);
  const prev = within(period.compareFrom, period.compareTo);
  const undated = mine.filter((x) => !x.day).length;

  if (cur.length === 0) {
    return {
      source: "articles", target, period, empty: true,
      emptyReason: `ไม่มีบทความที่กำหนดเผยแพร่ในช่วง ${period.label}${undated ? ` (มี ${undated} บทความที่ยังไม่กำหนดวัน)` : ""}`,
      data: null, facts: {}, tables: [], notes: [],
    };
  }

  const count = (f: (a: OverviewArticle) => boolean) => cur.filter((x) => f(x.a)).length;
  const pushed = count((a) => a.status === "pushed");
  const previousPushed = prev.filter((x) => x.a.status === "pushed").length;
  const byStatus = OVERVIEW_STATUSES.map((status) => ({ status, count: count((a) => a.status === status) })).filter((x) => x.count > 0);
  const bySource = (Object.keys(SOURCE_LABEL) as ArticleSource[])
    .map((source) => ({ source, count: count((a) => a.source === source), pushed: count((a) => a.source === source && a.status === "pushed") }))
    .filter((x) => x.count > 0);
  const days = new Map<string, number>();
  for (const x of cur) days.set(x.day, (days.get(x.day) ?? 0) + 1);
  // A day without articles is a 0 on the chart. Long periods keep only the days that have articles.
  const length = daysBetween(period.from, period.to);
  if (length <= MAX_CHART_DAYS) {
    for (let i = 0; i < length; i++) {
      const day = addDays(period.from, i);
      if (!days.has(day)) days.set(day, 0);
    }
  }
  const byDay = Array.from(days, ([day, n]) => ({ day, count: n })).sort((a, b) => a.day.localeCompare(b.day));
  const articles: ReportArticle[] = [...cur]
    .sort((x, y) => y.day.localeCompare(x.day))
    .slice(0, MAX_LIST)
    .map(({ a, day }) => ({ id: a.id, source: a.source, title: a.title || a.keyword, keyword: a.keyword, status: a.status, day }));

  const pctChange = (now: number, was: number) => (was > 0 ? Math.round(((now - was) / was) * 1000) / 10 : null);
  const facts: Record<string, unknown> = {
    period: { from: period.from, to: period.to },
    comparePeriod: { from: period.compareFrom, to: period.compareTo },
    totals: { articles: cur.length, pushedToWebsite: pushed, notPushedYet: cur.length - pushed },
    previousTotals: { articles: prev.length, pushedToWebsite: previousPushed },
    changePct: { articles: pctChange(cur.length, prev.length), pushedToWebsite: pctChange(pushed, previousPushed) },
    byStatus: byStatus.map((s) => ({ status: STATUS_TEXT[s.status], count: s.count })),
    bySystem: bySource.map((s) => ({ system: SOURCE_LABEL[s.source], articles: s.count, pushed: s.pushed })),
    articlesWithoutPublishingDay: undated,
    latestArticles: articles.slice(0, 15).map((a) => ({ title: a.title, keyword: a.keyword, status: STATUS_TEXT[a.status], day: a.day })),
  };

  const tables: DataTable[] = [
    {
      key: "articles-list", title: "บทความในช่วงรายงาน",
      columns: ["วันเผยแพร่", "ชื่อบทความ", "Keyword", "ระบบ", "สถานะ"],
      rows: articles.map((a) => [a.day, a.title, a.keyword, SOURCE_LABEL[a.source], STATUS_TEXT[a.status]]),
    },
  ];

  const notes = [`เทียบกับ ${period.compareLabel}`];
  if (undated) notes.push(`มี ${undated} บทความที่ยังไม่กำหนดวันเผยแพร่ ไม่นับในรายงานนี้`);
  if (cur.length > MAX_LIST) notes.push(`ตารางแสดง ${MAX_LIST} บทความล่าสุดจากทั้งหมด ${cur.length} บทความ`);

  return {
    source: "articles", target, period, empty: false,
    data: { articles, total: cur.length, previousTotal: prev.length, pushed, previousPushed, byStatus, bySource, byDay, undated },
    facts, tables, notes,
  };
}
