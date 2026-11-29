/**
 * Design tokens (+ the user's overrides) -> the one fixed token vocabulary the generator and the Elementor
 * compiler share. Pure and deterministic: no I/O, no clock, no randomness, never throws.
 *
 * Colours leave this module as `#RRGGBB` (alpha is composited over white). DESIGN.md documents hold colours in
 * hex, rgb(), hsl() and oklch(); anything that cannot be read falls back to a readable default.
 * Contrast rules that always hold on the output:
 *   - color.text on color.background >= 4.5
 *   - color.onPrimary on color.primary >= 4.5
 *   - color.muted on color.background >= 4.5
 */
import type { ResolvedDesignSystem, ResolvedSpace, ResolvedTypography } from "./elementor/types";
import type { DesignOverrides, DesignScaleRow, DesignTokens } from "./design-library-types";
import { applyOverrides, buildPreview } from "./design-md";

// ───────────────────────────── vocabulary ─────────────────────────────

export const COLOR_TOKENS = [
  "color.primary", "color.secondary", "color.text", "color.accent",
  "color.background", "color.surface", "color.muted", "color.onPrimary",
] as const;
export const TYPE_TOKENS = ["type.h1", "type.h2", "type.h3", "type.body", "type.small", "type.button"] as const;
export const SPACE_TOKENS = ["space.section", "space.block", "space.gap", "space.radius"] as const;
export const TOKEN_VOCABULARY: readonly string[] = [...COLOR_TOKENS, ...TYPE_TOKENS, ...SPACE_TOKENS];

export const MIN_TEXT_CONTRAST = 4.5;

// ───────────────────────────── colour maths ─────────────────────────────

type Rgb = [number, number, number];

const clampByte = (n: number): number => Math.max(0, Math.min(255, Math.round(Number.isFinite(n) ? n : 0)));
const hex2 = (n: number): string => clampByte(n).toString(16).padStart(2, "0");
const toHex = ([r, g, b]: Rgb): string => `#${hex2(r)}${hex2(g)}${hex2(b)}`.toUpperCase();

function hexToRgb(hex: string): Rgb | null {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const h = m[1];
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

const NAMED: Readonly<Record<string, string>> = {
  white: "#FFFFFF", black: "#000000", red: "#FF0000", green: "#008000", blue: "#0000FF", yellow: "#FFFF00",
  orange: "#FFA500", purple: "#800080", gray: "#808080", grey: "#808080", navy: "#000080", teal: "#008080",
};

const num = (t: string | undefined): number | null => {
  if (t === undefined) return null;
  if (t === "none") return 0;
  const n = parseFloat(t);
  return Number.isFinite(n) ? n : null;
};

/** A channel written as a number (0..255) or a percentage. */
function channel(t: string | undefined): number | null {
  const n = num(t);
  if (n === null) return null;
  return t !== undefined && t.endsWith("%") ? (n / 100) * 255 : n;
}

/** A fraction (alpha, lightness) written as a number 0..1 or a percentage. */
function fraction(t: string | undefined): number | null {
  const n = num(t);
  if (n === null) return null;
  return t !== undefined && t.endsWith("%") ? n / 100 : n;
}

/** Hue in degrees from "210", "210deg", "0.5turn", "3.14rad", "200grad". */
function hue(t: string | undefined): number | null {
  const n = num(t);
  if (n === null || t === undefined) return null;
  let deg = n;
  if (t.endsWith("grad")) deg = n * 0.9;
  else if (t.endsWith("rad")) deg = (n * 180) / Math.PI;
  else if (t.endsWith("turn")) deg = n * 360;
  return ((deg % 360) + 360) % 360;
}

function hslToRgb(h: number, s: number, l: number): Rgb {
  const sat = Math.max(0, Math.min(1, s));
  const lig = Math.max(0, Math.min(1, l));
  const k = (n: number): number => (n + h / 30) % 12;
  const a = sat * Math.min(lig, 1 - lig);
  const f = (n: number): number => lig - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0) * 255, f(8) * 255, f(4) * 255];
}

