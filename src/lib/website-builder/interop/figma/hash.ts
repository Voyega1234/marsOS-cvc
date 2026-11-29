/**
 * Hash of a flat props object. Pure JS (no node:crypto, no imports of runtime code) so the same function can
 * be copied into the Figma plugin sandbox. FNV-1a 32 bit over a canonical string, 8 hex chars.
 */
import type { FigmaProps } from "./exchange-types";

const COLOR_KEYS = ["background", "borderColor", "color"];

/** #rgb / #rrggbb / #rrggbbaa -> lower-case #rrggbb (or #rrggbbaa when not opaque). Other strings: trimmed, lower-cased. */
export function normHex(value: string): string {
  const v = value.trim().toLowerCase();
  const m3 = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(v);
  if (m3) return "#" + m3[1] + m3[1] + m3[2] + m3[2] + m3[3] + m3[3];
  const m8 = /^(#[0-9a-f]{6})ff$/.exec(v);
  if (m8) return m8[1] as string;
  return v;
}

export function roundNum(n: number): number {
  const r = Math.round(n * 100) / 100;
  return r === 0 ? 0 : r; // no -0
}

/** Canonical copy of the props: no undefined, no Token keys, numbers rounded to 2 decimals, colours normalised. */
export function normalizeProps(props: FigmaProps): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  const src = props as Record<string, unknown>;
  Object.keys(src).sort().forEach((key) => {
    const v = src[key];
    if (v === undefined || v === null || /Token$/.test(key)) return;
    if (typeof v === "number") {
      if (isFinite(v)) out[key] = roundNum(v);
    } else if (typeof v === "string") {
      out[key] = COLOR_KEYS.indexOf(key) >= 0 ? normHex(v) : v;
    } else if (typeof v === "boolean") out[key] = v;
  });
  return out;
}

/** Canonical string: sorted keys, JSON. Same text on every platform. */
export function canonicalProps(props: FigmaProps): string {
  const n = normalizeProps(props);
  return "{" + Object.keys(n).map((k) => JSON.stringify(k) + ":" + JSON.stringify(n[k])).join(",") + "}";
}

export function fnv1a32(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return ("00000000" + (h >>> 0).toString(16)).slice(-8);
}

export function propsHash(props: FigmaProps): string {
  return fnv1a32(canonicalProps(props));
}
