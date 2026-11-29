/** Browser-side calls of the visual QA routes, and the small formatting helpers of the QA panel. */
import type { QaResponse, QaState, QaVisualReport } from "@/lib/website-builder/deploy-types";
import { api } from "../shared";

const base = (id: string) => `/api/website-builder/deployments/${encodeURIComponent(id)}/qa`;

export const QA_UPLOAD_MAX_BYTES = 1024 * 1024;

export function loadQa(deploymentId: string): Promise<QaResponse> {
  return api<QaResponse>(base(deploymentId));
}

export function runStructural(deploymentId: string): Promise<{ qa: QaState }> {
  return api<{ qa: QaState }>(base(deploymentId) + "/run", { method: "POST" });
}

export function uploadVisual(deploymentId: string, report: unknown): Promise<{ qa: QaState }> {
  return api<{ qa: QaState }>(base(deploymentId) + "/visual", { method: "POST", json: report });
}

export function approveQa(deploymentId: string, note: string): Promise<{ qa: QaState }> {
  return api<{ qa: QaState }>(base(deploymentId) + "/approve", {
    method: "POST",
    json: { confirm: "APPROVE", note: note.trim() ? note.trim() : null },
  });
}

/** "1.25%" for a 0..1 ratio; "-" when there is none. */
export function fmtPercent(ratio: number | null | undefined): string {
  if (ratio === null || ratio === undefined || !isFinite(ratio)) return "-";
  const pct = ratio * 100;
  return (pct < 10 ? pct.toFixed(2) : pct.toFixed(1)) + "%";
}

/** Reads the text of an uploaded report file; throws an Error with a Thai message when it is too large or not JSON. */
export async function readReportFile(file: File): Promise<QaVisualReport> {
  if (file.size > QA_UPLOAD_MAX_BYTES) throw new Error("ไฟล์รายงานใหญ่เกิน 1 MB");
  const text = await file.text();
  try {
    return JSON.parse(text) as QaVisualReport;
  } catch {
    throw new Error("ไฟล์นี้ไม่ใช่ JSON ที่ถูกต้อง");
  }
}

/** Saves text as a file from the browser. */
export function downloadJson(filename: string, value: unknown): void {
  const blob = new Blob([JSON.stringify(value, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Only http(s) addresses go into a link or a frame. */
export function safeHttpUrl(u: string): string | null {
  return /^https?:\/\//i.test(u) ? u : null;
}
