/** Pure rules for uploaded images (no DB): allowed types, magic bytes, sizes, names. */

export const MAX_ASSET_BYTES = 4 * 1024 * 1024; // Vercel body limit is 4.5 MB
export const ORG_ASSET_QUOTA_BYTES = 300 * 1024 * 1024;
export const ALLOWED_IMAGE_MIMES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;
export type ImageMime = (typeof ALLOWED_IMAGE_MIMES)[number];

const EXT: Record<ImageMime, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};

function at(b: Uint8Array, off: number, sig: number[]): boolean {
  if (b.length < off + sig.length) return false;
  return sig.every((v, i) => b[off + i] === v);
}
const ascii = (s: string) => Array.from(s, (c) => c.charCodeAt(0));

/** What the bytes really are, whatever the browser claimed. null = not an allowed image. */
export function detectImageMime(b: Uint8Array): ImageMime | null {
  if (at(b, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (at(b, 0, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (at(b, 0, ascii("GIF87a")) || at(b, 0, ascii("GIF89a"))) return "image/gif";
  if (at(b, 0, ascii("RIFF")) && at(b, 8, ascii("WEBP"))) return "image/webp";
  return null;
}

/** Best-effort pixel size; null when it cannot be read. */
export function imageSize(b: Uint8Array, mime: ImageMime): { width: number; height: number } | null {
  try {
    if (mime === "image/png" && b.length >= 24) {
      const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
      return { width: v.getUint32(16), height: v.getUint32(20) };
    }
    if (mime === "image/gif" && b.length >= 10) {
      return { width: b[6] | (b[7] << 8), height: b[8] | (b[9] << 8) };
    }
    if (mime === "image/jpeg") {
      let i = 2;
      while (i + 9 < b.length) {
        if (b[i] !== 0xff) { i++; continue; }
        const marker = b[i + 1];
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          return { height: (b[i + 5] << 8) | b[i + 6], width: (b[i + 7] << 8) | b[i + 8] };
        }
        i += 2 + ((b[i + 2] << 8) | b[i + 3]);
      }
      return null;
    }
    if (mime === "image/webp" && b.length >= 30) {
      if (at(b, 12, ascii("VP8X"))) {
        return { width: 1 + (b[24] | (b[25] << 8) | (b[26] << 16)), height: 1 + (b[27] | (b[28] << 8) | (b[29] << 16)) };
      }
      if (at(b, 12, ascii("VP8 "))) {
        return { width: (b[26] | (b[27] << 8)) & 0x3fff, height: (b[28] | (b[29] << 8)) & 0x3fff };
      }
      if (at(b, 12, ascii("VP8L"))) {
        const bits = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24);
        return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >>> 14) & 0x3fff) };
      }
    }
  } catch {
    return null;
  }
  return null;
}

// Control characters, bidi overrides
const UNSAFE = /[\u0000-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩]/g;

/** Safe display name: no path, no control characters, ≤120 chars, extension matches the real type. */
export function safeAssetName(raw: unknown, mime: ImageMime): string {
  const base = (typeof raw === "string" ? raw : "").split(/[\\/]/).pop() ?? "";
  const clean = base.normalize("NFC").replace(UNSAFE, "").replace(/[<>:"|?*]/g, "_").replace(/\s+/g, " ").trim().replace(/^\.+/, "");
  const dot = clean.lastIndexOf(".");
  const stem = Array.from(dot > 0 ? clean.slice(0, dot) : clean).slice(0, 100).join("").trim() || "image";
  return `${stem}.${EXT[mime]}`;
}

export type AssetCheck =
  | { ok: true; mime: ImageMime }
  | { ok: false; status: 400 | 413 | 415; error: string };

/** Size, claimed type and magic bytes must all agree. */
export function checkImageUpload(bytes: Uint8Array, claimedMime: string): AssetCheck {
  if (bytes.length === 0) return { ok: false, status: 400, error: "ไฟล์ว่างเปล่า" };
  if (bytes.length > MAX_ASSET_BYTES) return { ok: false, status: 413, error: "ไฟล์ใหญ่เกิน 4 MB" };
  const claimed = claimedMime.split(";")[0].trim().toLowerCase();
  if (!(ALLOWED_IMAGE_MIMES as readonly string[]).includes(claimed)) {
    return { ok: false, status: 415, error: "รองรับเฉพาะรูป PNG, JPEG, WebP, GIF" };
  }
  const real = detectImageMime(bytes);
  if (!real || real !== claimed) {
    return { ok: false, status: 415, error: "เนื้อไฟล์ไม่ตรงกับชนิดรูปที่ระบุ" };
  }
  return { ok: true, mime: real };
}
