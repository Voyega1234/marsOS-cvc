/**
 * Website Monitor Crawler: the guard around wm_crawl_items, the one table of the Crawler that the owner creates by
 * hand (scripts/sql/add-website-monitor-crawler-table.sql). A scan and every other page must keep working while the
 * table does not exist yet, so every read and write of it goes through these helpers.
 */
import { isMissingStorage } from "../util";

let missingUntil = 0;
let lastLoggedAt = 0;

/** True for 10 minutes after the table was found missing, so a scan does not ask the database again. */
export function crawlStorageKnownMissing(): boolean {
  return Date.now() < missingUntil;
}

/** A missing table or column (Prisma P2021 / P2022, or the P2010 / 42P01 that a raw query throws). */
export function isCrawlStorageMissing(e: unknown): boolean {
  if (isMissingStorage(e)) return true;
  const err = e as { code?: unknown; meta?: { code?: unknown; message?: unknown } } | null;
  const pg = err?.meta?.code;
  if (err?.code === "P2010" && (pg === "42P01" || pg === "42703")) return true;
  const msg = e instanceof Error ? e.message : "";
  return /wm_crawl_items".*does not exist|relation "[^"]*wm_crawl_items" does not exist/i.test(msg);
}

export function noteCrawlMissing(e: unknown): boolean {
  if (!isCrawlStorageMissing(e)) return false;
  missingUntil = Date.now() + 10 * 60_000;
  return true;
}

/** Forget that the table was missing (after a read succeeded). */
export function noteCrawlStoragePresent(): void {
  missingUntil = 0;
}

/**
 * Runs a write step of the Crawler; returns its value, or null when the table is missing or the step failed.
 * Never throws: the Crawler is an extra, a scan must finish without it.
 */
export async function crawlBestEffort<T>(label: string, fn: () => Promise<T>): Promise<T | null> {
  if (crawlStorageKnownMissing()) return null;
  try {
    return await fn();
  } catch (e) {
    if (noteCrawlMissing(e)) return null;
    if (Date.now() - lastLoggedAt >= 60_000) {
      lastLoggedAt = Date.now();
      console.warn(`[website-monitor crawler] could not ${label}: ${e instanceof Error ? e.message : String(e)}`);
    }
    return null;
  }
}
