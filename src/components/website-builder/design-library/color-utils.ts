/** Small colour helpers for the colour pickers. Pure. */

function hex2(n: number): string {
  return Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
}

export function rgbToHex(r: number, g: number, b: number): string {
  return `#${hex2(r)}${hex2(g)}${hex2(b)}`;
}

/** `#rrggbb` for `<input type="color">`, from a hex or rgb()/rgba() colour. Null when it cannot be read. */
export function toPickerHex(value: string): string | null {
  const v = value.trim().toLowerCase();
  const m = /^#([0-9a-f]{3,8})$/.exec(v);
  if (m) {
    const h = m[1];
    if (h.length === 3 || h.length === 4) {
      return rgbToHex(parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16));
    }
    if (h.length === 6 || h.length === 8) {
      return rgbToHex(parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16));
    }
    return null;
  }
  const f = /^rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})/.exec(v);
  if (f) return rgbToHex(Number(f[1]), Number(f[2]), Number(f[3]));
  return null;
}

/** Same colour? Exact text match first, then compare as `#rrggbb`. */
export function sameColor(a: string, b: string): boolean {
  if (a.trim().toLowerCase() === b.trim().toLowerCase()) return true;
  const ha = toPickerHex(a);
  const hb = toPickerHex(b);
  return ha !== null && hb !== null && ha === hb;
}
