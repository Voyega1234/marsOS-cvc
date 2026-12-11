/** Website Monitor layer 2: storage-missing memory and small DB helpers shared by the runner and the API. */
import { isMissingStorage } from "../util";

export const LINKS_SQL_FILE = "scripts/sql/add-website-monitor-links-channels-tables.sql";
export const LINKS_STORAGE_MESSAGE = `ยังไม่ได้สร้างตารางของลิงก์เสีย (Layer 2) ในฐานข้อมูลนี้ (รัน ${LINKS_SQL_FILE} ก่อน)`;

/** Set when a wm_link_* table is missing, so the cron does not ask again on every run (same idea as domainSkipUntil in runner.ts). */
let missingUntil = 0;

export function linksStorageKnownMissing(): boolean {
  return Date.now() < missingUntil;
}

/** True (and remembers it for 10 minutes) when the error means a layer 2 table or column does not exist; false for any other error. */
export function noteLinksMissing(e: unknown): boolean {
  if (!isMissingStorage(e)) return false;
  missingUntil = Date.now() + 10 * 60_000;
  return true;
}

export function chunk<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}
