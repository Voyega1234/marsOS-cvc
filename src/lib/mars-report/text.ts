/** Mars Report: wording shared by the page and the exported files. */
import { SOURCES } from "./sources";
import type { AnalysisAction, MarsReport } from "./types";

export const PRIORITY_LABEL: Record<AnalysisAction["priority"], string> = { high: "สูง", medium: "กลาง", low: "ต่ำ" };

export function reportTitle(r: MarsReport): string {
  return r.analysis?.title || `รายงาน ${r.subject} ${r.period.label}`;
}

export function createdLabel(r: MarsReport): string {
  // The long Thai form writes "ค.ศ." before the year; the periods on the same page do not
  return new Date(r.createdAt).toLocaleString("th-TH-u-ca-gregory", { dateStyle: "long", timeStyle: "short", timeZone: "Asia/Bangkok" }).replace("ค.ศ. ", "");
}

/** Where the numbers and the text come from: the last line of every version of the report */
export function originLine(r: MarsReport): string {
  const gsc = r.results.some((x) => x.source === "gsc") ? " และ Google Search Console" : "";
  return `ตัวเลข กราฟ และตารางดึงตรงจากระบบ MarsOS${gsc} ${r.analysis ? "ส่วนข้อความวิเคราะห์เขียนโดย AI จากตัวเลขชุดเดียวกัน" : "รายงานนี้ไม่มีบทวิเคราะห์จาก AI"}`;
}

export function unverifiedLine(r: MarsReport): string {
  const list = r.analysis?.unverified ?? [];
  return list.length ? `ตัวเลขในบทวิเคราะห์ที่ไม่พบในข้อมูลจริง กรุณาตรวจก่อนใช้: ${list.join(", ")}` : "";
}

export const sourceLabel = (s: AnalysisAction["source"]) => (s ? SOURCES[s].label : "—");
