/**
 * Seeding > Google Alerts: the two paid searches (Google News and Google web search of the past week, Live, Thailand).
 * Never throws: a failed call comes back as { ok: false } with whatever was billed, so the caller can log it.
 */
import { dfsBilledCost, dfsCostOfError, dfsPost } from "@/lib/dfsClient";
import { dfsTaskError } from "../serp";
import { ALERT_DEPTH, ALERT_NEWS_MAX_USD, ALERT_WEB_MAX_USD, ALERT_WINDOW_DAYS, type AlertSource } from "./types";

/** A page as a source reports it, before it is de-duplicated and tagged. */
export interface RawAlertRow {
  url: string;
  title: string;
  snippet: string | null;
  publishedAt: Date | null;
  source: AlertSource;
}

export type AlertSearchResult =
  | { ok: true; rows: RawAlertRow[]; costUsd: number }
  | { ok: false; error: string; costUsd: number };

const THAILAND = 2764;
/**
 * How long one search may take. Resolving the links makes a news search slow: 53 s and 77 s were measured.
 * runner.ts starts no check later than ALERT_START_BUDGET_MS, so a check that uses all of this still ends inside the
 * 300 s the routes allow.
 */
export const ALERT_SEARCH_TIMEOUT_MS = 110_000;
const DAY_MS = 24 * 60 * 60_000;

/**
 * The body of the Google News call. tbs=qdr:w = the past week.
 * resolve_goto_urls is required: without it every link is a google.com/goto redirect that changes on each search, so the
 * same page would look new every day.
 */
export function newsTask(query: string): Record<string, unknown> {
  return {
    keyword: query,
    location_code: THAILAND,
    language_code: "th",
    depth: ALERT_DEPTH,
    search_param: "&tbs=qdr:w",
    resolve_goto_urls: true,
  };
}

/** The body of the Google web search call: the same search on the other endpoint. */
export function webTask(query: string): Record<string, unknown> {
  return newsTask(query);
}

/** A google.com/goto redirect that was not resolved. It is not the address of a page, so the row is dropped. */
export function isGotoLink(url: string): boolean {
  try {
    const u = new URL(url);
    return /^(www\.)?google\.[a-z.]+$/i.test(u.hostname) && /^\/goto\/?$/.test(u.pathname);
  } catch {
    return false;
  }
}

interface RawItem {
  type?: string;
  url?: string | null;
  title?: string | null;
  snippet?: string | null;
  description?: string | null;
  timestamp?: string | null;
  time_published?: string | null;
  items?: RawItem[] | null;
}

interface AlertResponse {
  cost?: number;
  tasks?: Array<{
    status_code?: number;
    status_message?: string;
    result?: Array<{ items?: RawItem[] | null }> | null;
  }>;
}

/** "2026-12-21 08:00:00 +00:00" (no offset = UTC). Null when the text is not a time. */
export function parseDfsTimestamp(v: unknown): Date | null {
  if (typeof v !== "string") return null;
  const m = v.trim().match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\.\d+)?\s*(Z|[+-]\d{2}:?\d{2})?$/);
  if (!m) return null;
  let zone = m[3] ?? "Z";
  if (/^[+-]\d{4}$/.test(zone)) zone = `${zone.slice(0, 3)}:${zone.slice(3)}`;
  const d = new Date(`${m[1]}T${m[2]}${zone}`);
  return Number.isNaN(d.getTime()) ? null : d;
}

function isHttp(u: unknown): u is string {
  return typeof u === "string" && /^https?:\/\/\S+$/i.test(u.trim());
}

function toRow(i: RawItem, source: AlertSource, text: string | null | undefined, published: Date | null): RawAlertRow | null {
  const title = typeof i.title === "string" ? i.title.replace(/\s+/g, " ").trim() : "";
  if (!isHttp(i.url) || !title || isGotoLink(i.url.trim())) return null;
  const snippet = typeof text === "string" && text.trim() ? text.replace(/\s+/g, " ").trim() : null;
  return { url: i.url.trim(), title, snippet, publishedAt: published, source };
}

function failure(task: NonNullable<AlertResponse["tasks"]>[number] | undefined, resp: AlertResponse): AlertSearchResult | null {
  // 40102 = the search worked and Google has no result for it. Whatever is billed is still recorded.
  if (task?.status_code === 40102) return { ok: true, rows: [], costUsd: dfsBilledCost(resp, 0) };
  if (task?.status_code !== 20000) {
    return { ok: false, error: dfsTaskError(task), costUsd: dfsBilledCost(resp, 0) };
  }
  return null;
}

/** Pure: the news items of a response, newer than the window. A row without a readable time is kept. */
export function readNewsResponse(resp: AlertResponse, now: Date): AlertSearchResult {
  const task = resp?.tasks?.[0];
  const bad = failure(task, resp);
  if (bad) return bad;
  const oldest = now.getTime() - ALERT_WINDOW_DAYS * DAY_MS;
  const flat = (task?.result ?? []).flatMap((r) => r?.items ?? []).flatMap((i) => {
    if (!i) return [];
    if (i.type === "news_search") return [i];
    if (i.type === "top_stories") return (i.items ?? []).filter(Boolean);
    return [];
  });
  const rows: RawAlertRow[] = [];
  for (const i of flat) {
    const at = parseDfsTimestamp(i.timestamp) ?? parseDfsTimestamp(i.time_published);
    if (at && at.getTime() < oldest) continue;
    const row = toRow(i, "news", i.snippet ?? i.description, at);
    if (row) rows.push(row);
  }
  return { ok: true, rows, costUsd: dfsBilledCost(resp, ALERT_NEWS_MAX_USD) };
}

/** Pure: the organic items of a response. The search itself is limited to the past week. */
export function readWebResponse(resp: AlertResponse): AlertSearchResult {
  const task = resp?.tasks?.[0];
  const bad = failure(task, resp);
  if (bad) return bad;
  const rows: RawAlertRow[] = [];
  for (const i of (task?.result ?? []).flatMap((r) => r?.items ?? [])) {
    if (i?.type !== "organic") continue;
    const row = toRow(i, "web", i.description, null);
    if (row) rows.push(row);
  }
  return { ok: true, rows, costUsd: dfsBilledCost(resp, ALERT_WEB_MAX_USD) };
}

function failed(e: unknown): AlertSearchResult {
  const timedOut = (e as { name?: string } | null)?.name === "TimeoutError";
  return {
    ok: false,
    error: timedOut ? "DataForSEO ใช้เวลานานเกินไป" : e instanceof Error ? e.message : String(e),
    costUsd: dfsCostOfError(e),
  };
}

export async function fetchNews(query: string, now: Date = new Date()): Promise<AlertSearchResult> {
  try {
    return readNewsResponse(await dfsPost<AlertResponse>("/serp/google/news/live/advanced", [newsTask(query)], ALERT_SEARCH_TIMEOUT_MS), now);
  } catch (e) {
    return failed(e);
  }
}

export async function fetchWeb(query: string): Promise<AlertSearchResult> {
  try {
    return readWebResponse(await dfsPost<AlertResponse>("/serp/google/organic/live/regular", [webTask(query)], ALERT_SEARCH_TIMEOUT_MS));
  } catch (e) {
    return failed(e);
  }
}