function hwbToRgb(h: number, w: number, b: number): Rgb {
  let ww = Math.max(0, w);
  let bb = Math.max(0, b);
  if (ww + bb >= 1) {
    const g = (ww / (ww + bb)) * 255;
    return [g, g, g];
  }
  ww = Math.min(1, ww);
  bb = Math.min(1, bb);
  const base = hslToRgb(h, 1, 0.5);
  return base.map((c) => (c / 255) * (1 - ww - bb) * 255 + ww * 255) as Rgb;
}

function oklabToRgb(L: number, a: number, b: number): Rgb {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;
  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;
  const lin: Rgb = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  const enc = (v: number): number => {
    const c = Math.max(0, Math.min(1, v));
    return (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055) * 255;
  };
  return [enc(lin[0]), enc(lin[1]), enc(lin[2])];
}

/** Composites a colour with alpha over white. */
function overWhite(rgb: Rgb, alpha: number): Rgb {
  const a = Math.max(0, Math.min(1, alpha));
  return [rgb[0] * a + 255 * (1 - a), rgb[1] * a + 255 * (1 - a), rgb[2] * a + 255 * (1 - a)];
}

/**
 * Any CSS colour this module can read -> `#RRGGBB` (upper case), or null.
 * Reads #rgb/#rgba/#rrggbb/#rrggbbaa, rgb()/rgba(), hsl()/hsla(), hwb(), oklab(), oklch() (comma or space syntax,
 * `/ alpha`) and a few colour names. Alpha is composited over white.
 */
export function parseCssColor(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const s = input.trim().toLowerCase();
  if (s.length === 0 || s.length > 120) return null;
  if (s.startsWith("#")) {
    let h = s.slice(1);
    if (!/^[0-9a-f]+$/.test(h)) return null;
    if (h.length === 3 || h.length === 4) h = h.split("").map((x) => x + x).join("");
    if (h.length !== 6 && h.length !== 8) return null;
    const rgb = hexToRgb(`#${h.slice(0, 6)}`);
    if (!rgb) return null;
    if (h.length === 8) return toHex(overWhite(rgb, parseInt(h.slice(6, 8), 16) / 255));
    return toHex(rgb);
  }
  const named = Object.prototype.hasOwnProperty.call(NAMED, s) ? NAMED[s] : undefined;
  if (named) return named;
  const m = /^(rgba?|hsla?|hwb|oklab|oklch)\(\s*([^()]*)\)$/.exec(s);
  if (!m) return null;
  const fn = m[1];
  const args = m[2].split(/[\s,/]+/).filter((x) => x.length > 0);
  if (args.length < 3 || args.length > 4) return null;
  const alphaRaw = args.length === 4 ? fraction(args[3]) : 1;
  if (alphaRaw === null) return null;
  let rgb: Rgb | null = null;
  if (fn === "rgb" || fn === "rgba") {
    const r = channel(args[0]);
    const g = channel(args[1]);
    const b = channel(args[2]);
    if (r !== null && g !== null && b !== null) rgb = [r, g, b];
  } else if (fn === "hsl" || fn === "hsla") {
    const h = hue(args[0]);
    const sat = fraction(args[1]);
    const lig = fraction(args[2]);
    if (h !== null && sat !== null && lig !== null) rgb = hslToRgb(h, sat, lig);
  } else if (fn === "hwb") {
    const h = hue(args[0]);
    const w = fraction(args[1]);
    const b = fraction(args[2]);
    if (h !== null && w !== null && b !== null) rgb = hwbToRgb(h, w, b);
  } else if (fn === "oklch" || fn === "oklab") {
    let L = num(args[0]);
    if (L !== null && args[0].endsWith("%")) L /= 100;
    else if (L !== null && L > 1) L /= 100;
    if (fn === "oklch") {
      let C = num(args[1]);
      if (C !== null && args[1].endsWith("%")) C = (C / 100) * 0.4;
      const h = hue(args[2]);
      if (L !== null && C !== null && h !== null) rgb = oklabToRgb(L, C * Math.cos((h * Math.PI) / 180), C * Math.sin((h * Math.PI) / 180));
    } else {
      const a = num(args[1]);
      const b = num(args[2]);
      if (L !== null && a !== null && b !== null) rgb = oklabToRgb(L, a, b);
    }
  }
  if (!rgb) return null;
  return toHex(alphaRaw < 1 ? overWhite(rgb, alphaRaw) : rgb);
}

