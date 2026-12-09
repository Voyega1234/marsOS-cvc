/**
 * Local SEO — the JSON contract between the API routes and the pages. Pure types: safe to import anywhere.
 * Dates are ISO strings. Money is USD (the pages show baht with @/lib/ai-cost-format).
 */

export type ScanMode = "queue" | "live";
export type ScanTrigger = "manual" | "weekly";
export type ScanStatus = "RUNNING" | "DONE" | "FAILED" | "CANCELLED";
export type PointStatus = "PENDING" | "RUNNING" | "POSTED" | "DONE" | "FAILED" | "SKIPPED";
export type LsSchedule = "manual" | "weekly";

/** Result of one keyword in one scan. Ranks beyond 20 count as found but in no Top band. */
export interface KeywordSummary {
  keywordId: string;
  keyword: string;
  /** Points that returned a result. */
  points: number;
  /** Points where the business is in the list. */
  found: number;
  /** Average rank over the points where it is in the list; null when found is 0. */
  avgRank: number | null;
  bestRank: number | null;
  top3: number;
  top10: number;
  top20: number;
}

export interface ScanSummary {
  keywords: KeywordSummary[];
  /** All keywords together. keywordId and keyword are "". */
  overall: KeywordSummary;
}

export interface KeywordDTO {
  id: string;
  keyword: string;
  active: boolean;
}

export interface ScanListItemDTO {
  id: string;
  status: ScanStatus;
  mode: ScanMode;
  trigger: ScanTrigger;
  gridSize: number;
  radiusKm: number;
  pointsTotal: number;
  pointsDone: number;
  pointsFailed: number;
  costUsd: number;
  estimatedCostUsd: number;
  summary: ScanSummary | null;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
}

export interface LocationDTO {
  id: string;
  name: string;
  placeId: string;
  cid: string | null;
  address: string | null;
  lat: number;
  lng: number;
  category: string | null;
  rating: number | null;
  votesCount: number | null;
  phone: string | null;
  website: string | null;
  gridSize: number;
  radiusKm: number;
  language: string;
  schedule: LsSchedule;
  /** 0 = Sunday … 6 = Saturday, Bangkok time. Used when schedule is "weekly". */
  scheduleDay: number;
  nextRunAt: string | null;
  lastScanAt: string | null;
  createdAt: string;
  keywords: KeywordDTO[];
}

/** GET /api/local-seo/locations — one row per shop with its newest scans. */
export interface LocationListItemDTO extends LocationDTO {
  /** A scan that is running now, if any. */
  runningScanId: string | null;
  /** Newest finished scan. */
  lastScan: ScanListItemDTO | null;
  /** The finished scan before it, for the change arrows. */
  prevScan: ScanListItemDTO | null;
  /** Overall average rank of the last (up to 8) finished scans, oldest first. null where no point ranked. */
  trend: Array<number | null>;
}

export interface BudgetDTO {
  budgetUsd: number;
  usedUsd: number;
  remainingUsd: number;
  /** usedUsd / budgetUsd, 0 when the budget is 0. */
  usedShare: number;
}

export interface LocationsResponse {
  locations: LocationListItemDTO[];
  budget: BudgetDTO;
  /** false = DATAFORSEO_LOGIN / DATAFORSEO_PASSWORD are not set on this server. */
  providerReady: boolean;
}

/** GET /api/local-seo/locations/[id] */
export interface LocationDetailResponse {
  location: LocationDTO;
  /** Newest first, up to 30. */
  scans: ScanListItemDTO[];
  runningScanId: string | null;
  budget: BudgetDTO;
  providerReady: boolean;
}

/** POST /api/local-seo/locations */
export interface CreateLocationBody {
  place: PlaceCandidateDTO;
  keywords: string[];
  gridSize?: number;
  radiusKm?: number;
}

/** PATCH /api/local-seo/locations/[id] — every field optional. keywords replaces the active list. */
export interface UpdateLocationBody {
  name?: string;
  gridSize?: number;
  radiusKm?: number;
  schedule?: LsSchedule;
  scheduleDay?: number;
  keywords?: string[];
}

/** POST /api/local-seo/places/search { query, near? } */
export interface PlaceCandidateDTO {
  placeId: string;
  cid: string | null;
  title: string;
  address: string | null;
  lat: number;
  lng: number;
  category: string | null;
  rating: number | null;
  votesCount: number | null;
  phone: string | null;
  domain: string | null;
  url: string | null;
}
export interface PlaceSearchResponse {
  candidates: PlaceCandidateDTO[];
  costUsd: number;
}

/** POST /api/local-seo/scans { locationId, mode } → { scan } ; POST /scans/[id]/step and /cancel → ScanProgressDTO */
export interface ScanProgressDTO {
  scanId: string;
  status: ScanStatus;
  mode: ScanMode;
  pointsTotal: number;
  pointsDone: number;
  pointsFailed: number;
  /** Queue mode: sent to DataForSEO, result not read yet. */
  pointsPosted: number;
  pointsPending: number;
  costUsd: number;
  error: string | null;
  /** true once the scan left RUNNING. */
  finished: boolean;
  /** How long the page should wait before the next step call. */
  waitMs: number;
}

export interface ScanPointDTO {
  id: number;
  keywordId: string;
  idx: number;
  row: number;
  col: number;
  lat: number;
  lng: number;
  status: PointStatus;
  /** null = not in the list at this point (or the point has no result yet). */
  rank: number | null;
  resultsCount: number | null;
  /** The first three places at this point, in rank order. */
  top3: string[];
}

