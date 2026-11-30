/**
 * Small pure helpers shared by the Website Monitor server code.
 * Kept free of any import from @/lib/auth so DB modules and tests can use them without a session.
 */

/** Prisma P2021 / P2022: the wm_* tables (or a column) do not exist in this database yet. */
export function isMissingStorage(e: unknown): boolean {
  const code = (e as { code?: unknown } | null)?.code;
  return code === "P2021" || code === "P2022";
}

/** A thrown error that carries the HTTP status and a message that is safe to show. */
export class WmError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

/**
 * A Date as the text Postgres reads into a `timestamp` column, in UTC: "2026-01-01 14:05:09.123".
 * Raw SQL must use `${sqlUtc(d)}::text::timestamp`, never a Date parameter: Prisma sends a Date as timestamptz,
 * which Postgres converts with the session time zone, so the comparison is only right when that zone is UTC.
 */
export function sqlUtc(d: Date): string {
  return d.toISOString().replace("T", " ").replace("Z", "");
}

/** Trimmed string with a hard length cap; anything that is not a string becomes "". */
export function str(v: unknown, max = 500): string {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

/** Optional string column: "" becomes null. */
export function strOrNull(v: unknown, max = 500): string | null {
  const s = str(v, max);
  return s ? s : null;
}

/** Reads a JSON request body; anything that is not an object gives an empty object. */
export async function readBody(req: Request): Promise<Record<string, unknown>> {
  try {
    const v = (await req.json()) as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export const STORAGE_MISSING_MESSAGE =
  "ยังไม่ได้สร้างตารางของ Website Monitor ในฐานข้อมูลนี้ (รัน scripts/sql/add-website-monitor-tables.sql ก่อน)";
