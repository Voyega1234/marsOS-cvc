/**
 * Local SEO — constants. Pure: safe to import from client components.
 * Prices were measured against the real DataForSEO account on 2026-12-09 (docs samples show other numbers).
 */

export const LS_SCHEMA = "plans_seo_pipeline";

/** USD per call. */
export const LS_COST = {
  /** POST /serp/google/maps/live/advanced — one grid point, answer in the same request. */
  mapsLive: 0.002,
  /** POST /serp/google/maps/task_post — one grid point, standard queue. */
  mapsQueuePost: 0.0006,
  /** GET /serp/google/maps/task_get/advanced/<id> — the response shows cost 0.0006; whether that is a second charge is not confirmed. */
  mapsQueueGet: 0.0006,
  /** Finding a business by name = one live Maps call. */
  placeSearch: 0.002,
  /** POST /business_data/google/reviews/task_post with depth 20. Reading the result is free. */
  reviews: 0.0015,
  /** One AI analysis call. An estimate (the real cost depends on the model and the data sent), kept on the safe side. */
  analysis: 0.05,
} as const;

/**
 * true = the ledger and the estimates also count the cost shown on a Maps task_get response (worst case, 0.0012 per point).
 * Set to false once the DataForSEO account balance shows that reading a queued result is free.
 */
export const QUEUE_GET_BILLED = true;

export const GRID_SIZES = [5, 7, 9, 11, 13, 15] as const;
export const RADIUS_OPTIONS_KM = [1, 2, 3, 5, 10] as const;
export const DEFAULT_GRID_SIZE = 9;
export const DEFAULT_RADIUS_KM = 2;
/** Map zoom sent with every point. Fixed so scans stay comparable week to week. */
export const SCAN_ZOOM = 15;
export const REVIEWS_DEPTH = 20;
export const DEFAULT_BUDGET_THB = 700;
/** Weekly scans start at this hour, Bangkok time. */
export const WEEKLY_HOUR_BKK = 6;

export const LS_LIMITS = {
  maxKeywords: 5,
  keywordMaxLength: 80,
  /** Results asked per point. Maps often returns fewer (37–81 seen). */
  depth: 100,
  /** Competitors kept per point. */
  topKept: 20,
  /** task_post accepts up to 100 tasks per request. */
  postBatch: 100,
  fetchBatch: 40,
  fetchConcurrency: 8,
  liveBatch: 8,
  liveConcurrency: 8,
  maxAttempts: 3,
  /** A step stops starting new work after this long. */
  stepBudgetMs: 25_000,
  /** Queue results took about two minutes in the test; do not ask before this. */
  fetchFirstDelayMs: 45_000,
  fetchRetryMs: 20_000,
  /** A posted task with no result after this long is marked failed. */
  postedTimeoutMs: 30 * 60_000,
  /** A point stuck RUNNING this long (worker died) goes back to PENDING. */
  runningReclaimMs: 3 * 60_000,
  /** Places for a review pull in one request. */
  reviewPlacesMax: 6,
} as const;

/** USD for one grid point in the given mode, as the ledger will count it. */
export function pointCostUsd(mode: "queue" | "live"): number {
  if (mode === "live") return LS_COST.mapsLive;
  return LS_COST.mapsQueuePost + (QUEUE_GET_BILLED ? LS_COST.mapsQueueGet : 0);
}

/** How many grid points a size keeps after the circle cut (5 → 13 … 15 → 149). */
export function gridPointCount(size: number): number {
  const k = (size - 1) / 2;
  let n = 0;
  for (let i = -k; i <= k; i++) for (let j = -k; j <= k; j++) if (i * i + j * j <= k * k + 1e-9) n++;
  return n;
}

/** Cost estimate for one scan. */
export function estimateScanUsd(gridSize: number, keywords: number, mode: "queue" | "live"): { points: number; costUsd: number } {
  const points = gridPointCount(gridSize) * Math.max(0, keywords);
  return { points, costUsd: Math.round(points * pointCostUsd(mode) * 1e6) / 1e6 };
}

/** Rank bands used for colours and the summary counts. */
export type RankBand = "top3" | "top10" | "top20" | "out";
export function rankBand(rank: number | null | undefined): RankBand {
  if (rank == null) return "out";
  if (rank <= 3) return "top3";
  if (rank <= 10) return "top10";
  if (rank <= 20) return "top20";
  return "out";
}
