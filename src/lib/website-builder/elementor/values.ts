/** Elementor value shapes (ENGINE D3, D4) and small pure helpers. No I/O, no clock, no randomness. */
import { canonicalJson } from "../tree/canonical";
import { isRecord } from "../tree/guards";
import type { ResolvedLength, ResolvedTypography } from "./types";

/** Decimal string without trailing zeros: 24 -> "24", 1.5 -> "1.5", -0 -> "0". */
export function numStr(n: number): string {
  return Object.is(n, -0) ? "0" : String(n);
}

/** SLIDER: `{unit, size, sizes: []}`. `size` is a JSON number. */
export function slider(size: number, unit: string): { unit: string; size: number; sizes: unknown[] } {
  return { unit, size: Object.is(size, -0) ? 0 : size, sizes: [] };
}

/** DIMENSIONS: the four sides are strings; `isLinked` only when all four are equal. */
export function dimensions(top: number, right: number, bottom: number, left: number, unit = "px"): Record<string, unknown> {
  return {
    unit,
    top: numStr(top),
    right: numStr(right),
    bottom: numStr(bottom),
    left: numStr(left),
    isLinked: top === right && right === bottom && bottom === left,
  };
}

/** GAPS: strings; `isLinked` only when row and column are equal. */
export function gaps(row: number, column: number): Record<string, unknown> {
  return { unit: "px", column: numStr(column), row: numStr(row), isLinked: row === column };
}

export function upperColor(color: string): string {
  return color.toUpperCase();
}

/** Plain text is entity-escaped by the compiler (COMPONENT_SCHEMA §5). */
export function escapePlain(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Deep key sort by UTF-16 code unit (D3). Arrays keep their order. */
export function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (isRecord(value)) {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) out[key] = sortKeys(value[key]);
    return out;
  }
  return value;
}

export function sameValue(a: unknown, b: unknown): boolean {
  if (a === undefined || b === undefined) return a === b;
  return canonicalJson(a) === canonicalJson(b);
}

export function sliderOf(len: ResolvedLength): { unit: string; size: number; sizes: unknown[] } {
  return slider(len.value, len.unit);
}

/** The sizing sub-fields that differ per device. */
export interface TypoSizing {
  fontSize?: ResolvedLength | undefined;
  lineHeight?: ResolvedLength | undefined;
  letterSpacing?: ResolvedLength | undefined;
}

const SIZING_KEYS = [
  ["font_size", "fontSize"],
  ["line_height", "lineHeight"],
  ["letter_spacing", "letterSpacing"],
] as const;

/**
 * Unlinked typography group (T4): `<prefix>_typography:"custom"` plus every sub-field as a literal.
 * `tablet` / `mobile` hold the effective size of that device; a value equal to the one it inherits is pruned.
 * Also used for kit typography items (prefix "typography").
 */
export function typographySettings(
  prefix: string,
  base: ResolvedTypography,
  tablet?: TypoSizing,
  mobile?: TypoSizing,
): Record<string, unknown> {
  const s: Record<string, unknown> = {};
  s[`${prefix}_typography`] = "custom";
  if (base.fontFamily !== undefined) s[`${prefix}_font_family`] = base.fontFamily;
  if (base.fontWeight !== undefined) s[`${prefix}_font_weight`] = String(base.fontWeight);
  for (const [suffix, field] of SIZING_KEYS) {
    const desktop = base[field];
    if (desktop) s[`${prefix}_${suffix}`] = sliderOf(desktop);
    const t = tablet?.[field];
    if (t && !sameValue(t, desktop)) s[`${prefix}_${suffix}_tablet`] = sliderOf(t);
    const inherited = t ?? desktop;
    const m = mobile?.[field];
    if (m && !sameValue(m, inherited)) s[`${prefix}_${suffix}_mobile`] = sliderOf(m);
  }
  if (base.textTransform !== undefined) s[`${prefix}_text_transform`] = base.textTransform;
  if (base.fontStyle !== undefined) s[`${prefix}_font_style`] = base.fontStyle;
  return s;
}
