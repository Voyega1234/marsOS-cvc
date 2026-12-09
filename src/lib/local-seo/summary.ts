/**
 * Local SEO — pure maths over scan points: per-keyword summary and the competitor table. No imports from the server.
 */
import { LS_LIMITS } from "./config";
import type { MapsItem } from "./dfs-maps";
import type { KeywordSummary, ScanSummary } from "./types";

/** [placeId, rank] pairs of the first places at one point, stored in ls_scan_points.top. */
export type TopPairs = Array<[string, number]>;

export function topPairs(items: MapsItem[], keep: number = LS_LIMITS.topKept): TopPairs {
  const out: TopPairs = [];
  for (const i of items) {
    if (!i.placeId || i.rank > keep) continue;
    out.push([i.placeId, i.rank]);
  }
  return out;
}

/** Reads the JSON column back; anything malformed is dropped. */
export function readTopPairs(raw: unknown): TopPairs {
  if (!Array.isArray(raw)) return [];
  const out: TopPairs = [];
  for (const p of raw) {
    if (Array.isArray(p) && typeof p[0] === "string" && typeof p[1] === "number") out.push([p[0], p[1]]);
  }
  return out;
}

export interface SummaryPoint {
  keywordId: string;
  keyword: string;
  /** null = the business is not in the list at this point. */
  rank: number | null;
}

function summarizeGroup(keywordId: string, keyword: string, ranks: Array<number | null>): KeywordSummary {
  const found = ranks.filter((r): r is number => r != null);
  const sum = found.reduce((a, b) => a + b, 0);
  return {
    keywordId,
    keyword,
    points: ranks.length,
    found: found.length,
    avgRank: found.length ? Math.round((sum / found.length) * 10) / 10 : null,
    bestRank: found.length ? Math.min(...found) : null,
    top3: found.filter((r) => r <= 3).length,
    top10: found.filter((r) => r <= 10).length,
    top20: found.filter((r) => r <= 20).length,
  };
}

/** Summary of the points that returned a result (status DONE). Keyword order follows first appearance. */
export function summarizeScan(points: SummaryPoint[]): ScanSummary {
  const groups = new Map<string, { keyword: string; ranks: Array<number | null> }>();
  for (const p of points) {
    const g = groups.get(p.keywordId) ?? { keyword: p.keyword, ranks: [] };
    g.ranks.push(p.rank);
    groups.set(p.keywordId, g);
  }
  return {
    keywords: Array.from(groups.entries()).map(([id, g]) => summarizeGroup(id, g.keyword, g.ranks)),
    overall: summarizeGroup("", "", points.map((p) => p.rank)),
  };
}

export interface CompetitorStat {
  placeId: string;
  appearances: number;
  share: number;
  avgRank: number | null;
  bestRank: number | null;
  top3: number;
  score: number;
}

/**
 * Ranks every place seen in the top 20 of the given points.
 * score = sum of (21 − rank): a place that is first at every point gets 20 per point.
 * Sorted strongest first.
 */
export function aggregateCompetitors(tops: TopPairs[]): CompetitorStat[] {
  const acc = new Map<string, { n: number; sum: number; best: number; top3: number; score: number }>();
  for (const top of tops) {
    const seen = new Set<string>();
    for (const [placeId, rank] of top) {
      if (seen.has(placeId) || rank < 1 || rank > LS_LIMITS.topKept) continue;
      seen.add(placeId);
      const a = acc.get(placeId) ?? { n: 0, sum: 0, best: Infinity, top3: 0, score: 0 };
      a.n += 1;
      a.sum += rank;
      a.best = Math.min(a.best, rank);
      if (rank <= 3) a.top3 += 1;
      a.score += LS_LIMITS.topKept + 1 - rank;
      acc.set(placeId, a);
    }
  }
  const total = tops.length;
  return Array.from(acc.entries())
    .map(([placeId, a]) => ({
      placeId,
      appearances: a.n,
      share: total ? a.n / total : 0,
      avgRank: a.n ? Math.round((a.sum / a.n) * 10) / 10 : null,
      bestRank: a.n ? a.best : null,
      top3: a.top3,
      score: a.score,
    }))
    .sort((x, y) => y.score - x.score || x.placeId.localeCompare(y.placeId));
}
