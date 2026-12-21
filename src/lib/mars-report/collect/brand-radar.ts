/**
 * Mars Report source: Brand Radar. Server only.
 *
 * Same query layer as the Brand Radar report page (buildAnswerFeed), read for the report period and again for the
 * comparison period. Reading never starts a scan and never calls an AI model.
 */
import type { CollectCtx, DataTable, ReportPeriod, SourceResult, SourceTarget } from "@/lib/mars-report/types";
import { isMissingTable, loadOwnedProject, type RadarCtx } from "@/lib/brand-radar/server";
import { buildAnswerFeed, buildProjectOptions, parseFilters } from "@/lib/brand-radar/queries";
import type { AnswerFeedDTO } from "@/lib/brand-radar/types";

export interface BrandRadarData {
  brand: { id: string; name: string; logo?: string; favicon?: string };
  feed: AnswerFeedDTO;
}

const LATEST_ANSWERS = 8;
const MAX_ROWS = 200;
/** fraction to a percentage with one decimal */
const pct = (x: number | null | undefined) => (x == null ? null : Math.round(x * 1000) / 10);
const round1 = (x: number | null | undefined) => (x == null ? null : Math.round(x * 10) / 10);
const points = (a: number | null, b: number | null) => (a == null || b == null ? null : Math.round((a - b) * 10) / 10);

export async function listBrandRadarTargets(orgId: string): Promise<SourceTarget[]> {
  if (!orgId) return [];
  try {
    const rows = await buildProjectOptions(orgId);
    return rows
      .filter((r) => r.hasProfile)
      .map((r) => ({
        id: r.id,
        name: r.name,
        ...(r.clientName && r.clientName !== r.name ? { sub: r.clientName } : {}),
        ...(r.website ? { domain: r.website } : {}),
      }));
  } catch (e) {
    if (isMissingTable(e)) return [];
    throw e;
  }
}

