/**
 * Mars Report source: Local SEO (Google Maps geo-grid ranks). Server only, read only: it never creates or starts a scan.
 * Numbers come from the stored scan summary and scan points; nothing is computed by the AI.
 */
import { prisma } from "@/lib/prisma";
import { loadCompetitors } from "@/lib/local-seo/competitors";
import { toScanListItem } from "@/lib/local-seo/mappers";
import { loadScanDetail } from "@/lib/local-seo/queries";
import type { CompetitorDTO, KeywordSummary, PointStatus, ScanListItemDTO } from "@/lib/local-seo/types";
import type { CollectCtx, DataTable, ReportPeriod, SourceResult, SourceTarget } from "../types";

export interface LocalSeoGridCell {
  row: number;
  col: number;
  /** null = not in the list at this point (or no result) */
  rank: number | null;
  status: PointStatus;
}

export interface LocalSeoKeywordData {
  keywordId: string;
  keyword: string;
  summary: KeywordSummary;
  /** average rank of the same keyword in the comparison scan; null when none */
  prevAvgRank: number | null;
  /** avgRank minus prevAvgRank, 1 decimal. Negative = the rank number fell = better. null when either is missing */
  avgRankChange: number | null;
  grid: { size: number; cells: LocalSeoGridCell[] };
}

export interface LocalSeoData {
  location: {
    id: string;
    name: string;
    address: string | null;
    category: string | null;
    rating: number | null;
    votesCount: number | null;
    website: string | null;
  };
  scan: { id: string; createdAt: string; finishedAt: string | null; gridSize: number; radiusKm: number };
  /** which scan the change is measured against; null = nothing to compare */
  compare: { id: string; createdAt: string; kind: "compare-period" | "first-in-period" } | null;
  scansInPeriod: number;
  overall: KeywordSummary;
  prevOverallAvgRank: number | null;
  overallAvgRankChange: number | null;
  keywords: LocalSeoKeywordData[];
  /** our own row first, then by score, as the Competitors page lists them (for the chosen scan, all keywords) */
  competitors: CompetitorDTO[];
}

const DAY_MS = 86_400_000;
const MAX_COMPETITOR_ROWS = 200;
const FACT_COMPETITORS = 8;

