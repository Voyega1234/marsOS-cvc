/**
 * Mars Report — the slides of a report. Safe to import from the browser (no server code here).
 *
 * A report is a deck: every source is cut into blocks, one block = one existing card (or a few that belong together)
 * of that module's own UI, shown as its own slide with its own short write-up. This file is the one place that knows
 * which blocks a source has, what the AI is told about each block, and when a block has nothing to show.
 */
import type { SourceId, SourceResult } from "@/lib/mars-report/types";
import type { BrandRadarData } from "@/lib/mars-report/collect/brand-radar";
import type { GscData } from "@/lib/mars-report/collect/gsc";
import type { ArticlesData } from "@/lib/mars-report/collect/articles";
import type { BacklinksData } from "@/lib/mars-report/collect/backlinks";
import type { WebsiteMonitorData } from "@/lib/mars-report/collect/website-monitor";
import type { LocalSeoData } from "@/lib/mars-report/collect/local-seo";
import type { LineTrackingData } from "@/lib/mars-report/collect/line-tracking";

/**
 * side    = write-up on the left, the card on the right (a card that fits half a slide)
 * stacked = write-up on top, the card full width below (wide tables and charts)
 */
export type SlideLayout = "side" | "stacked";

export interface BlockDef {
  /** "<source>.<local>", used as the key of the AI text, of the picture and of `data-snapshot` */
  id: string;
  source: SourceId;
  title: string;
  layout: SlideLayout;
  /** keys of `SourceResult.facts` this block is about: the AI is told to write the block from these only */
  facts: string[];
  /** false = the picture speaks for itself and the AI writes nothing for it */
  written?: boolean;
  /** does the source result have anything to show for this block? Empty cards are skipped. */
  has: (r: SourceResult<never>) => boolean;
}

/** Narrow a result to the data of its source, once, in one place */
function def<T>(
  source: SourceId, local: string, title: string, layout: SlideLayout, facts: string[],
  has: (d: T, r: SourceResult<T>) => boolean, written = true,
): BlockDef {
  return {
    id: `${source}.${local}`, source, title, layout, facts, written,
    has: (r) => {
      const typed = r as unknown as SourceResult<T>;
      return !typed.empty && !!typed.data && has(typed.data, typed);
    },
  };
}

const rows = (n: number | undefined) => (n ?? 0) > 0;

const BRAND_RADAR: BlockDef[] = [
  def<BrandRadarData>("brand-radar", "overview", "ภาพรวม Brand Radar", "stacked", ["totals", "previousTotals", "changeInPercentagePoints", "brandRankByMentions"], () => true),
  def<BrandRadarData>("brand-radar", "sentiment-card", "Brand Sentiment และการกล่าวถึง", "stacked", ["totals", "tonesOfAnswers"], () => true),
  def<BrandRadarData>("brand-radar", "scan-progress", "Scan Progress รอบสแกน", "stacked", ["scanProgress"], (d) => rows(d.feed.scans?.length)),
  def<BrandRadarData>("brand-radar", "answers", "คำตอบเป็นแบบไหน", "side", ["aiPlatforms", "totals"], (d) => rows(d.feed.totals.asked)),
  def<BrandRadarData>("brand-radar", "query-groups", "Search Query Groups", "side", ["aiSearchTopics"], (d) => d.feed.insight.available && rows(d.feed.insight.queryGroups.length)),
  def<BrandRadarData>("brand-radar", "competitors", "Top Competitors", "stacked", ["competitors", "brandRankByMentions"], (d) => d.feed.entities.length > 1),
  def<BrandRadarData>("brand-radar", "sources", "เว็บที่ AI อ้างอิง", "side", ["topCitedSites"], (d) => rows(d.feed.sources.length)),
  def<BrandRadarData>("brand-radar", "sentiment", "Brand Sentiment: AI มองแบรนด์ยังไง", "stacked", ["tonesOfAnswers", "reasonsAiGives"], (d) => d.feed.insight.available && rows(d.feed.insight.analyzed)),
  def<BrandRadarData>("brand-radar", "latest", "คำตอบล่าสุดของ AI", "stacked", [], (d) => rows(d.feed.items.length), false),
  def<BrandRadarData>("brand-radar", "scorecard", "Scorecard เทียบคู่แข่ง", "stacked", ["scorecard"], (d) => !!d.feed.scorecard),
];

const GSC: BlockDef[] = [
  def<GscData>("gsc", "kpi-trend", "ผลรวมและแนวโน้ม Search Console", "stacked", ["totals", "previousTotals", "changePct"], () => true),
  def<GscData>("gsc", "buckets", "คำค้นหาแยกตามช่วงอันดับ", "side", ["positionBuckets"], (d) => d.positionBuckets.current.some((b) => b.count > 0)),
  def<GscData>("gsc", "queries", "คำค้นหา", "stacked", ["topQueries", "queriesGainingClicks", "queriesLosingClicks"], (d) => rows(d.queries.length)),
  def<GscData>("gsc", "pages", "หน้าเว็บ", "stacked", ["topPages"], (d) => rows(d.pages.length)),
  def<GscData>("gsc", "articles", "บทความที่อัปโหลด", "stacked", ["uploadedArticles"], (d) => rows(d.uploadedArticles.length)),
  def<GscData>("gsc", "striking", "Striking Distance", "stacked", ["queriesNearPageOne"], (d) => rows(d.strikingDistance.length)),
  def<GscData>("gsc", "low-ctr", "CTR ต่ำกว่าที่ควร", "stacked", ["queriesWithLowCtr"], (d) => rows(d.lowCtr.length)),
  def<GscData>("gsc", "cannibalization", "Cannibalization", "stacked", ["queriesWithCompetingPages"], (d) => rows(d.cannibalization.length)),
  def<GscData>("gsc", "devices-countries", "อุปกรณ์และประเทศ", "stacked", ["devices", "topCountries"], (d) => rows(d.devices.length) || rows(d.countries.length)),
];

