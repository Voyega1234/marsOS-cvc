/** Pure rules for screenshots attached to the AI bar (no DOM, no network). */
export const MAX_IMAGES = 2;
export const MAX_EDGE_PX = 1600;
export const MAX_BASE64_CHARS = 1_200_000;
export const MAX_FILE_BYTES = 12 * 1024 * 1024;
/** JPEG qualities tried from best to smallest. */
export const QUALITY_LADDER: readonly number[] = [0.85, 0.75, 0.65, 0.5, 0.4];

const TYPES = ["image/png", "image/jpeg", "image/webp"];

export interface FileLike {
  name: string;
  type: string;
  size: number;
}

/** Null when the file can be attached, otherwise a Thai reason. */
export function checkAttachFile(file: FileLike): string | null {
  if (!TYPES.includes(file.type)) return "แนบได้เฉพาะไฟล์รูป PNG, JPEG หรือ WebP";
  if (file.size > MAX_FILE_BYTES) return "ไฟล์รูปใหญ่เกิน 12 MB";
  if (file.size <= 0) return "ไฟล์รูปว่างเปล่า";
  return null;
}

/** Whole pixels so that the longer side is at most MAX_EDGE_PX; never enlarges. */
export function planResize(width: number, height: number): { width: number; height: number } {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const long = Math.max(w, h);
  if (long <= MAX_EDGE_PX) return { width: w, height: h };
  const k = MAX_EDGE_PX / long;
  return { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) };
}

/** First encoding under the limit, trying the ladder in order; null when none fits. */
export function pickQuality(encode: (quality: number) => string, limit: number = MAX_BASE64_CHARS): string | null {
  for (const q of QUALITY_LADDER) {
    const out = encode(q);
    if (out.length <= limit) return out;
  }
  return null;
}

/** Whether another image can still be added. */
export function canAddImage(count: number): boolean {
  return count < MAX_IMAGES;
}
