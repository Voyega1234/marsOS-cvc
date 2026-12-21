/**
 * Seeding: runs one Apify scraper and returns its rows. Server-only.
 *
 * The run carries a hard spending cap (maxTotalChargeUsd). When our time is nearly up the run is aborted and the
 * rows it already wrote are used, so nothing that was paid for is thrown away.
 */
const API = "https://api.apify.com/v2";

export function hasApify(): boolean {
  return !!process.env.APIFY_TOKEN?.trim();
}

export interface ActorCall {
  /** "user/actor" */
  actor: string;
  input: Record<string, unknown>;
  maxUsd: number;
  /** Most rows to download. */
  limit: number;
  /** Default 215 s: with the abort and the download it still fits the route's 300 s. */
  timeoutMs?: number;
}

export interface ActorResult {
  ok: boolean;
  items: Record<string, unknown>[];
  /** Usage Apify reports right after the run. It lags, so callers compare it with the price of the rows. */
  usageUsd: number;
  /** True once Apify accepted the run: from then on it may cost money. */
  started: boolean;
  error: string | null;
}

interface RunData {
  id: string;
  status: string;
  defaultDatasetId: string;
  usageTotalUsd?: number;
}

const FINAL = new Set(["SUCCEEDED", "FAILED", "ABORTED", "TIMED-OUT"]);

async function call<T>(method: "GET" | "POST", path: string, body: unknown, timeoutMs: number): Promise<T> {
  const res = await fetch(API + path, {
    method,
    headers: { Authorization: `Bearer ${process.env.APIFY_TOKEN?.trim() ?? ""}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
    cache: "no-store",
  });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* handled below */
  }
  if (!res.ok) {
    const type = (json as { error?: { type?: string } } | null)?.error?.type ?? "";
    throw new Error(`Apify ตอบ HTTP ${res.status}${type ? ` (${type})` : ""}`);
  }
  return json as T;
}

export async function runActor(c: ActorCall): Promise<ActorResult> {
  const deadline = Date.now() + (c.timeoutMs ?? 215_000);
  const none: ActorResult = { ok: false, items: [], usageUsd: 0, started: false, error: null };
  const id = c.actor.replace("/", "~");
  const cap = Math.max(0.01, c.maxUsd).toFixed(4);

  let run: RunData;
  try {
    run = (await call<{ data: RunData }>("POST", `/acts/${id}/runs?maxTotalChargeUsd=${cap}`, c.input, 30_000)).data;
  } catch (e) {
    // A start that timed out on our side may still have been accepted, so it is not reported as free.
    const timedOut = e instanceof Error && e.name === "TimeoutError";
    return { ...none, started: timedOut, error: timedOut ? "Apify ไม่ตอบกลับตอนเริ่มอ่าน" : message(e) };
  }

  let failures = 0;
  while (!FINAL.has(run.status) && Date.now() < deadline) {
    const wait = Math.max(1, Math.min(30, Math.floor((deadline - Date.now()) / 1000)));
    try {
      run = (await call<{ data: RunData }>("GET", `/actor-runs/${run.id}?waitForFinish=${wait}`, undefined, (wait + 15) * 1000)).data;
      failures = 0;
    } catch {
      if (++failures >= 4) break;
      await new Promise((r) => setTimeout(r, 2000));
    }
  }

  let error: string | null = null;
  if (!FINAL.has(run.status)) {
    error = "อ่านไม่ทันเวลา";
    try {
      run = (await call<{ data: RunData }>("POST", `/actor-runs/${run.id}/abort`, undefined, 15_000)).data;
    } catch {
      /* the spending cap still bounds the run */
    }
  } else if (run.status !== "SUCCEEDED") {
    error = `ตัวอ่าน comment หยุดกลางทาง (${run.status})`;
  }

  let items: Record<string, unknown>[] = [];
  try {
    const rows = await call<unknown>("GET", `/datasets/${run.defaultDatasetId}/items?clean=true&limit=${c.limit}`, undefined, 30_000);
    if (Array.isArray(rows)) items = rows.filter((x): x is Record<string, unknown> => !!x && typeof x === "object");
  } catch (e) {
    error = error ?? `ดาวน์โหลดผลไม่สำเร็จ: ${message(e)}`;
  }
  return { ok: !error || items.length > 0, items, usageUsd: run.usageTotalUsd ?? 0, started: true, error };
}

function message(e: unknown): string {
  return (e instanceof Error ? e.message : String(e)).slice(0, 200);
}