const ARTICLES: BlockDef[] = [
  def<ArticlesData>("articles", "kpi", "จำนวนบทความ", "stacked", ["totals", "previousTotals", "changePct", "articlesWithoutPublishingDay"], () => true),
  def<ArticlesData>("articles", "charts", "บทความรายวันและสถานะ", "stacked", ["byStatus", "bySystem"], (d) => rows(d.byDay.length) || rows(d.byStatus.length)),
  def<ArticlesData>("articles", "table", "รายการบทความ", "stacked", ["latestArticles"], (d) => rows(d.articles.length)),
];

const BACKLINKS: BlockDef[] = [
  def<BacklinksData>("backlinks", "kpi", "ภาพรวม Backlink", "stacked", ["totals", "previousTotals", "changePct"], () => true),
  def<BacklinksData>("backlinks", "spend", "ค่าใช้จ่ายและสถานะคำขอ", "stacked", ["months", "requestStatuses"], (d) => rows(d.byMonth.length) || rows(d.byStatus.length)),
  def<BacklinksData>("backlinks", "vendors", "เว็บที่ใช้จ่ายสูงสุด", "stacked", ["topSitesBySpend"], (d) => rows(d.byVendor.length)),
];

const WEBSITE_MONITOR: BlockDef[] = [
  def<WebsiteMonitorData>("website-monitor", "kpi", "สถานะและ Uptime", "stacked", ["status", "uptimePct", "downtimeMin", "incidents", "avgMs", "previous", "change"], () => true),
  def<WebsiteMonitorData>("website-monitor", "response", "Response time", "stacked", ["avgMs", "minMs", "maxMs", "daysWithoutData"], (d) => d.daily.filter((x) => x.avgMs !== null).length > 1 /* one day draws no line; its average is on the uptime card */),
  def<WebsiteMonitorData>("website-monitor", "incidents", "Incidents", "stacked", ["incidents", "longestIncidents"], (d) => rows(d.incidents.length)),
];

const LOCAL_SEO: BlockDef[] = [
  def<LocalSeoData>("local-seo", "summary", "สรุปผลสแกน Local SEO", "side", ["overall", "rating", "reviews", "compareScanDate"], () => true),
  def<LocalSeoData>("local-seo", "grids", "ตารางอันดับบน Google Maps", "stacked", ["keywords", "gridPoints"], (d) => rows(d.keywords.length)),
  def<LocalSeoData>("local-seo", "gap", "เทียบคู่แข่งใน Maps", "stacked", ["topCompetitors"], (d) => rows(d.competitors.length)),
];

const LINE_TRACKING: BlockDef[] = [
  def<LineTrackingData>("line-tracking", "performance", "ผลงานช่วงนี้เทียบช่วงก่อน", "stacked", ["totals", "previousTotals", "changePct"], () => true),
  def<LineTrackingData>("line-tracking", "daily", "Lead รายวัน", "stacked", ["bestDay", "worstDay"], (d) => rows(d.daily.points.length)),
  def<LineTrackingData>("line-tracking", "donuts", "Lead แยกตามช่องทางและสถานะ", "stacked", ["topChannels", "leadStatuses"], (d) => rows(d.channels.length) || rows(d.statuses.length)),
  def<LineTrackingData>("line-tracking", "channels", "ตารางช่องทาง", "stacked", ["topChannels"], (d) => rows(d.channels.length)),
];

export const BLOCKS: Record<SourceId, BlockDef[]> = {
  "brand-radar": BRAND_RADAR,
  gsc: GSC,
  articles: ARTICLES,
  backlinks: BACKLINKS,
  "website-monitor": WEBSITE_MONITOR,
  "local-seo": LOCAL_SEO,
  "line-tracking": LINE_TRACKING,
};

const BY_ID = new Map<string, BlockDef>(Object.values(BLOCKS).flat().map((b) => [b.id, b]));

export function blockById(id: string): BlockDef | undefined {
  return BY_ID.get(id);
}

/** Every block id of a source, in slide order, whether or not it has data */
export function blockIds(source: SourceId): string[] {
  return BLOCKS[source].map((b) => b.id);
}

/** The blocks a result actually shows: empty cards are skipped, an empty source has none */
export function blocksOf(result: SourceResult<unknown>): BlockDef[] {
  if (result.empty || !result.data) return [];
  return BLOCKS[result.source].filter((b) => b.has(result as unknown as SourceResult<never>));
}

/** The blocks of a source the AI is asked to write about */
export function writtenBlocksOf(result: SourceResult<unknown>): BlockDef[] {
  return blocksOf(result).filter((b) => b.written !== false);
}

/** "brand-radar.sentiment" -> local part */
export function localId(id: string): string {
  const i = id.indexOf(".");
  return i < 0 ? id : id.slice(i + 1);
}
