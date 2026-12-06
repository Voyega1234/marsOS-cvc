/** Canvas work for the AI bar: read a file, shrink it, return a JPEG data URL under the size limit. */
import { checkAttachFile, pickQuality, planResize } from "./image-attach-logic";

function loadImage(file: File): Promise<{ img: HTMLImageElement; revoke: () => void }> {
  const url = URL.createObjectURL(file);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ img, revoke: () => URL.revokeObjectURL(url) });
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("เปิดไฟล์รูปไม่ได้"));
    };
    img.src = url;
  });
}

/** Resolves to a data URL, or throws an Error with a Thai message. */
export async function fileToDataUrl(file: File): Promise<string> {
  const problem = checkAttachFile(file);
  if (problem) throw new Error(problem);
  const { img, revoke } = await loadImage(file);
  try {
    const size = planResize(img.naturalWidth, img.naturalHeight);
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("เบราว์เซอร์นี้ย่อรูปไม่ได้");
    // JPEG has no transparency: paint white first so transparent PNGs do not turn black.
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, size.width, size.height);
    ctx.drawImage(img, 0, 0, size.width, size.height);
    const out = pickQuality((q) => canvas.toDataURL("image/jpeg", q));
    if (!out) throw new Error("รูปใหญ่เกินไปแม้ย่อแล้ว กรุณาใช้รูปอื่น");
    return out;
  } finally {
    revoke();
  }
}
