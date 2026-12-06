/** Plans how a tall screenshot is cut into slices a model can read. Pure arithmetic, no image handling here. */
import { SOURCE_LIMITS } from "./types";

export interface SlicePlan {
  /** Scaled size over the original size (at most 1). */
  scale: number;
  width: number;
  height: number;
  slices: Array<{ y: number; height: number }>;
}

export function planSlices(
  srcWidth: number,
  srcHeight: number,
  o: { targetWidth?: number; maxSliceHeight?: number; maxSlices?: number } = {},
): SlicePlan | null {
  const targetWidth = o.targetWidth ?? 1000;
  const maxSliceHeight = o.maxSliceHeight ?? 1300;
  const maxSlices = o.maxSlices ?? SOURCE_LIMITS.screenshotSlices;
  const all = [srcWidth, srcHeight, targetWidth, maxSliceHeight, maxSlices];
  if (!all.every((v) => Number.isFinite(v) && v > 0)) return null;

  let scale = Math.min(1, targetWidth / srcWidth);
  let height = Math.max(1, Math.round(srcHeight * scale));
  let count = Math.ceil(height / maxSliceHeight);
  if (count > maxSlices) {
    // Shrink further so exactly maxSlices slices of maxSliceHeight cover the image.
    count = Math.floor(maxSlices);
    height = Math.max(1, Math.round(count * maxSliceHeight));
    scale = height / srcHeight;
  }
  const width = Math.max(1, Math.round(srcWidth * scale));

  const slices: Array<{ y: number; height: number }> = [];
  let y = 0;
  for (let i = 0; i < count; i++) {
    const end = Math.round(((i + 1) * height) / count);
    slices.push({ y, height: end - y });
    y = end;
  }
  return { scale, width, height, slices };
}
