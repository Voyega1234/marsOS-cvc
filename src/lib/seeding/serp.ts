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
/** A depth-100 call took 79 s when measured; the route that runs it allows 300 s. */
const TIMEOUT_MS = 200_000;

interface SerpResponse {
  cost?: number;
  tasks?: Array<{
    status_code?: number;
    status_message?: string;
    result?: Array<{ items?: RawOrganic[] | null }> | null;
  }>;
}

/** Pure: reads the task inside a response. dfsPost only checks the top-level status, never the task's own. */
export function readSerpResponse(resp: SerpResponse): SerpResult {
  const task = resp?.tasks?.[0];
  // 40102 = the search worked and Google has no result for it. Whatever is billed is still recorded.
  if (task?.status_code === 40102) return { ok: true, items: [], costUsd: dfsBilledCost(resp, 0) };
  if (task?.status_code !== 20000) {
    return { ok: false, error: task?.status_message || "DataForSEO ไม่ส่งผลลัพธ์กลับมา", costUsd: dfsBilledCost(resp, 0) };
  }
  const items = (task.result ?? []).flatMap((r) => r?.items ?? []).filter((i) => i?.type === "organic");
  return { ok: true, items, costUsd: dfsBilledCost(resp, SEARCH_MAX_USD) };
}

export async function fetchSerp(q: SerpQuery): Promise<SerpResult> {
  try {
    const resp = await dfsPost<SerpResponse>(
      "/serp/google/organic/live/regular",
      [{ keyword: q.keyword, location_code: THAILAND, language_code: q.language, depth: q.depth }],
      TIMEOUT_MS,
    );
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
