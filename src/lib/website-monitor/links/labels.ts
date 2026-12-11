/** Website Monitor layer 2: Thai wording shared by the Slack message and the screens. Pure. */
import type { LinkArea, LinkScanPhase } from "./types";

export const WEEKDAY_TH = ["อาทิตย์", "จันทร์", "อังคาร", "พุธ", "พฤหัสบดี", "ศุกร์", "เสาร์"];

export function hourLabel(hour: number): string {
  return `${String(hour).padStart(2, "0")}:00`;
}

/** "ทุกวันจันทร์ 09:00" / "ทุกวัน 09:00" */
export function scheduleLabel(c: { frequency: string; weekday: number; hour: number }): string {
  const t = hourLabel(c.hour);
  return c.frequency === "daily" ? `ทุกวัน ${t}` : `ทุกวัน${WEEKDAY_TH[c.weekday] ?? ""} ${t}`;
}

/** Where on the page the link sits, in the words the team uses. */
export function areaLabel(area: LinkArea | string): string {
  switch (area) {
    case "content":
      return "เนื้อหา";
    case "menu":
      return "เมนู/ส่วนหัว";
    case "footer":
      return "ส่วนท้ายเว็บ";
    case "none":
      return "ไม่มีหน้าไหนลิงก์มา";
    default:
      return "หน้าเว็บ";
  }
}

const ERROR_TH: Record<string, string> = {
  timeout: "หมดเวลา",
  dns: "ไม่พบโดเมน",
  refused: "ปฏิเสธการเชื่อมต่อ",
  reset: "ถูกตัดการเชื่อมต่อ",
  tls: "SSL มีปัญหา",
  network: "เชื่อมต่อไม่ได้",
  too_many_redirects: "redirect วนซ้ำ",
  bad_redirect: "redirect ผิดปกติ",
};

/** "404" for an HTTP answer, a short Thai reason for a network failure. */
export function brokenStatusText(httpStatus: number | null, error: string | null): string {
  if (httpStatus && !error) return String(httpStatus);
  if (error) return ERROR_TH[error] ?? "เชื่อมต่อไม่ได้";
  return httpStatus ? String(httpStatus) : "ไม่มีคำตอบ";
}

export function phaseLabel(phase: LinkScanPhase | string): string {
  switch (phase) {
    case "seed":
      return "เตรียมรายการหน้า";
    case "crawl":
      return "กำลังไล่ตรวจหน้า";
    case "verify":
      return "ตรวจซ้ำรายการที่ผิดพลาด";
    case "audit":
      return "กำลังวิเคราะห์ปัญหา";
    case "finish":
      return "สรุปผล";
    default:
      return phase;
  }
}
