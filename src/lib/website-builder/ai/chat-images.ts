/** Screenshots attached to a chat edit: count, format and size checks. Pure, no network. */
import { WbError } from "../util";

export const CHAT_IMAGE_LIMITS = { count: 2, dataUrlChars: 1_600_000 } as const;

const DATA_URL = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;

/** Returns the images to send to the model (maybe none). Anything else throws a 400 with a Thai message. */
export function readChatEditImages(raw: unknown): string[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new WbError("รูปที่แนบไม่ใช่ไฟล์รูปที่รองรับ", 400);
  if (raw.length > CHAT_IMAGE_LIMITS.count) throw new WbError("แนบรูปได้สูงสุด 2 รูป", 400);
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") throw new WbError("รูปที่แนบไม่ใช่ไฟล์รูปที่รองรับ", 400);
    if (item.length > CHAT_IMAGE_LIMITS.dataUrlChars) throw new WbError("รูปที่แนบใหญ่เกินไป กรุณาย่อรูปก่อน", 400);
    if (!DATA_URL.test(item)) throw new WbError("รูปที่แนบไม่ใช่ไฟล์รูปที่รองรับ", 400);
    out.push(item);
  }
  return out;
}
