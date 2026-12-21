/** How a logo sits in its round frame. Pure, so it can be tested without a browser. */
export type LogoFit = {
  /** true: the picture covers the whole circle and the circle trims its corners. */
  fill: boolean;
  /** Colour for the frame around a picture that is not cropped, or null for white. */
  background: string | null;
};

export const SHOW_WHOLE: LogoFit = { fill: false, background: null };

type Rgb = [number, number, number];

/** The colour of one pixel, or null when it is see-through or nearly white (the white frame already suits those). */
function ink(data: ArrayLike<number>, size: number, x: number, y: number): Rgb | null {
  const at = (Math.min(size - 1, Math.max(0, Math.round(y))) * size + Math.min(size - 1, Math.max(0, Math.round(x)))) * 4;
  const [r, g, b, a] = [data[at], data[at + 1], data[at + 2], data[at + 3]];
  if (a < 200 || (r > 235 && g > 235 && b > 235)) return null;
  return [r, g, b];
}

/**
 * data: RGBA pixels of the logo stretched onto a size x size square. ratio: its real width / height.
 * A squarish logo with a coloured background fills the circle. A wide or tall one is never cropped, the frame takes
 * its background colour instead. A logo on white or on nothing stays whole on white.
 */
export function logoFit(data: ArrayLike<number>, size: number, ratio: number): LogoFit {
  if (ratio > 1 / 1.2 && ratio < 1.2) {
    const mid = (size - 1) / 2;
    for (let i = 0; i < 16; i++) {
      const t = (i / 16) * Math.PI * 2;
      if (!ink(data, size, mid + Math.cos(t) * mid * 0.95, mid + Math.sin(t) * mid * 0.95)) return SHOW_WHOLE;
    }
    return { fill: true, background: null };
  }
  const end = size - 2;
  const corners = [ink(data, size, 1, 1), ink(data, size, end, 1), ink(data, size, 1, end), ink(data, size, end, end)];
  const first = corners[0];
  if (!first || corners.some((c) => !c || c.some((v, i) => Math.abs(v - first[i]) > 24))) return SHOW_WHOLE;
  return { fill: false, background: `rgb(${first.join(", ")})` };
}
