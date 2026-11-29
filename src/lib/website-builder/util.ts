/**
 * Small pure helpers shared by the Website Builder server code.
 * Kept free of any import from @/lib/auth so DB modules and tests can use them without a session.
 */

/** Prisma P2021 / P2022: the wb_* tables (or a column) do not exist in this database yet. */
export function isMissingStorage(e: unknown): boolean {
  const code = (e as { code?: unknown } | null)?.code;
  return code === "P2021" || code === "P2022";
}

/** A thrown error that carries the HTTP status and a message that is safe to show. */
export class WbError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

/** Reads a JSON column (stored as text). A broken or empty value gives the fallback. */
export function readJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    const v = JSON.parse(raw) as unknown;
    return v === null || v === undefined ? fallback : (v as T);
  } catch {
    return fallback;
  }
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