function luminance([r, g, b]: Rgb): number {
  const f = (v: number): number => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

/** WCAG contrast ratio of two `#RRGGBB` colours (1 when either cannot be read). */
export function contrastRatio(a: string, b: string): number {
  const ra = hexToRgb(a);
  const rb = hexToRgb(b);
  if (!ra || !rb) return 1;
  const la = luminance(ra);
  const lb = luminance(rb);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** `fg` moved toward black or white (whichever reads better on `bg`) until the ratio reaches `min`. */
function ensureContrast(fg: string, bg: string, min: number): string {
  if (contrastRatio(fg, bg) >= min) return fg;
  const f = hexToRgb(fg) ?? [0, 0, 0];
  const b = hexToRgb(bg) ?? [255, 255, 255];
  const black: Rgb = [0, 0, 0];
  const white: Rgb = [255, 255, 255];
  const target = contrastRatio("#000000", toHex(b)) >= contrastRatio("#FFFFFF", toHex(b)) ? black : white;
  for (let step = 1; step <= 20; step++) {
    const candidate = toHex(mix(f, target, step / 20));
    if (contrastRatio(candidate, bg) >= min) return candidate;
  }
  return toHex(target);
}

function saturation(hex: string): number {
  const rgb = hexToRgb(hex);
  if (!rgb) return 0;
  const R = rgb[0] / 255, G = rgb[1] / 255, B = rgb[2] / 255;
  const max = Math.max(R, G, B);
  const min = Math.min(R, G, B);
  if (max === min) return 0;
  const l = (max + min) / 2;
  return l > 0.5 ? (max - min) / (2 - max - min) : (max - min) / (max + min);
}

function distance(a: string, b: string): number {
  const ra = hexToRgb(a) ?? [0, 0, 0];
  const rb = hexToRgb(b) ?? [0, 0, 0];
  return Math.abs(ra[0] - rb[0]) + Math.abs(ra[1] - rb[1]) + Math.abs(ra[2] - rb[2]);
}

// ───────────────────────────── typography / spacing ─────────────────────────────

const px = (value: number): { value: number; unit: "px" } => ({ value, unit: "px" });
const em = (value: number): { value: number; unit: "em" } => ({ value: Math.round(value * 1000) / 1000, unit: "em" });
const clamp = (n: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, n));

/** Largest length in a CSS-ish string, in px (px, rem, em, pt). Null when there is none. */
function maxPx(text: string | undefined): number | null {
  if (!text) return null;
  const re = /(-?\d*\.?\d+)\s*(px|rem|em|pt)\b/gi;
  let best: number | null = null;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const n = parseFloat(m[1]);
    const unit = m[2].toLowerCase();
    const v = unit === "px" ? n : unit === "pt" ? n * (4 / 3) : n * 16;
    if (Number.isFinite(v) && (best === null || v > best)) best = v;
  }
  return best;
}

function parseWeight(text: string | undefined, fallback: number): number {
  const n = parseInt(text ?? "", 10);
  if (!Number.isFinite(n)) return fallback;
  return clamp(Math.round(n / 100) * 100, 100, 900);
}

function parseLineHeight(text: string | undefined, sizePx: number, fallback: number): number {
  const t = (text ?? "").trim();
  if (!t) return fallback;
  let v: number | null = null;
  if (/^\d*\.?\d+$/.test(t)) v = parseFloat(t);
  else if (/^\d*\.?\d+%$/.test(t)) v = parseFloat(t) / 100;
  else if (/^\d*\.?\d+em$/i.test(t)) v = parseFloat(t);
  else {
    const p = maxPx(t);
    if (p !== null && sizePx > 0) v = p / sizePx;
  }
  return v !== null && Number.isFinite(v) && v >= 0.9 && v <= 2.4 ? v : fallback;
}

interface ScaleSpec {
  match: RegExp;
  size: number;
  min: number;
  max: number;
  weight: number;
  lineHeight: number;
  heading: boolean;
}