function domainOf(website: string | null): string | undefined {
  if (!website) return undefined;
  const raw = website.trim();
  if (!raw) return undefined;
  try {
    const host = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`).hostname.replace(/^www\./i, "");
    return host || undefined;
  } catch {
    return undefined;
  }
}

/** [start, end) of inclusive Bangkok calendar days */
function bkkRange(from: string, to: string): { gte: Date; lt: Date } | null {
  const gte = new Date(`${from}T00:00:00+07:00`);
  const end = new Date(`${to}T00:00:00+07:00`);
  if (Number.isNaN(gte.getTime()) || Number.isNaN(end.getTime())) return null;
  return { gte, lt: new Date(end.getTime() + DAY_MS) };
}

const bkkDate = (iso: string): string =>
  new Date(iso).toLocaleDateString("th-TH-u-ca-gregory", { timeZone: "Asia/Bangkok", day: "numeric", month: "short", year: "numeric" });

const r1 = (n: number | null | undefined): number | null => (n == null || !Number.isFinite(n) ? null : Math.round(n * 10) / 10);
const r2 = (n: number | null | undefined): number | null => (n == null || !Number.isFinite(n) ? null : Math.round(n * 100) / 100);
const share = (n: number, d: number): number | null => (d > 0 ? Math.round((n / d) * 100) / 100 : null);

export async function listLocalSeoTargets(orgId: string): Promise<SourceTarget[]> {
  const rows = await prisma.lsLocation.findMany({
    where: { organizationId: orgId, archived: false },
    orderBy: { createdAt: "desc" },
    select: { id: true, name: true, address: true, category: true, website: true },
  });
  return rows.map((l) => ({ id: l.id, name: l.name, sub: l.address ?? l.category ?? undefined, domain: domainOf(l.website) }));
}

function emptyResult(target: SourceTarget, period: ReportPeriod, reason: string, facts: Record<string, unknown>, notes: string[]): SourceResult<LocalSeoData> {
  return { source: "local-seo", target, period, empty: true, emptyReason: reason, data: null, facts, tables: [], notes };
}

export async function collectLocalSeo(ctx: CollectCtx, targetId: string, period: ReportPeriod): Promise<SourceResult<LocalSeoData> | null> {
  // Ownership first: nothing else is queried for a location outside this organisation.
  const loc = await prisma.lsLocation.findFirst({ where: { id: targetId, organizationId: ctx.orgId, archived: false } });
  if (!loc) return null;

  const target: SourceTarget = { id: loc.id, name: loc.name, sub: loc.address ?? loc.category ?? undefined, domain: domainOf(loc.website) };
  const range = bkkRange(period.from, period.to);
  const cmpRange = bkkRange(period.compareFrom, period.compareTo);
  if (!range) {
    return emptyResult(target, period, "ช่วงเวลาของรายงานไม่ถูกต้อง", { locationName: loc.name }, []);
  }

  const inPeriod = await prisma.lsScan.findMany({
    where: { organizationId: ctx.orgId, locationId: loc.id, status: "DONE", createdAt: { gte: range.gte, lt: range.lt } },
    orderBy: { createdAt: "desc" },
    take: 100,
  });

  if (inPeriod.length === 0) {
    const before = await prisma.lsScan.findFirst({
      where: { organizationId: ctx.orgId, locationId: loc.id, status: "DONE" },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    });
    const notes = before ? [`สแกนที่เสร็จครั้งล่าสุดคือวันที่ ${bkkDate(before.createdAt.toISOString())} (อยู่นอกช่วงของรายงาน)`] : [];
    return emptyResult(
      target,
      period,
      `ไม่มีการสแกนอันดับ Google Maps ที่เสร็จสมบูรณ์ในช่วง ${period.label}`,
      { locationName: loc.name, scansInPeriod: 0, latestCompletedScanOutsidePeriod: before ? before.createdAt.toISOString().slice(0, 10) : null },
      notes,
    );
  }

  const latest = inPeriod[0];
  const latestDto: ScanListItemDTO = toScanListItem(latest);

  // Comparison: last completed scan of the comparison period, else the first scan of this period when there are two or more.
  let cmpRow: (typeof inPeriod)[number] | null = null;
  let cmpKind: "compare-period" | "first-in-period" | null = null;
  if (cmpRange) {
    cmpRow = await prisma.lsScan.findFirst({
      where: { organizationId: ctx.orgId, locationId: loc.id, status: "DONE", createdAt: { gte: cmpRange.gte, lt: cmpRange.lt } },
      orderBy: { createdAt: "desc" },
    });
    if (cmpRow) cmpKind = "compare-period";
  }
  if (!cmpRow && inPeriod.length >= 2) {
    cmpRow = inPeriod[inPeriod.length - 1];
    cmpKind = "first-in-period";
  }
  const cmpDto = cmpRow ? toScanListItem(cmpRow) : null;

  const [detail, comp] = await Promise.all([loadScanDetail(ctx.orgId, latest.id), loadCompetitors(ctx.orgId, loc.id, latest.id, null)]);

  const sumByKw = new Map<string, KeywordSummary>((latestDto.summary?.keywords ?? []).map((k) => [k.keywordId, k]));
  const prevByKw = new Map<string, KeywordSummary>((cmpDto?.summary?.keywords ?? []).map((k) => [k.keywordId, k]));
  const gridSize = latest.gridSize;

  const keywords: LocalSeoKeywordData[] = detail.keywords.map((k) => {
    const pts = detail.points.filter((p) => p.keywordId === k.id);
    const s: KeywordSummary =
      sumByKw.get(k.id) ?? {
        keywordId: k.id,
        keyword: k.keyword,
        points: pts.filter((p) => p.status === "DONE").length,
        found: pts.filter((p) => p.rank != null).length,
        avgRank: pts.filter((p) => p.rank != null).length ? pts.reduce((a, p) => a + (p.rank ?? 0), 0) / pts.filter((p) => p.rank != null).length : null,
        bestRank: pts.reduce<number | null>((m, p) => (p.rank != null && (m == null || p.rank < m) ? p.rank : m), null),
        top3: pts.filter((p) => p.rank != null && p.rank <= 3).length,
        top10: pts.filter((p) => p.rank != null && p.rank <= 10).length,
        top20: pts.filter((p) => p.rank != null && p.rank <= 20).length,
      };
    const prev = prevByKw.get(k.id)?.avgRank ?? null;
    return {
      keywordId: k.id,
      keyword: k.keyword,
      summary: s,
      prevAvgRank: prev,
      avgRankChange: s.avgRank != null && prev != null ? r1(s.avgRank - prev) : null,
      grid: {
        size: gridSize,
        cells: pts.map((p) => ({ row: p.row, col: p.col, rank: p.rank, status: p.status })),
      },
    };
  });

  const overall = latestDto.summary?.overall ?? {
    keywordId: "",
    keyword: "",
    points: keywords.reduce((a, k) => a + k.summary.points, 0),
    found: keywords.reduce((a, k) => a + k.summary.found, 0),
    avgRank: null,
    bestRank: null,
    top3: keywords.reduce((a, k) => a + k.summary.top3, 0),
    top10: keywords.reduce((a, k) => a + k.summary.top10, 0),
    top20: keywords.reduce((a, k) => a + k.summary.top20, 0),
  };
  const prevOverall = cmpDto?.summary?.overall?.avgRank ?? null;
  const overallChange = overall.avgRank != null && prevOverall != null ? r1(overall.avgRank - prevOverall) : null;

  // The competitors loader only looks at the newest 30 scans; if it answered for another scan, show none rather than the wrong one.
  const competitors = comp.scanId === latest.id ? comp.competitors.slice(0, MAX_COMPETITOR_ROWS) : [];

  const data: LocalSeoData = {
    location: {
      id: loc.id,
      name: loc.name,
      address: loc.address,
      category: loc.category,
      rating: loc.rating,
      votesCount: loc.votesCount,
      website: loc.website,
    },
    scan: { id: latest.id, createdAt: latest.createdAt.toISOString(), finishedAt: latest.finishedAt ? latest.finishedAt.toISOString() : null, gridSize: latest.gridSize, radiusKm: latest.radiusKm },
    compare: cmpRow && cmpKind ? { id: cmpRow.id, createdAt: cmpRow.createdAt.toISOString(), kind: cmpKind } : null,
    scansInPeriod: inPeriod.length,
    overall,
    prevOverallAvgRank: prevOverall,
    overallAvgRankChange: overallChange,
    keywords,
    competitors,
  };

  const notes: string[] = [`ใช้ผลสแกนวันที่ ${bkkDate(data.scan.createdAt)} (สแกนล่าสุดที่เสร็จในช่วงนี้ จากทั้งหมด ${inPeriod.length} ครั้ง)`];
  if (data.compare) {
    notes.push(
      data.compare.kind === "compare-period"
        ? `เทียบกับสแกนล่าสุดของช่วงเปรียบเทียบ (${period.compareLabel}) วันที่ ${bkkDate(data.compare.createdAt)}`
        : `ไม่มีสแกนในช่วงเปรียบเทียบ จึงเทียบกับสแกนแรกของช่วงนี้ วันที่ ${bkkDate(data.compare.createdAt)}`,
    );
  } else {
    notes.push("ไม่มีสแกนให้เปรียบเทียบ จึงไม่มีตัวเลขการเปลี่ยนแปลง");
  }
  notes.push("อันดับเป็นตัวเลขยิ่งน้อยยิ่งดี อันดับเฉลี่ยนับเฉพาะจุดที่ร้านติดอันดับ");
  if (comp.scanId !== latest.id) notes.push("ไม่แสดงข้อมูลคู่แข่ง เพราะสแกนนี้เก่าเกินกว่าที่หน้าคู่แข่งโหลดได้");

  // ── facts (compact, for the AI) ──
  const us = competitors.find((c) => c.isUs) ?? null;
  const facts: Record<string, unknown> = {
    location: loc.name,
    scanDate: data.scan.createdAt.slice(0, 10),
    scansInPeriod: inPeriod.length,
    compareScanDate: data.compare ? data.compare.createdAt.slice(0, 10) : null,
    compareKind: data.compare?.kind ?? null,
    note: "rank: lower number is better; avgRank counts only points where the business is listed; change = this scan minus comparison scan, negative = improved",
    gridPoints: overall.points,
    overall: {
      avgRank_lowerIsBetter: r1(overall.avgRank),
      avgRankChange_negativeIsImprovement: overallChange,
      bestRank: overall.bestRank,
      foundPoints: overall.found,
      shareTop3: share(overall.top3, overall.points),
      shareTop10: share(overall.top10, overall.points),
    },
    keywords: keywords.map((k) => ({
      keyword: k.keyword,
      avgRank_lowerIsBetter: r1(k.summary.avgRank),
      avgRankChange_negativeIsImprovement: k.avgRankChange,
      bestRank: k.summary.bestRank,
      shareTop3: share(k.summary.top3, k.summary.points),
      shareTop10: share(k.summary.top10, k.summary.points),
    })),
    rating: loc.rating,
    reviews: loc.votesCount,
    topCompetitors: competitors
      .filter((c) => !c.isUs)
      .slice(0, FACT_COMPETITORS)
      .map((c) => ({ name: c.title, avgRank_lowerIsBetter: r1(c.avgRank), shareOfPoints: r2(c.share), top3Points: c.top3, rating: c.rating, reviews: c.votesCount })),
  };
  if (us) facts.ourListing = { photos: us.totalPhotos, claimed: us.isClaimed, hasWebsite: Boolean(us.domain), hasHours: us.hasHours };

  const tables: DataTable[] = [
    {
      key: "local-seo-keywords",
      title: "อันดับ Google Maps รายคำค้น",
      columns: ["คำค้น", "อันดับเฉลี่ย", "ดีที่สุด", "ติดอันดับ (จุด)", "จุดทั้งหมด", "Top 3 (จุด)", "Top 10 (จุด)", "Top 20 (จุด)", "อันดับเฉลี่ยครั้งก่อน", "เปลี่ยนแปลง (ลบ = ดีขึ้น)"],
      rows: [
        ...keywords.map((k) => [k.keyword, r1(k.summary.avgRank), k.summary.bestRank, k.summary.found, k.summary.points, k.summary.top3, k.summary.top10, k.summary.top20, r1(k.prevAvgRank), k.avgRankChange]),
        ["ทุกคำค้นรวมกัน", r1(overall.avgRank), overall.bestRank, overall.found, overall.points, overall.top3, overall.top10, overall.top20, r1(prevOverall), overallChange],
      ],
    },
    {
      key: "local-seo-competitors",
      title: "คู่แข่งใน Google Maps",
      columns: ["ร้าน", "ร้านเรา", "อันดับเฉลี่ย", "ดีที่สุด", "ปรากฏ (จุด)", "สัดส่วนจุด", "Top 3 (จุด)", "คะแนนรีวิว", "จำนวนรีวิว", "จำนวนรูป", "หมวดหมู่", "เว็บไซต์"],
      rows: competitors.map((c) => [c.title, c.isUs ? "ใช่" : "", r1(c.avgRank), c.bestRank, c.appearances, r2(c.share), c.top3, c.rating, c.votesCount, c.totalPhotos, c.category, c.domain]),
    },
  ];

  return { source: "local-seo", target, period, empty: false, data, facts, tables, notes };
}
