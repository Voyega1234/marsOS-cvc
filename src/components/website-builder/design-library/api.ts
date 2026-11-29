/** Tiny fetch wrapper for the Design Library screens. Errors carry the status and the storageMissing flag. */

export class DesignApiError extends Error {
  status: number;
  storageMissing: boolean;
  constructor(message: string, status: number, storageMissing = false) {
    super(message);
    this.name = "DesignApiError";
    this.status = status;
    this.storageMissing = storageMissing;
  }
}

export async function apiJson<T>(url: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const { json, ...rest } = init ?? {};
  const headers = new Headers(rest.headers);
  let body = rest.body;
  if (json !== undefined) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(json);
  }
  const res = await fetch(url, { ...rest, headers, body, credentials: "same-origin" });
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    const obj = (data && typeof data === "object" ? data : {}) as { error?: unknown; storageMissing?: unknown };
    const msg = typeof obj.error === "string" && obj.error ? obj.error : `เกิดข้อผิดพลาด (HTTP ${res.status})`;
    throw new DesignApiError(msg, res.status, obj.storageMissing === true);
  }
  return data as T;
}

export function errorText(e: unknown): string {
  if (e instanceof Error && e.message) return e.message;
  return "เกิดข้อผิดพลาด";
}

export function isAbort(e: unknown): boolean {
  return e instanceof DOMException && e.name === "AbortError";
}

/** Only https:// links are shown as links. */
export function isHttpsUrl(v: string | null | undefined): v is string {
  return typeof v === "string" && v.startsWith("https://");
}