const SCALE: Readonly<Record<(typeof TYPE_TOKENS)[number], ScaleSpec>> = {
  "type.h1": { match: /\bh1\b|display|hero|headline|heading 1/i, size: 52, min: 32, max: 96, weight: 700, lineHeight: 1.15, heading: true },
  "type.h2": { match: /\bh2\b|section|heading 2|title/i, size: 36, min: 24, max: 64, weight: 700, lineHeight: 1.2, heading: true },
  "type.h3": { match: /\bh3\b|heading 3|subheading|card/i, size: 24, min: 18, max: 40, weight: 600, lineHeight: 1.3, heading: true },
  "type.body": { match: /body|paragraph|text/i, size: 16, min: 14, max: 20, weight: 400, lineHeight: 1.6, heading: false },
  "type.small": { match: /caption|small|label|meta|footnote/i, size: 13, min: 11, max: 16, weight: 400, lineHeight: 1.5, heading: false },
  "type.button": { match: /button|cta/i, size: 16, min: 13, max: 20, weight: 600, lineHeight: 1.2, heading: false },
};

function rowFor(rows: DesignScaleRow[], re: RegExp): DesignScaleRow | undefined {
  return rows.find((r) => re.test(r.role));
}

function buildTypography(token: (typeof TYPE_TOKENS)[number], rows: DesignScaleRow[], headingFont: string, bodyFont: string): ResolvedTypography {
  const spec = SCALE[token];
  const row = rowFor(rows, spec.match);
  const parsed = maxPx(row?.size);
  const size = clamp(Math.round(parsed ?? spec.size), spec.min, spec.max);
  const weight = parseWeight(row?.weight, spec.weight);
  const lh = parseLineHeight(row?.lineHeight, size, spec.lineHeight);
  const out: ResolvedTypography = {
    fontFamily: token === "type.button" ? bodyFont : spec.heading ? headingFont : bodyFont,
    fontWeight: weight,
    fontSize: px(size),
    lineHeight: em(lh),
  };
  if (spec.heading) {
    const floor = Math.max(token === "type.h1" ? 28 : token === "type.h2" ? 24 : 18, 0);
    const tablet = clamp(Math.round(size * 0.82), floor, size);
    const mobile = clamp(Math.round(size * (token === "type.h1" ? 0.6 : 0.72)), floor, tablet);
    out.fontSizeTablet = px(tablet);
    out.fontSizeMobile = px(mobile);
  }
  return out;
}

const COMPACT_RE = /compact|dense|tight|condensed/i;
const SPACIOUS_RE = /spacious|airy|generous|open|relaxed|loose|roomy/i;

function radiusOf(tokens: DesignTokens): number {
  const row = tokens.radius.find((r) => /^cards?$/i.test(r.name.trim())) ?? tokens.radius.find((r) => /card|default|base|md/i.test(r.name)) ?? tokens.radius[0];
  const v = maxPx(row?.value);
  return v === null ? 8 : clamp(Math.round(v), 0, 32);
}

// ───────────────────────────── resolve ─────────────────────────────

const DEFAULT_BRAND = "#1D4ED8";

function convertedTokens(tokens: DesignTokens): DesignTokens {
  const colors = [];
  for (const c of Array.isArray(tokens.colors) ? tokens.colors : []) {
    const hex = parseCssColor(c.value);
    if (hex) colors.push({ ...c, value: hex.toLowerCase() });
  }
  return { ...tokens, colors, fonts: Array.isArray(tokens.fonts) ? tokens.fonts : [], typeScale: Array.isArray(tokens.typeScale) ? tokens.typeScale : [] };
}

function convertedOverrides(o: DesignOverrides | null | undefined): DesignOverrides {
  const out: DesignOverrides = {};
  if (!o || typeof o !== "object") return out;
  if (typeof o.headingFont === "string") out.headingFont = o.headingFont;
  if (typeof o.bodyFont === "string") out.bodyFont = o.bodyFont;
  if (o.colors && typeof o.colors === "object") {
    const cols: NonNullable<DesignOverrides["colors"]> = {};
    for (const k of ["background", "surface", "text", "mutedText", "accent", "accentText", "border"] as const) {
      const hex = parseCssColor(o.colors[k]);
      if (hex) cols[k] = hex.toLowerCase();
    }
    if (Object.keys(cols).length > 0) out.colors = cols;
  }
  return out;
}

