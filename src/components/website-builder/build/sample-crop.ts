/**
 * Browser only: cuts the photos the AI found in a page design out of the picture and saves them as site images.
 * The stored slices are always available; the original file is used instead when it is still in memory (sharper).
 * Each photo is saved as page-design-part<N>-photo<M>.jpg with the AI's description as alt text,
 * which is how the build prompt knows where each photo belongs.
 */
import {
  cropFileName,
  cropOutputSize,
  planCrops,
  rectInOriginal,
  type Crop,
  type SampleScan,
} from "@/lib/website-builder/sources/sample-scan-logic";

export const CROP_MAX_EDGE = 2000;
const CROP_MAX_BYTES = 3_500_000;
const CROP_QUALITIES = [0.9, 0.82, 0.74, 0.66, 0.58] as const;

interface SlicesAnswer {
  images: string[];
  width?: number;
  height?: number;
  scan: SampleScan | null;
}

export interface CropOutcome {
  saved: number;
  failed: string[];
}

function loadUrl(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("อ่านรูปตัวอย่างไม่ได้"));
    img.src = src;
  });
}

async function loadFile(file: File): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);
  try {
    return await loadUrl(url);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function canvasBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), "image/jpeg", quality));
}

/** Draws one source rectangle (from one or more stacked pictures) into a JPEG of at most CROP_MAX_BYTES. */
async function encode(
  draw: (ctx: CanvasRenderingContext2D, outW: number, outH: number) => void,
  width: number,
  height: number,
): Promise<Blob> {
  const out = cropOutputSize(width, height, CROP_MAX_EDGE);
  const canvas = document.createElement("canvas");
  canvas.width = out.width;
  canvas.height = out.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("เบราว์เซอร์นี้ประมวลผลรูปไม่ได้");
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, out.width, out.height);
  draw(ctx, out.width, out.height);
  for (const q of CROP_QUALITIES) {
    const blob = await canvasBlob(canvas, q);
    if (blob && blob.size <= CROP_MAX_BYTES) return blob;
  }
  throw new Error("รูปที่ตัดใหญ่เกินไป");
}

/** Draws a rectangle of the stacked slices; a photo may span the border between two slices. */
function drawFromSlices(ctx: CanvasRenderingContext2D, slices: HTMLImageElement[], c: Crop, outW: number, outH: number) {
  const k = outW / c.width;
  let top = 0;
  for (const img of slices) {
    const h = img.naturalHeight;
    const y0 = Math.max(c.y, top);
    const y1 = Math.min(c.y + c.height, top + h);
    if (y1 > y0) {
      ctx.drawImage(img, c.x, y0 - top, c.width, y1 - y0, 0, (y0 - c.y) * k, outW, Math.min(outH, (y1 - y0) * k));
    }
    top += h;
  }
}

async function upload(projectId: string, blob: Blob, crop: Crop): Promise<void> {
  const form = new FormData();
  form.append("file", new File([blob], cropFileName(crop.part, crop.index), { type: "image/jpeg" }));
  form.append("kind", "IMAGE");
  form.append("projectId", projectId);
  if (crop.description) form.append("alt", crop.description);
  const res = await fetch("/api/website-builder/assets", { method: "POST", body: form, cache: "no-store" });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `เกิดข้อผิดพลาด (${res.status})`);
  }
}

/**
 * Cuts out and saves every photo of the scan of one page design.
 * original: the file the owner picked, when it is still in memory in this tab.
 */
export async function cropSamplePhotos(projectId: string, sourceId: string, original?: File | null): Promise<CropOutcome> {
  const res = await fetch(`/api/website-builder/projects/${encodeURIComponent(projectId)}/sources/${encodeURIComponent(sourceId)}`, { cache: "no-store" });
  const body = (await res.json().catch(() => ({}))) as Partial<SlicesAnswer> & { error?: string };
  if (!res.ok) throw new Error(body.error ?? `เกิดข้อผิดพลาด (${res.status})`);
  const images = Array.isArray(body.images) ? body.images : [];
  const scan = body.scan ?? null;
  if (!scan || scan.photos.length === 0 || images.length === 0) return { saved: 0, failed: [] };

  const slices = await Promise.all(images.map(loadUrl));
  const crops = planCrops(scan.photos, slices.map((s) => ({ width: s.naturalWidth, height: s.naturalHeight })));

  let full: HTMLImageElement | null = null;
  if (original) full = await loadFile(original).catch(() => null);
  const stackedHeight = slices.reduce((n, s) => n + s.naturalHeight, 0);
  const sliceWidth = slices[0]?.naturalWidth ?? 0;
  const useFull = full !== null && sliceWidth > 0 && stackedHeight > 0
    && (!body.width || body.width === full.naturalWidth) && (!body.height || body.height === full.naturalHeight);

  let saved = 0;
  const failed: string[] = [];
  for (const c of crops) {
    const name = cropFileName(c.part, c.index);
    try {
      let blob: Blob;
      if (useFull && full) {
        const img = full;
        const r = rectInOriginal(c, sliceWidth / img.naturalWidth, stackedHeight / img.naturalHeight, { width: img.naturalWidth, height: img.naturalHeight });
        blob = await encode((ctx, w, h) => ctx.drawImage(img, r.x, r.y, r.width, r.height, 0, 0, w, h), r.width, r.height);
      } else {
        blob = await encode((ctx, w, h) => drawFromSlices(ctx, slices, c, w, h), c.width, c.height);
      }
      await upload(projectId, blob, c);
      saved += 1;
    } catch (e) {
      failed.push(`${name}: ${e instanceof Error ? e.message : "ผิดพลาด"}`);
    }
  }
  return { saved, failed };
}
