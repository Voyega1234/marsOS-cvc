/**
 * Seeding > Google Alerts: the error response of the alert routes.
 * A missing alert table has its own note (the Seeding tables may exist while these three do not).
 */
import { NextResponse } from "next/server";
import { serverError } from "../server";
import { isMissingStorage } from "../util";

export const ALERTS_STORAGE_MISSING_MESSAGE =
  "ยังไม่ได้สร้างตารางของ Google Alerts ในฐานข้อมูลนี้ (รัน scripts/sql/add-seeding-alerts-tables.sql ก่อน)";

export function alertsServerError(e: unknown): NextResponse {
  if (isMissingStorage(e)) return NextResponse.json({ error: ALERTS_STORAGE_MISSING_MESSAGE, storageMissing: true }, { status: 503 });
  return serverError(e);
}
