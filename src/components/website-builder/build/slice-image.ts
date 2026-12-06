/** Browser only: cuts a page screenshot into JPEG slices that fit the server limits. */
import { planSlices, type SlicePlan } from "@/lib/website-builder/sources/image-slice-logic";
import { pickQuality, SCREENSHOT_TOO_BIG } from "./build-logic";

export interface SlicedImage {
  images: string[];
  /** Size of the original picture. */
  width: number;
  height: number;
}

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("อ่านรูปนี้ไม่ได้ กรุณาลองไฟล์อื่น"));
    };
    img.src = url;
  });
}

function render(img: HTMLImageElement, plan: SlicePlan, quality: number): string[] {
  return plan.slices.map((s) => {
    const canvas = document.createElement("canvas");
    canvas.width = plan.width;
    canvas.height = s.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("เบราว์เซอร์นี้ประมวลผลรูปไม่ได้");
    // JPEG has no transparency, so a transparent PNG would turn black without this.
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, s.y / plan.scale, img.naturalWidth, s.height / plan.scale, 0, 0, plan.width, s.height);
    return canvas.toDataURL("image/jpeg", quality);
  });
}

export async function sliceImageFile(file: File): Promise<SlicedImage> {
  const img = await loadImage(file);
  const width = img.naturalWidth;
  const height = img.naturalHeight;
  const plans = [planSlices(width, height), planSlices(width, height, { targetWidth: 800 })];
  for (const plan of plans) {
    if (!plan) continue;
    const cache: Record<string, string[]> = {};
    const lengthsAt = (q: number) => {
      const slices = render(img, plan, q);
      cache[String(q)] = slices;
      return slices.map((s) => s.length);
    };
    const q = pickQuality(lengthsAt);
    if (q !== null) return { images: cache[String(q)], width, height };
  }
  throw new Error(SCREENSHOT_TOO_BIG);
}
