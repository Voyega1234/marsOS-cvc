/** Checks on what the owner uploads as a project source. Pure: no server imports. */
import { SCREENSHOT_LIMITS, SOURCE_LIMITS } from "./types";

/** Extensions read as documents. .txt and .md are decoded as UTF-8; the rest go through extractFile. */
const DOC_EXTENSIONS = ["docx", "xlsx", "pptx", "csv", "txt", "md"];

export function sourceKindForFile(fileName: string): "doc" | "figma" | null {
  const m = /\.([A-Za-z0-9]+)$/.exec(typeof fileName === "string" ? fileName.trim() : "");
  const ext = m ? m[1].toLowerCase() : "";
  if (ext === "json") return "figma";
  return DOC_EXTENSIONS.includes(ext) ? "doc" : null;
}

const IMAGE_RE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;

export function checkScreenshotImages(images: unknown): { ok: true; value: string[] } | { ok: false; problem: string } {
  if (!Array.isArray(images) || images.length < 1 || images.length > SOURCE_LIMITS.screenshotSlices) {
    return { ok: false, problem: `ต้องส่งรูปภาพ 1 ถึง ${SOURCE_LIMITS.screenshotSlices} ชิ้น` };
  }
  let total = 0;
  for (const img of images) {
    if (typeof img !== "string" || !IMAGE_RE.test(img)) return { ok: false, problem: "รูปภาพต้องเป็นไฟล์ JPEG, PNG หรือ WebP" };
    if (img.length > SCREENSHOT_LIMITS.sliceChars) return { ok: false, problem: "รูปภาพชิ้นหนึ่งมีขนาดใหญ่เกินไป" };
    total += img.length;
  }
  if (total > SCREENSHOT_LIMITS.totalChars) return { ok: false, problem: "รูปภาพรวมกันมีขนาดใหญ่เกินไป" };
  return { ok: true, value: images as string[] };
}

export function cleanSourceName(name: unknown): string {
  if (typeof name !== "string") return "ไฟล์";
  // eslint-disable-next-line no-control-regex
  const s = name.replace(/[\u0000-\u001f\u007f-\u009f]/g, "").replace(/[<>/\\]/g, "").trim().slice(0, 120).trim();
  return s || "ไฟล์";
}
