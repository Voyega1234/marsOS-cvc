/** Fetch helpers for the hand-off screen. Unlike shared `api`, errors keep the status and the whole JSON body (code, skipped, pendingImages, issues). */

export class HandoffApiError extends Error {
  status: number;
  body: Record<string, unknown>;
  constructor(message: string, status: number, body: Record<string, unknown>) {
    super(message);
    this.name = "HandoffApiError";
    this.status = status;
    this.body = body;
  }
  get code(): string | undefined {
    return typeof this.body.code === "string" ? this.body.code : undefined;
  }
}

async function call<T>(url: string, init: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, cache: "no-store", credentials: "same-origin" });
  let data: Record<string, unknown> = {};
  try {
    const parsed: unknown = await res.json();
    if (parsed && typeof parsed === "object") data = parsed as Record<string, unknown>;
  } catch {
    data = {};
  }
  if (!res.ok) {
    const msg = typeof data.error === "string" && data.error ? data.error : `เกิดข้อผิดพลาด (${res.status})`;
    throw new HandoffApiError(msg, res.status, data);
  }
  return data as T;
}

export function postJson<T>(url: string, json?: unknown): Promise<T> {
  return call<T>(url, {
    method: "POST",
    headers: json !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: json !== undefined ? JSON.stringify(json) : undefined,
  });
}

export function getJson<T>(url: string): Promise<T> {
  return call<T>(url, { method: "GET" });
}

export function handoffUrl(pageId: string, path: string): string {
  return `/api/website-builder/pages/${encodeURIComponent(pageId)}/handoff${path}`;
}

/** Saves text as a file through a Blob link (no network). */
export function downloadText(fileName: string, text: string, mime: string): void {
  const blob = new Blob([text], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Copies text; returns false when the browser blocks it (the caller shows the fallback message). */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

export function readFileText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => reject(new Error("อ่านไฟล์ไม่สำเร็จ"));
    reader.readAsText(file);
  });
}
