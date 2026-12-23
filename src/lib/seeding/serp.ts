/**
 * Seeding: one paid Google search through DataForSEO (Live, organic, Thailand).
 * Never throws: a failed call comes back as { ok: false } with whatever was billed, so the caller can log it.
 */
import { dfsBilledCost, dfsCostOfError, dfsPost } from "@/lib/dfsClient";
import { SEARCH_MAX_USD, type Depth, type SearchLanguage } from "./types";

export interface RawOrganic {
  type?: string;
  rank_group?: number;
  rank_absolute?: number;
  url?: string | null;
  title?: string | null;
  description?: string | null;
  domain?: string | null;
  breadcrumb?: string | null;
}

export type SerpResult =
  | { ok: true; items: RawOrganic[]; costUsd: number }
  | { ok: false; error: string; costUsd: number };

export interface SerpQuery {
  keyword: string;
  language: SearchLanguage;
  depth: Depth;
}

const THAILAND = 2764;
/** Resolving the links adds up to 40 s and DataForSEO allows itself 260 s; the route that runs it allows 300 s. */
const TIMEOUT_MS = 270_000;

/**
 * The body of the paid call. Google hands out its results as google.com/goto links; without resolve_goto_urls
 * DataForSEO returns those as they are and no result can be recognised as a Facebook, Pantip or other post.
 */
export function serpTask(q: SerpQuery): Record<string, unknown> {
  return { keyword: q.keyword, location_code: THAILAND, language_code: q.language, depth: q.depth, resolve_goto_urls: true };
}

interface SerpResponse {
  cost?: number;
  tasks?: Array<{
    status_code?: number;
    status_message?: string;
    result?: Array<{ items?: RawOrganic[] | null }> | null;
  }>;
}

/**
 * Pure: the text a person sees when a DataForSEO task fails. Known passing faults get a plain Thai line that says
 * what to do; anything else keeps DataForSEO's own message so it can be looked up.
 */
export function dfsTaskError(task: { status_code?: number; status_message?: string } | undefined): string {
  // 40101: DataForSEO reached Google, Google answered with an error, and DataForSEO's own retries gave up.
  if (task?.status_code === 40101) return "Google ตอบกลับเป็น error ชั่วคราว (DataForSEO 40101) ลองดึงใหม่อีกครั้งได้เลย ถ้ายังไม่ผ่านให้รอ 10–30 นาทีแล้วค่อยลอง";
  // 50401: a Live task that went past DataForSEO's 120 s limit.
  if (task?.status_code === 50401) return "DataForSEO ใช้เวลานานเกินไป (50401) ลองดึงใหม่อีกครั้งได้เลย";
  return task?.status_message || "DataForSEO ไม่ส่งผลลัพธ์กลับมา";
}

/** Pure: reads the task inside a response. dfsPost only checks the top-level status, never the task's own. */
export function readSerpResponse(resp: SerpResponse): SerpResult {
  const task = resp?.tasks?.[0];
  // 40102 = the search worked and Google has no result for it. Whatever is billed is still recorded.
  if (task?.status_code === 40102) return { ok: true, items: [], costUsd: dfsBilledCost(resp, 0) };
  if (task?.status_code !== 20000) {
    return { ok: false, error: dfsTaskError(task), costUsd: dfsBilledCost(resp, 0) };
  }
  const items = (task.result ?? []).flatMap((r) => r?.items ?? []).filter((i) => i?.type === "organic");
  return { ok: true, items, costUsd: dfsBilledCost(resp, SEARCH_MAX_USD) };
}

export async function fetchSerp(q: SerpQuery): Promise<SerpResult> {
  try {
    const resp = await dfsPost<SerpResponse>("/serp/google/organic/live/regular", [serpTask(q)], TIMEOUT_MS);
    return readSerpResponse(resp);
  } catch (e) {
    const timedOut = (e as { name?: string } | null)?.name === "TimeoutError";
    return {
      ok: false,
      error: timedOut ? "DataForSEO ใช้เวลานานเกินไป" : e instanceof Error ? e.message : String(e),
      costUsd: dfsCostOfError(e),
    };
  }
}
