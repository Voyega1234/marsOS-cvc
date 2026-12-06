/** Raw fetch helper that keeps the status and the `code` field, which the shared `api()` helper drops. */

export type RawResult<T> =
  | { ok: true; data: T }
  | { ok: false; status: number; error: string; code?: string; body: Record<string, unknown> };

export async function postRaw<T>(url: string, json: unknown): Promise<RawResult<T>> {
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(json),
      cache: "no-store",
    });
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (res.ok) return { ok: true, data: body as T };
    const error = typeof body.error === "string" && body.error ? body.error : `เกิดข้อผิดพลาด (${res.status})`;
    const code = typeof body.code === "string" ? body.code : undefined;
    return { ok: false, status: res.status, error, code, body };
  } catch {
    return { ok: false, status: 0, error: "เชื่อมต่อเซิร์ฟเวอร์ไม่สำเร็จ กรุณาลองอีกครั้ง", body: {} };
  }
}
