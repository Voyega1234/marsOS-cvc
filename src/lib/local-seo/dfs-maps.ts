/**
 * Local SEO — DataForSEO Google Maps calls and the parser for their results (server only).
 * Shapes were verified against the real account on 2026-12-09:
 *   - every item has type "maps_search", place_id / cid / feature_id are strings, rank_group is the rank
 *   - queue (task_post + task_get) results have the same shape as live results
 *   - depth 100 often returns fewer items (37–81 seen): a business missing from the list is "not ranked"
 * dfsPost / dfsGet only check the top-level status; the per-task status is checked here.
 */
import { dfsBilledCost, dfsCostOfError, dfsGet, dfsPost } from "@/lib/dfsClient";
import { LS_COST, LS_LIMITS } from "./config";

export interface MapsItem {
  rank: number;
  placeId: string | null;
  cid: string | null;
  title: string;
  address: string | null;
  lat: number | null;
  lng: number | null;
  category: string | null;
  additionalCategories: string[] | null;
  rating: number | null;
  votesCount: number | null;
  ratingDistribution: Record<string, number> | null;
  totalPhotos: number | null;
  isClaimed: boolean | null;
  phone: string | null;
  domain: string | null;
  url: string | null;
  workHours: unknown;
  mainImage: string | null;
}

export interface MapsTaskInput {
  keyword: string;
  lat: number;
  lng: number;
  zoom: number;
  language: string;
  /** Echoed back by DataForSEO; the runner puts the scan point id here. */
  tag: string;
}

export interface PostedTask {
  tag: string;
  id: string | null;
  ok: boolean;
  statusCode: number;
  message: string;
}

export type TaskResult =
  | { state: "ready"; items: MapsItem[]; costUsd: number }
  | { state: "pending"; costUsd: 0 }
  /** retryable = the request itself failed (network, timeout); false = DataForSEO answered with a task error. */
  | { state: "error"; message: string; costUsd: number; retryable: boolean };

interface DfsTask {
  id?: string;
  status_code?: number;
  status_message?: string;
  cost?: number;
  data?: { tag?: string };
  result?: Array<{ items?: unknown[] | null }> | null;
}
interface DfsResponse {
  cost?: number;
  tasks?: DfsTask[];
}

const TASK_OK = 20000;
const TASK_CREATED = 20100;
const NO_RESULTS = 40102;
/** 40601 task handed, 40602 task in queue: not finished yet. */
const STILL_WORKING = new Set([40601, 40602]);

const s = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const n = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Normalises the items of one Maps result. Unknown item types are dropped; order follows rank. */
export function parseMapsItems(rawItems: unknown): MapsItem[] {
  if (!Array.isArray(rawItems)) return [];
  const out: MapsItem[] = [];
  for (const raw of rawItems) {
    if (!raw || typeof raw !== "object") continue;
    const i = raw as Record<string, unknown>;
    if (i.type !== "maps_search") continue;
    const rank = n(i.rank_group) ?? n(i.rank_absolute);
    const title = s(i.title);
    if (rank == null || !title) continue;
    const rating = (i.rating && typeof i.rating === "object" ? i.rating : null) as Record<string, unknown> | null;
    const dist = (i.rating_distribution && typeof i.rating_distribution === "object" ? i.rating_distribution : null) as Record<string, unknown> | null;
    const cats = Array.isArray(i.additional_categories) ? i.additional_categories.filter((c): c is string => typeof c === "string") : null;
    out.push({
      rank,
      placeId: s(i.place_id),
      cid: s(i.cid),
      title,
      address: s(i.address),
      lat: n(i.latitude),
      lng: n(i.longitude),
      category: s(i.category),
      additionalCategories: cats && cats.length ? cats : null,
      rating: rating ? n(rating.value) : null,
      votesCount: rating ? n(rating.votes_count) : null,
      ratingDistribution: dist ? Object.fromEntries(Object.entries(dist).filter(([, v]) => typeof v === "number")) as Record<string, number> : null,
      totalPhotos: n(i.total_photos),
      isClaimed: typeof i.is_claimed === "boolean" ? i.is_claimed : null,
      phone: s(i.phone),
      domain: s(i.domain),
      url: s(i.url),
      workHours: i.work_hours ?? null,
      mainImage: s(i.main_image),
    });
  }
  return out.sort((a, b) => a.rank - b.rank);
}

/** Rank of our business in a result list: place_id first, cid as the fallback. null = not in the list. */
export function findRank(items: MapsItem[], target: { placeId: string; cid?: string | null }): number | null {
  const byPlace = items.find((i) => i.placeId && i.placeId === target.placeId);
  if (byPlace) return byPlace.rank;
  if (target.cid) {
    const byCid = items.find((i) => i.cid && i.cid === target.cid);
    if (byCid) return byCid.rank;
  }
  return null;
}

