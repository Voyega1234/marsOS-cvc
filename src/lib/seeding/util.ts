/**
 * Small pure helpers of the Seeding server code.
 * Free of any import from @/lib/auth, so DB modules and tests can use them without a session.
 */
export { isMissingStorage, str, strOrNull, readBody, roundUsd } from "@/lib/local-seo/util";

/** A thrown error that carries the HTTP status and a message that is safe to show. */
export class SdError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status = 400, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const STORAGE_MISSING_MESSAGE =
  "ยังไม่ได้สร้างตารางของ Seeding ในฐานข้อมูลนี้ (รัน scripts/sql/add-seeding-tables.sql ก่อน)";
