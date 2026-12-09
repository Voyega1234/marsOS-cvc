/**
 * Small pure helpers shared by the Local SEO server code.
 * Kept free of any import from @/lib/auth so DB modules and tests can use them without a session.
 */

/** Prisma P2021 / P2022: the ls_* tables (or a column) do not exist in this database yet. */
export function isMissingStorage(e: unknown): boolean {
  const code = (e as { code?: unknown } | null)?.code;
  return code === "P2021" || code === "P2022";
}

/** A thrown error that carries the HTTP status and a message that is safe to show. */
export class LsError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status = 400, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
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

/** A finite number, or null. Accepts numeric strings. */
export function numOrNull(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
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

/** Runs `fn` over `items` with at most `limit` in flight; results keep the input order. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}

/** Rounds a USD amount to 6 decimals so float sums do not drift in the ledger. */
export function roundUsd(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

export const STORAGE_MISSING_MESSAGE =
  "ยังไม่ได้สร้างตารางของ Local SEO ในฐานข้อมูลนี้ (รัน scripts/sql/add-local-seo-tables.sql ก่อน)";
