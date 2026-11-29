/** Pure helpers of the version history panel (no React). */

const REASON_LABEL: Record<string, string> = {
  MANUAL: "บันทึกเอง",
  AUTO: "ระบบบันทึกอัตโนมัติ",
  RESTORE: "ก่อนกู้คืน",
  PREVIEW: "ส่งให้ลูกค้าตรวจ",
  PUSH: "ก่อน push ขึ้น WordPress",
};

export const UNKNOWN_REASON_LABEL = "อื่น ๆ";

export function versionReasonLabel(reason: string): string {
  return Object.prototype.hasOwnProperty.call(REASON_LABEL, reason) ? (REASON_LABEL[reason] as string) : UNKNOWN_REASON_LABEL;
}

/** Row title, for example "เวอร์ชัน 12 · ก่อนเปลี่ยนสี" or "เวอร์ชัน 12 · บันทึกเอง" when there is no label. */
export function versionTitle(v: { versionNo: number; label: string | null; reason: string }): string {
  const label = v.label ? v.label.trim() : "";
  return `เวอร์ชัน ${v.versionNo} · ${label !== "" ? label : versionReasonLabel(v.reason)}`;
}

/** Thai date-time; "-" when the value is not a date. */
export function versionDateTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "-" : d.toLocaleString("th-TH");
}