export async function collectBrandRadar(
  ctx: CollectCtx,
  targetId: string,
  period: ReportPeriod,
): Promise<SourceResult<BrandRadarData> | null> {
  const project = await loadOwnedProject(ctx.orgId, targetId);
  if (!project) return null;
  const radar: RadarCtx = { orgId: ctx.orgId, userId: ctx.userId, role: ctx.role, project };
  const filters = (from: string, to: string) => parseFilters(new URLSearchParams({ from, to }));

  const [feed, before, options] = await Promise.all([
    buildAnswerFeed(radar, filters(period.from, period.to), { mention: "all", q: "", page: 1, pageSize: LATEST_ANSWERS }),
    buildAnswerFeed(radar, filters(period.compareFrom, period.compareTo), { mention: "all", q: "", page: 1, pageSize: 1 }),
    buildProjectOptions(ctx.orgId),
  ]);

  const opt = options.find((o) => o.id === project.id);
  const name = feed.brandName || project.name;
  const target: SourceTarget = { id: project.id, name: project.name, ...(project.website ? { domain: project.website } : {}) };
  const empty = (emptyReason: string): SourceResult<BrandRadarData> => ({
    source: "brand-radar", target, period, empty: true, emptyReason, data: null, facts: {}, tables: [], notes: [],
  });
  if (!feed.configured) return empty("แบรนด์นี้ยังไม่ได้ตั้งค่าใน Brand Radar");
  if (!feed.hasData || feed.totals.asked === 0) return empty(`ไม่มีผลสแกน Brand Radar ในช่วง ${period.label}`);

  const t = feed.totals;
  const p = before.hasData && before.totals.asked > 0 ? before.totals : null;
  const brandRow = feed.entities.find((e) => e.entityType === "brand");
  const own = feed.insight.entities.find((e) => e.entityType === "brand");
  const competitors = feed.entities.filter((e) => e.entityType !== "brand");
  const rank = [...feed.entities].sort((a, b) => b.mentions - a.mentions).findIndex((e) => e.entityType === "brand") + 1;

  const facts: Record<string, unknown> = {
    brand: name,
    period: { from: period.from, to: period.to },
    comparePeriod: { from: period.compareFrom, to: period.compareTo, hasData: !!p },
    totals: {
      aiAnswers: t.asked,
      answersNamingBrand: t.mentioned,
      mentionRatePct: pct(t.mentionRate),
      answersLinkingOwnSite: t.ownedCited,
      citationRatePct: pct(t.citationRate),
      visibilityPct: pct(t.appearRate),
      answersRecommendingBrand: t.recommended,
      avgPositionLowerIsBetter: round1(t.avgPosition),
      prompts: t.prompts,
      promptsNamingBrand: t.promptsMentioned,
    },
    previousTotals: p
      ? {
          aiAnswers: p.asked,
          answersNamingBrand: p.mentioned,
          mentionRatePct: pct(p.mentionRate),
          citationRatePct: pct(p.citationRate),
          visibilityPct: pct(p.appearRate),
          avgPositionLowerIsBetter: round1(p.avgPosition),
        }
      : null,
    changeInPercentagePoints: p
      ? {
          mentionRate: points(pct(t.mentionRate), pct(p.mentionRate)),
          citationRate: points(pct(t.citationRate), pct(p.citationRate)),
          visibility: points(pct(t.appearRate), pct(p.appearRate)),
        }
      : null,
    brandRankByMentions: rank > 0 ? { rank, of: feed.entities.length } : null,
    competitors: competitors.slice(0, 8).map((c) => ({ name: c.name, mentions: c.mentions, mentionRatePct: pct(c.mentionRate) })),
    aiPlatforms: feed.byProvider.map((x) => ({
      platform: x.label, answers: x.asked, namingBrand: x.mentioned, mentionRatePct: pct(x.mentionRate), linkingOwnSite: x.ownedCited,
    })),
    topCitedSites: feed.sources.slice(0, 10).map((s) => ({ domain: s.domain, owner: s.ownerType, answers: s.answers, sharePct: pct(s.rate) })),
    // What the cards show: only what AI says about this brand. The totals of the scan also hold what it says about competitors
    reasonsAiGives: own ? { basedOnAnswersAboutBrand: own.answers, reasons: own.factors.slice(0, 8).map((f) => ({ reason: f.label, answers: f.answers, positive: f.positive, neutral: f.neutral, negative: f.negative })) } : null,
    tonesOfAnswers: own ? { basedOnAnswersAboutBrand: own.answers, ...own.tones } : null,
    aiSearchTopics: feed.insight.queryGroups.slice(0, 8).map((q) => ({ topic: q.group, searches: q.searches, answers: q.answers })),
  };
  if (brandRow) (facts.totals as Record<string, unknown>).timesNamedInText = brandRow.occurrences;
  // Scan Progress and Scorecard are slides of their own, so the AI needs their numbers too
  if (feed.scans?.length) {
    facts.scanProgress = feed.scans.slice(-8).map((s) => ({
      round: s.label, answers: s.asked, namingBrand: s.mentioned, mentionRatePct: pct(s.mentionRate), citationRatePct: pct(s.citationRate), visibilityPct: pct(s.appearRate),
    }));
  }
  const sc = feed.scorecard;
  if (sc) {
    const month = (m: NonNullable<typeof sc.months.current>) => ({ month: m.month, answers: m.asked, mentionRatePct: pct(m.mentionRate), citationRatePct: pct(m.citationRate), visibilityPct: pct(m.appearRate), avgPositionLowerIsBetter: round1(m.avgPosition) });
    facts.scorecard = {
      grades: sc.grades.map((g) => ({
        metric: g.metric === "mention" ? "การกล่าวถึง" : g.metric === "citation" ? "การอ้างอิงเว็บเรา" : "ลำดับในคำตอบ",
        ours: g.metric === "position" ? round1(g.value) : pct(g.value),
        bestCompetitor: g.bestCompetitor ? { name: g.bestCompetitor.name, value: g.metric === "position" ? round1(g.bestCompetitor.value) : pct(g.bestCompetitor.value) } : null,
        grade: g.grade === "good" ? "ดี" : g.grade === "fair" ? "พอใช้" : g.grade === "poor" ? "ต้องปรับปรุง" : "ยังตัดเกรดไม่ได้",
        rank: g.rank, outOf: g.outOf,
      })),
      thisMonth: sc.months.current ? month(sc.months.current) : null,
      lastMonth: sc.months.previous ? month(sc.months.previous) : null,
    };
  }

  const tables: DataTable[] = [
    {
      key: "brand-radar-entities",
      title: "Brand Radar: แบรนด์เทียบคู่แข่ง",
      columns: ["ชื่อ", "ประเภท", "คำตอบที่กล่าวถึง", "อัตราการกล่าวถึง (%)", "คำตอบที่แนะนำ", "คำตอบที่อ้างอิงเว็บ", "อันดับเฉลี่ยในคำตอบ"],
      rows: feed.entities.slice(0, MAX_ROWS).map((e) => [
        e.name, e.entityType === "brand" ? "แบรนด์ของเรา" : "คู่แข่ง", e.mentions, pct(e.mentionRate), e.recommended, e.cited, round1(e.avgPosition),
      ]),
    },
    {
      key: "brand-radar-platforms",
      title: "Brand Radar: แยกตาม AI",
      columns: ["AI", "คำตอบทั้งหมด", "กล่าวถึงแบรนด์", "อัตราการกล่าวถึง (%)", "อ้างอิงเว็บเรา"],
      rows: feed.byProvider.map((x) => [x.label, x.asked, x.mentioned, pct(x.mentionRate), x.ownedCited]),
    },
    {
      key: "brand-radar-sources",
      title: "Brand Radar: เว็บที่ AI อ้างอิง",
      columns: ["โดเมน", "คำตอบที่อ้างอิง", "สัดส่วน (%)", "คู่แข่ง"],
      rows: feed.sources.slice(0, MAX_ROWS).map((s) => [s.domain, s.answers, pct(s.rate), s.competitorName ?? ""]),
    },
  ];
  const scans = feed.scans ?? [];
  if (scans.length) {
    tables.push({
      key: "brand-radar-scans",
      title: "Brand Radar: ผลแต่ละรอบสแกน",
      columns: ["รอบสแกน", "คำตอบทั้งหมด", "กล่าวถึงแบรนด์", "อัตราการกล่าวถึง (%)", "อัตราอ้างอิงเว็บเรา (%)", "Visibility (%)"],
      rows: scans.slice(-MAX_ROWS).map((s) => [s.label, s.asked, s.mentioned, pct(s.mentionRate), pct(s.citationRate), pct(s.appearRate)]),
    });
  }

  const notes: string[] = [];
  notes.push(p ? `เทียบกับ ${period.compareLabel}` : `ไม่มีผลสแกนในช่วง ${period.compareLabel} จึงไม่มีตัวเลขเปรียบเทียบ`);
  if (scans.some((s) => s.sameSetAsPrevious === false)) {
    notes.push("บางรอบสแกนใช้ชุดคำถามหรือ AI ไม่เท่ากับรอบก่อนหน้า ตัวเลขที่ขยับอาจมาจากชุดคำถามที่เปลี่ยน");
  }

  return {
    source: "brand-radar", target, period, empty: false,
    data: {
      brand: { id: project.id, name, ...(opt?.logo ? { logo: opt.logo } : {}), ...(opt?.favicon ? { favicon: opt.favicon } : {}) },
      feed,
    },
    facts, tables, notes,
  };
}