function taskBody(t: MapsTaskInput): Record<string, unknown> {
  return {
    keyword: t.keyword,
    language_code: t.language,
    depth: LS_LIMITS.depth,
    location_coordinate: `${t.lat},${t.lng},${t.zoom}z`,
    tag: t.tag,
  };
}

/** Queue mode, step 1: posts up to 100 tasks in one request. Throws only when the whole request failed. */
export async function postMapsTasks(inputs: MapsTaskInput[]): Promise<{ costUsd: number; tasks: PostedTask[] }> {
  if (!inputs.length) return { costUsd: 0, tasks: [] };
  const resp = await dfsPost<DfsResponse>("/serp/google/maps/task_post", inputs.map(taskBody), 30_000);
  const byTag = new Map<string, DfsTask>();
  for (const t of resp.tasks ?? []) if (t.data?.tag) byTag.set(String(t.data.tag), t);
  const tasks = inputs.map((inp, idx): PostedTask => {
    const t = byTag.get(inp.tag) ?? resp.tasks?.[idx];
    const statusCode = t?.status_code ?? 0;
    const ok = statusCode === TASK_CREATED && !!t?.id;
    return { tag: inp.tag, id: ok ? String(t!.id) : null, ok, statusCode, message: t?.status_message ?? "No task in the response" };
  });
  const created = tasks.filter((t) => t.ok).length;
  return { costUsd: dfsBilledCost(resp, created * LS_COST.mapsQueuePost), tasks };
}

/** Queue mode, step 2: reads one task. "pending" = DataForSEO has not finished it. Never throws. */
export async function getMapsTask(id: string): Promise<TaskResult> {
  try {
    const resp = await dfsGet<DfsResponse>(`/serp/google/maps/task_get/advanced/${encodeURIComponent(id)}`);
    const t = resp.tasks?.[0];
    const code = t?.status_code ?? 0;
    if (STILL_WORKING.has(code)) return { state: "pending", costUsd: 0 };
    const costUsd = typeof resp.cost === "number" ? resp.cost : 0;
    if (code === NO_RESULTS) return { state: "ready", items: [], costUsd };
    if (code === TASK_OK) return { state: "ready", items: parseMapsItems(t?.result?.[0]?.items), costUsd };
    return { state: "error", message: `${code} ${t?.status_message ?? "Unknown task status"}`.trim(), costUsd, retryable: false };
  } catch (e) {
    return { state: "error", message: e instanceof Error ? e.message : "task_get failed", costUsd: dfsCostOfError(e), retryable: true };
  }
}

/** Live mode: one point, answer in the same request. Never throws. */
export async function liveMaps(input: MapsTaskInput): Promise<TaskResult> {
  try {
    const resp = await dfsPost<DfsResponse>("/serp/google/maps/live/advanced", [taskBody(input)], 40_000);
    const t = resp.tasks?.[0];
    const code = t?.status_code ?? 0;
    const costUsd = dfsBilledCost(resp, LS_COST.mapsLive);
    if (code === NO_RESULTS) return { state: "ready", items: [], costUsd };
    if (code === TASK_OK) return { state: "ready", items: parseMapsItems(t?.result?.[0]?.items), costUsd };
    return { state: "error", message: `${code} ${t?.status_message ?? "Unknown task status"}`.trim(), costUsd, retryable: false };
  } catch (e) {
    return { state: "error", message: e instanceof Error ? e.message : "live call failed", costUsd: dfsCostOfError(e), retryable: true };
  }
}

/**
 * Finds a business by name for the "add a shop" dialog: one live Maps call.
 * With `near` the search is centred there; without it the whole of Thailand (location_code 2764) is used.
 */
export async function searchPlaces(
  query: string,
  language: string,
  near?: { lat: number; lng: number } | null,
): Promise<{ items: MapsItem[]; costUsd: number }> {
  const body: Record<string, unknown> = { keyword: query, language_code: language, depth: 20 };
  if (near) body.location_coordinate = `${near.lat},${near.lng},13z`;
  else body.location_code = 2764;
  const resp = await dfsPost<DfsResponse>("/serp/google/maps/live/advanced", [body], 60_000);
  const t = resp.tasks?.[0];
  const code = t?.status_code ?? 0;
  const costUsd = dfsBilledCost(resp, LS_COST.placeSearch);
  if (code === NO_RESULTS) return { items: [], costUsd };
  if (code !== TASK_OK) {
    const err = new Error(`DataForSEO: ${code} ${t?.status_message ?? "Unknown task status"}`) as Error & { billedCost?: number };
    err.billedCost = costUsd;
    throw err;
  }
  return { items: parseMapsItems(t?.result?.[0]?.items).filter((i) => i.placeId && i.lat != null && i.lng != null), costUsd };
}