/** GET /api/local-seo/scans/[id] */
export interface ScanDetailResponse {
  scan: ScanListItemDTO & { locationId: string; placeId: string; centerLat: number; centerLng: number };
  keywords: Array<{ id: string; keyword: string }>;
  points: ScanPointDTO[];
  /** Titles for the place ids used in top3. */
  placeTitles: Record<string, string>;
}

export interface CompetitorDTO {
  placeId: string;
  title: string;
  isUs: boolean;
  /** Points where the place is in the top 20. */
  appearances: number;
  /** appearances / points with a result. */
  share: number;
  avgRank: number | null;
  bestRank: number | null;
  top3: number;
  /** Sum over points of (21 − rank): the sort key, higher is stronger. */
  score: number;
  category: string | null;
  additionalCategories: string[];
  rating: number | null;
  votesCount: number | null;
  totalPhotos: number | null;
  isClaimed: boolean | null;
  domain: string | null;
  phone: string | null;
  hasHours: boolean;
  address: string | null;
  lat: number | null;
  lng: number | null;
  url: string | null;
  reviewsStatus: "NONE" | "PENDING" | "DONE" | "FAILED";
  reviewsFetchedAt: string | null;
}

/** GET /api/local-seo/competitors?locationId=&scanId=&keywordId= */
export interface CompetitorsResponse {
  location: LocationDTO;
  /** Finished scans to pick from, newest first. */
  scans: ScanListItemDTO[];
  scanId: string | null;
  keywordId: string | null;
  /** Points with a result in the chosen scan and keyword. */
  points: number;
  /** Our own row first (even when it never ranked), then the others by score, up to 30. */
  competitors: CompetitorDTO[];
}

export interface TopicSentimentDTO {
  /** As Google names it, e.g. "อาหาร", "บริการ", "บรรยากาศ". */
  topic: string;
  count: number;
  /** Average 1–5. */
  avg: number;
}

export interface ReviewDTO {
  reviewId: string;
  rating: number | null;
  text: string | null;
  language: string | null;
  reviewedAt: string | null;
  ownerAnswer: string | null;
}

export interface PlaceReviewsDTO {
  placeId: string;
  title: string;
  isUs: boolean;
  status: "NONE" | "PENDING" | "DONE" | "FAILED";
  error: string | null;
  fetchedAt: string | null;
  /** All reviews on Google. */
  reviewsTotal: number | null;
  /** Reviews stored here (the newest ones). */
  stored: number;
  avgRating: number | null;
  /** Share of stored reviews the owner answered, 0–1. */
  ownerReplyRate: number | null;
  /** Stored reviews from the last 90 days. */
  recent90d: number;
  topics: TopicSentimentDTO[];
  /** Newest first, up to 8. */
  samples: ReviewDTO[];
}

/** GET /api/local-seo/reviews?locationId=&placeIds=a,b,c ; POST /api/local-seo/reviews { locationId, placeIds } ; POST /api/local-seo/reviews/poll { locationId } */
export interface ReviewsResponse {
  places: PlaceReviewsDTO[];
  /** Places still waiting for DataForSEO. */
  pending: number;
  /** POST only: what this request cost. */
  costUsd?: number;
}

export interface AnalysisResult {
  /** Two or three sentences, Thai. */
  summary: string;
  /** Why the leading competitors rank. */
  competitorStrengths: Array<{ title: string; detail: string; who: string[] }>;
  /** What our business lacks next to them. */
  gaps: Array<{ title: string; detail: string; evidence: string }>;
  /** What to do, most important first. */
  actions: Array<{ title: string; detail: string; impact: "high" | "medium" | "low"; effort: "high" | "medium" | "low" }>;
  /** What customers say, per place. */
  sentiment: Array<{ place: string; isUs: boolean; positive: string[]; negative: string[] }>;
}

export interface AnalysisDTO {
  id: string;
  /** RUNNING = the AI call is in progress (or just started); not a finished result. */
  status: "DONE" | "FAILED" | "RUNNING";
  scanId: string | null;
  keywordId: string | null;
  model: string | null;
  result: AnalysisResult | null;
  costUsd: number;
  error: string | null;
  createdAt: string;
}

/** GET /api/local-seo/analyses?locationId= → newest first, up to 10 ; POST /api/local-seo/analyses { locationId, scanId, keywordId? } → { analysis } */
export interface AnalysesResponse {
  analyses: AnalysisDTO[];
}

export interface LsSettingsDTO {
  monthlyBudgetUsd: number;
  defaultGridSize: number;
  defaultRadiusKm: number;
  defaultMode: ScanMode;
}

export type UsageKind = "maps_queue" | "maps_live" | "place_search" | "reviews" | "ai";

export interface UsageResponse {
  /** This month, Bangkok time. */
  month: { costUsd: number; calls: number; scans: number };
  budget: BudgetDTO;
  byKind: Array<{ kind: UsageKind; calls: number; costUsd: number }>;
  /** Six months, oldest first. key is "2026-12". */
  months: Array<{ key: string; costUsd: number; calls: number }>;
  /** One row per day for the asked range, oldest first. key is "2026-12-09". */
  daily: Array<{ key: string; costUsd: number; calls: number }>;
  /** DataForSEO account balance, when the account API answers. */
  providerBalanceUsd: number | null;
  /** Whether the weekly schedule can run on this server (CRON_SECRET is set) and when the cron last ran. */
  cron: { ready: boolean; lastTickAt: string | null };
}

/** GET /api/local-seo/settings → { settings } ; PUT same body → { settings } */
export interface SettingsResponse {
  settings: LsSettingsDTO;
}