/** The project's resolved design system: one fixed vocabulary, overrides over document tokens, contrast enforced. */
export function resolveDesignSystem(tokens: DesignTokens, overrides: DesignOverrides): ResolvedDesignSystem {
  const t = convertedTokens(tokens ?? ({} as DesignTokens));
  const ov = convertedOverrides(overrides);
  const preview = applyOverrides(buildPreview(t), ov);
  const oc = ov.colors ?? {};
  const norm = (v: string | undefined, fallback: string): string => parseCssColor(v) ?? fallback;

  // Surface and text.
  const background = norm(preview.background, "#FFFFFF");
  const text = ensureContrast(norm(preview.text, "#111111"), background, MIN_TEXT_CONTRAST);
  const muted = ensureContrast(norm(preview.mutedText, text), background, MIN_TEXT_CONTRAST);
  let surface = norm(preview.surface, background);
  if (surface === background) {
    const b = hexToRgb(background) ?? [255, 255, 255];
    surface = toHex(mix(b, hexToRgb(text) ?? [0, 0, 0], 0.05));
  }
  if (contrastRatio(text, surface) < MIN_TEXT_CONTRAST) surface = background;

  // Brand colours. The document accent leads; without one the brand falls back to a readable blue.
  const docAccent = norm(preview.accent, text);
  const hasBrand = oc.accent !== undefined || (t.colors.length > 0 && docAccent !== text);
  const primary = hasBrand ? docAccent : DEFAULT_BRAND;
  const onPrimary = ensureContrast(norm(preview.accentText, "#FFFFFF"), primary, MIN_TEXT_CONTRAST);

  // Second brand colour and accent: the most distinct saturated colour of the palette.
  const palette = preview.palette.map((c) => parseCssColor(c)).filter((c): c is string => c !== null);
  const others = palette
    .filter((c) => distance(c, primary) > 90 && distance(c, background) > 90 && distance(c, text) > 60)
    .sort((a, b) => saturation(b) - saturation(a));
  const secondaryRaw = others[0] ?? toHex(mix(hexToRgb(primary) ?? [0, 0, 0], hexToRgb(text) ?? [0, 0, 0], 0.45));
  const accentRaw = oc.accent !== undefined ? primary : others[1] ?? others[0] ?? primary;
  let accent = ensureContrast(accentRaw, background, 3);
  accent = ensureContrast(accent, surface, 3);
  const secondary = ensureContrast(secondaryRaw, background, 3);

  const colors: Record<string, string> = {
    "color.primary": primary,
    "color.secondary": secondary,
    "color.text": text,
    "color.accent": accent,
    "color.background": background,
    "color.surface": surface,
    "color.muted": muted,
    "color.onPrimary": onPrimary,
  };

  // Typography.
  const headingFont = preview.headingFont || "Inter";
  const bodyFont = preview.bodyFont || headingFont;
  const typography: Record<string, ResolvedTypography> = {};
  for (const token of TYPE_TOKENS) typography[token] = buildTypography(token, t.typeScale, headingFont, bodyFont);

  // Spacing.
  const gapDefault = COMPACT_RE.test(t.density) ? 64 : SPACIOUS_RE.test(t.density) ? 112 : 88;
  const sectionPx = maxPx(t.sectionGap);
  const section = clamp(Math.round(sectionPx ?? gapDefault), 48, 140);
  const elementPx = maxPx(t.elementGap);
  const gap = clamp(Math.round(elementPx ?? 24), 12, 48);
  const block = clamp(Math.round(section / 2.2), 24, 64);
  const spacing: Record<string, ResolvedSpace> = {
    "space.section": { value: section, unit: "px" },
    "space.block": { value: block, unit: "px" },
    "space.gap": { value: gap, unit: "px" },
    "space.radius": { value: radiusOf(t), unit: "px" },
  };

  return { colors, typography, spacing, contentWidth: 1200, defaultGap: gap };
}
