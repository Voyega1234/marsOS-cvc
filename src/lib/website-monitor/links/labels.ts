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

/** One line for the team: what to do about a broken URL, chosen by how it failed (Thai). */
export function brokenAdvice(httpStatus: number | null, error: string | null): string {
  if (error) {
    switch (error) {
      case "timeout":
        return "เปิด URL นี้ในเบราว์เซอร์ ถ้าเปิดได้ปกติแปลว่าเว็บช้าชั่วคราว รอดูผลรอบถัดไป ถ้าเปิดไม่ได้ให้แก้ลิงก์หรือเอาออก";
      case "dns":
        return "โดเมนนี้ไม่มีอยู่แล้วหรือพิมพ์ผิด แก้ลิงก์ให้ชี้ไปโดเมนที่ถูกต้อง หรือเอาลิงก์ออก";
      case "tls":
        return "ใบรับรอง SSL ของปลายทางมีปัญหา ถ้าเป็นเว็บเราให้ต่ออายุ SSL ถ้าเป็นเว็บอื่นให้เปลี่ยนลิงก์";
      case "too_many_redirects":
      case "bad_redirect":
        return "แก้กฎ redirect ของ URL นี้ให้ไปปลายทางในทอดเดียว หรือแก้ลิงก์ให้ชี้ไป URL ปลายทางจริง";
      default:
        return "เปิด URL นี้ในเบราว์เซอร์เพื่อยืนยัน ถ้าเปิดไม่ได้ให้แก้ลิงก์หรือเอาลิงก์ออก";
    }
  }
  if (httpStatus === 404 || httpStatus === 410) {
    return "หน้านี้ไม่มีแล้ว แก้ลิงก์ในหน้าที่ระบุให้ชี้ไป URL ที่ใช้งานได้ หรือทำ redirect 301 จาก URL นี้ไปหน้าที่ใกล้เคียง";
  }
  if (httpStatus === 401 || httpStatus === 403) {
    return "ปลายทางไม่ให้เข้า (ต้องล็อกอินหรือกันบอท) เปิดในเบราว์เซอร์ดู ถ้าคนทั่วไปเปิดได้ไม่ต้องแก้ ถ้าเปิดไม่ได้ให้เปลี่ยนลิงก์";
  }
  if (httpStatus === 429) return "ปลายทางจำกัดจำนวนคำขอ เปิดในเบราว์เซอร์เพื่อยืนยัน ถ้าเปิดได้ไม่ต้องแก้";
  if (httpStatus !== null && httpStatus >= 500) {
    return "เซิร์ฟเวอร์ปลายทางผิดพลาด ถ้าเป็นเว็บเราให้ตรวจ error ของหน้าหรือปลั๊กอิน ถ้าเป็นเว็บอื่นรอแล้วดูผลรอบถัดไป";
  }
  if (httpStatus !== null && httpStatus >= 400) return "เปิด URL นี้ดูสาเหตุ แล้วแก้ลิงก์ในหน้าที่ระบุให้ชี้ไป URL ที่ใช้งานได้";
  return "เปิด URL นี้ในเบราว์เซอร์เพื่อยืนยัน ถ้าเปิดไม่ได้ให้แก้ลิงก์หรือเอาลิงก์ออก";
}

/** One line: the usual cause of a broken URL, chosen by how it failed (Thai). The scan sees the answer only, so the wording says "usually". */
export function brokenCause(httpStatus: number | null, error: string | null): string {
  if (error) {
    switch (error) {
      case "timeout":
        return "ปลายทางตอบช้าเกินเวลาที่รอ อาจเป็นชั่วคราว หรือเซิร์ฟเวอร์ปลายทางมีปัญหา";
      case "dns":
        return "ไม่พบโดเมนของลิงก์นี้ มักเกิดจากโดเมนหมดอายุ เลิกใช้ หรือพิมพ์ผิด";
      case "refused":
      case "reset":
        return "เซิร์ฟเวอร์ปลายทางปิดการเชื่อมต่อ มักเกิดจากเว็บปลายทางล่มหรือกันบอท";
      case "tls":
        return "ใบรับรอง SSL ของปลายทางหมดอายุหรือตั้งค่าไม่ถูกต้อง";
      case "too_many_redirects":
      case "bad_redirect":
        return "กฎ redirect ของ URL นี้วนซ้ำหรือชี้ไปที่อยู่ที่ไม่ถูกต้อง";
      default:
        return "เชื่อมต่อไปยังปลายทางไม่ได้ในช่วงที่สแกน";
    }
  }
  if (httpStatus === 404) return "หน้าปลายทางถูกลบหรือเปลี่ยน URL แล้วไม่ได้ทำ redirect หรือลิงก์พิมพ์ผิด";
  if (httpStatus === 410) return "หน้าปลายทางถูกลบถาวร เซิร์ฟเวอร์แจ้งว่าไม่มีหน้านี้แล้ว";
  if (httpStatus === 401) return "ปลายทางต้อง login ก่อนเข้า คนทั่วไปและบอทจึงเปิดไม่ได้";
  if (httpStatus === 403) return "ปลายทางปฏิเสธการเข้าถึง มักเกิดจากการจำกัดสิทธิ์หรือระบบกันบอท";
  if (httpStatus === 429) return "ปลายทางจำกัดจำนวนคำขอ จึงไม่ตอบการสแกน หน้าจริงอาจยังเปิดได้";
  if (httpStatus !== null && httpStatus >= 500) return "เซิร์ฟเวอร์ปลายทางทำงานผิดพลาดตอนเปิด URL นี้ อาจเป็นชั่วคราว";
  if (httpStatus !== null && httpStatus >= 400) return "ปลายทางปฏิเสธคำขอนี้ มักเกิดจาก URL ไม่ถูกต้องหรือถูกจำกัดการเข้าถึง";
  return "ปลายทางไม่ตอบในช่วงที่สแกน";
}
