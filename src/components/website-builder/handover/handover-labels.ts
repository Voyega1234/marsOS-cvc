import type { HandoverStatus } from "@/lib/website-builder/deploy-types";

export const HANDOVER_STATUS_LABEL_TH: Record<HandoverStatus, string> = {
  OPEN: "ยังไม่เริ่ม",
  RUNNING: "กำลังทำงาน",
  NEEDS_CONFIRMATION: "รอพิมพ์ยืนยัน",
  INCOMPLETE: "ค้างอยู่ (ทำต่อได้)",
  DONE: "ส่งมอบเสร็จแล้ว",
};
