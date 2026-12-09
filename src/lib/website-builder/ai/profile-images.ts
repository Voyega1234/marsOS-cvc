/** Page-design pictures attached to a profile fill: count, format and size checks. Pure, no network. */

export const PROFILE_IMAGE_LIMITS = { count: 5, dataUrlChars: 700_000, totalChars: 3_000_000 } as const;

const DATA_URL = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;

export type ProfileImagesResult = { ok: true; images: string[] } | { ok: false; error: string };

/** Anything but an array of PNG/JPEG/WEBP data URLs within the limits is refused with a Thai message. */
export function readProfileImages(raw: unknown): ProfileImagesResult {
  if (raw === undefined || raw === null) return { ok: true, images: [] };
  if (!Array.isArray(raw)) return { ok: false, error: "รองรับเฉพาะ PNG JPG WEBP" };
  if (raw.length > PROFILE_IMAGE_LIMITS.count) return { ok: false, error: `รูปมากเกินไป แนบได้ไม่เกิน ${PROFILE_IMAGE_LIMITS.count} ส่วน` };
  const out: string[] = [];
  let total = 0;
  for (const item of raw) {
    if (typeof item !== "string") return { ok: false, error: "รองรับเฉพาะ PNG JPG WEBP" };
    if (item.length > PROFILE_IMAGE_LIMITS.dataUrlChars) return { ok: false, error: "รูปใหญ่เกินไป" };
    total += item.length;
    if (total > PROFILE_IMAGE_LIMITS.totalChars) return { ok: false, error: "รูปใหญ่เกินไป" };
    if (!DATA_URL.test(item)) return { ok: false, error: "รองรับเฉพาะ PNG JPG WEBP" };
    out.push(item);
  }
  return { ok: true, images: out };
}
