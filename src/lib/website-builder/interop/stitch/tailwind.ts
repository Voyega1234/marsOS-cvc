/**
 * Deterministic resolver for a documented SUBSET of Tailwind v3 utility classes. Pure: no I/O, never throws.
 *
 * Supported (everything else is collected, never guessed):
 *   layout    flex, inline-flex, block, flex-row|col(-reverse), flex-wrap|nowrap, items-*, justify-*, gap-N, gap-x/y-N,
 *             space-x/y-N (as gap), overflow-hidden|auto|visible
 *   spacing   p, px, py, pt, pr, pb, pl (scale, px, [..px|rem]); m, mx, my, mt, mr, mb, ml map the same way (non-negative only);
 *             mx-auto sets `mxAuto`; `auto` on another side and negative margins only set `marginSet`
 *   size      w-full|screen|N|a/b|[..], max-w-*, min-h-screen|N|[..], h-screen|N|[..]
 *   text      text-xs..text-9xl (also sets line height), text-[..px], font-thin..font-black, font-[700], leading-*, tracking-*,
 *             text-left|center|right|justify, uppercase|lowercase|capitalize, italic
 *   colour    text-/bg-/border- + white|black|transparent|{palette}-{50..950}|[#hex]|custom name, optional /alpha
 *   shape     rounded(-none|-sm|-md|-lg|-xl|-2xl|-3xl|-full|-[..]), border, border-0|2|4|8, border-solid|dashed|dotted|double,
 *             opacity-N, shadow(-sm|-md|-lg|-xl|-2xl|-none), object-cover|contain|fill
 *   variants  sm: md: lg: xl: 2xl: (min-width 640/768/1024/1280/1536). Values are computed at 390 (mobile), 768 (tablet)
 *             and 1440 (desktop). Tailwind is mobile-first, so base classes apply to every width.
 * Unsupported (returned with a code): ABSOLUTE_POSITION, FIXED_POSITION, STICKY_POSITION, POSITION_OFFSET, GRID_LAYOUT,
 *   TRANSFORM, HIDDEN_VARIANT, STATE_VARIANT (hover:, focus:, dark:, max-md: ...), PARTIAL_BORDER, PARTIAL_RADIUS.
 */

export type Viewport = "mobile" | "tablet" | "desktop";
export const VIEWPORTS: readonly Viewport[] = ["mobile", "tablet", "desktop"];
export const VIEWPORT_WIDTHS: Readonly<Record<Viewport, number>> = { mobile: 390, tablet: 768, desktop: 1440 };

export type LengthUnit = "px" | "%" | "vw" | "vh" | "em" | "rem";
export interface Length {
  value: number;
  unit: LengthUnit;
}

export interface ShadowValue {
  x: number;
  y: number;
  blur: number;
  spread: number;
  color: string;
}

/** Effective values at one viewport. Lengths of spacing/size/text are in px unless stated. */
export interface ResolvedProps {
  flex?: boolean;
  direction?: "row" | "column" | "row-reverse" | "column-reverse";
  wrap?: "wrap" | "nowrap";
  alignItems?: "start" | "center" | "end" | "stretch";
  justify?: "start" | "center" | "end" | "space-between" | "space-around" | "space-evenly";
  gapRow?: number;
  gapColumn?: number;
  paddingTop?: number;
  paddingRight?: number;
  paddingBottom?: number;
  paddingLeft?: number;
  marginTop?: number;
  marginRight?: number;
  marginBottom?: number;
  marginLeft?: number;
  width?: Length;
  maxWidth?: Length;
  minHeight?: Length;
  height?: Length;
  mxAuto?: boolean;
  /** A margin class that cannot be mapped was present (`auto` on a side other than mx-auto, or a negative margin). */
  marginSet?: boolean;
  fontSize?: number;
  fontWeight?: number;
  lineHeight?: Length;
  letterSpacing?: Length;
  textAlign?: "start" | "center" | "end" | "justify";
  textTransform?: "none" | "uppercase" | "lowercase" | "capitalize";
  fontStyle?: "normal" | "italic";
  /** #RRGGBB or #RRGGBBAA, upper case. */
  color?: string;
  background?: string;
  borderColor?: string;
  borderWidth?: number;
  borderStyle?: "solid" | "dashed" | "dotted" | "double";
  radius?: number;
  /** 0..1 */
  opacity?: number;
  overflow?: "visible" | "hidden" | "auto";
  shadow?: ShadowValue;
  objectFit?: "fill" | "cover" | "contain";
}

export interface UnsupportedClass {
  cls: string;
  code: string;
}

export interface TailwindResolution {
  effective: Record<Viewport, ResolvedProps>;
  /** Classes that are not in the subset and not on the harmless list. In input order, without duplicates. */
  unknown: string[];
  unsupported: UnsupportedClass[];
  /** Classes that were understood but deliberately have no effect (transition-*, cursor-*, font-sans ...). */
  ignored: string[];
}

export interface TailwindOptions {
  /** Colour names from the page's own tailwind.config (for example primary -> #1A73E8). */
  customColors?: Readonly<Record<string, string>>;
}

// ───────────────────────────── palette ─────────────────────────────

const SHADES = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950] as const;

const PALETTE_ROWS: Readonly<Record<string, string>> = {
  slate: "f8fafc f1f5f9 e2e8f0 cbd5e1 94a3b8 64748b 475569 334155 1e293b 0f172a 020617",
  gray: "f9fafb f3f4f6 e5e7eb d1d5db 9ca3af 6b7280 4b5563 374151 1f2937 111827 030712",
  zinc: "fafafa f4f4f5 e4e4e7 d4d4d8 a1a1aa 71717a 52525b 3f3f46 27272a 18181b 09090b",
  neutral: "fafafa f5f5f5 e5e5e5 d4d4d4 a3a3a3 737373 525252 404040 262626 171717 0a0a0a",
  stone: "fafaf9 f5f5f4 e7e5e4 d6d3d1 a8a29e 78716c 57534e 44403c 292524 1c1917 0c0a09",
  red: "fef2f2 fee2e2 fecaca fca5a5 f87171 ef4444 dc2626 b91c1c 991b1b 7f1d1d 450a0a",
  orange: "fff7ed ffedd5 fed7aa fdba74 fb923c f97316 ea580c c2410c 9a3412 7c2d12 431407",
  amber: "fffbeb fef3c7 fde68a fcd34d fbbf24 f59e0b d97706 b45309 92400e 78350f 451a03",
  yellow: "fefce8 fef9c3 fef08a fde047 facc15 eab308 ca8a04 a16207 854d0e 713f12 422006",
  green: "f0fdf4 dcfce7 bbf7d0 86efac 4ade80 22c55e 16a34a 15803d 166534 14532d 052e16",
  emerald: "ecfdf5 d1fae5 a7f3d0 6ee7b7 34d399 10b981 059669 047857 065f46 064e3b 022c22",
  teal: "f0fdfa ccfbf1 99f6e4 5eead4 2dd4bf 14b8a6 0d9488 0f766e 115e59 134e4a 042f2e",
  cyan: "ecfeff cffafe a5f3fc 67e8f9 22d3ee 06b6d4 0891b2 0e7490 155e75 164e63 083344",
  sky: "f0f9ff e0f2fe bae6fd 7dd3fc 38bdf8 0ea5e9 0284c7 0369a1 075985 0c4a6e 082f49",
  blue: "eff6ff dbeafe bfdbfe 93c5fd 60a5fa 3b82f6 2563eb 1d4ed8 1e40af 1e3a8a 172554",
  indigo: "eef2ff e0e7ff c7d2fe a5b4fc 818cf8 6366f1 4f46e5 4338ca 3730a3 312e81 1e1b4b",
  violet: "f5f3ff ede9fe ddd6fe c4b5fd a78bfa 8b5cf6 7c3aed 6d28d9 5b21b6 4c1d95 2e1065",
  purple: "faf5ff f3e8ff e9d5ff d8b4fe c084fc a855f7 9333ea 7e22ce 6b21a8 581c87 3b0764",
  pink: "fdf2f8 fce7f3 fbcfe8 f9a8d4 f472b6 ec4899 db2777 be185d 9d174d 831843 500724",
  rose: "fff1f2 ffe4e6 fecdd3 fda4af fb7185 f43f5e e11d48 be123c 9f1239 881337 4c0519",
};

/** "blue-500" -> "#3B82F6", plus white, black, transparent. */
export const TAILWIND_PALETTE: Readonly<Record<string, string>> = (() => {
  const out: Record<string, string> = { white: "#FFFFFF", black: "#000000", transparent: "#00000000" };
  for (const name of Object.keys(PALETTE_ROWS)) {
    const row = (PALETTE_ROWS[name] ?? "").split(" ");
    SHADES.forEach((shade, i) => {
      out[`${name}-${shade}`] = `#${(row[i] ?? "").toUpperCase()}`;
    });
  }
  return out;
})();

const HEX_BODY = /^[0-9a-fA-F]+$/;

/** "#abc" / "#aabbcc" / "#aabbccdd" -> "#AABBCC" / "#AABBCCDD"; anything else -> null. 3 and 4 digit forms are expanded. */
export function normalizeHex(input: string): string | null {
  if (!input.startsWith("#")) return null;
  let h = input.slice(1);
  if (!HEX_BODY.test(h)) return null;
  if (h.length === 3 || h.length === 4) h = h.split("").map((c) => c + c).join("");
  if (h.length !== 6 && h.length !== 8) return null;
  return `#${h.toUpperCase()}`;
}

function withAlpha(hex: string, percent: number): string {
  if (percent >= 100) return hex.slice(0, 7);
  const a = Math.round((Math.max(0, percent) / 100) * 255);
  return `${hex.slice(0, 7)}${a.toString(16).padStart(2, "0").toUpperCase()}`;
}

// ───────────────────────────── scales ─────────────────────────────

const SPACING: Readonly<Record<string, number>> = {
  "0": 0, px: 1, "0.5": 2, "1": 4, "1.5": 6, "2": 8, "2.5": 10, "3": 12, "3.5": 14, "4": 16, "5": 20, "6": 24, "7": 28, "8": 32,
  "9": 36, "10": 40, "11": 44, "12": 48, "14": 56, "16": 64, "20": 80, "24": 96, "28": 112, "32": 128, "36": 144, "40": 160,
  "44": 176, "48": 192, "52": 208, "56": 224, "60": 240, "64": 256, "72": 288, "80": 320, "96": 384,
};

const FONT_SIZES: Readonly<Record<string, [number, number]>> = {
  xs: [12, 16], sm: [14, 20], base: [16, 24], lg: [18, 28], xl: [20, 28], "2xl": [24, 32], "3xl": [30, 36], "4xl": [36, 40],
  "5xl": [48, 0], "6xl": [60, 0], "7xl": [72, 0], "8xl": [96, 0], "9xl": [128, 0], // [px, line-height px] ; 0 = line-height 1
};

const FONT_WEIGHTS: Readonly<Record<string, number>> = {
  thin: 100, extralight: 200, light: 300, normal: 400, medium: 500, semibold: 600, bold: 700, extrabold: 800, black: 900,
};

const LEADING: Readonly<Record<string, number>> = { none: 1, tight: 1.25, snug: 1.375, normal: 1.5, relaxed: 1.625, loose: 2 };
const TRACKING: Readonly<Record<string, number>> = { tighter: -0.05, tight: -0.025, normal: 0, wide: 0.025, wider: 0.05, widest: 0.1 };
const RADII: Readonly<Record<string, number>> = {
  none: 0, sm: 2, "": 4, md: 6, lg: 8, xl: 12, "2xl": 16, "3xl": 24, full: 9999,
};
const MAX_W: Readonly<Record<string, number>> = {
  xs: 320, sm: 384, md: 448, lg: 512, xl: 576, "2xl": 672, "3xl": 768, "4xl": 896, "5xl": 1024, "6xl": 1152, "7xl": 1280,
  "screen-sm": 640, "screen-md": 768, "screen-lg": 1024, "screen-xl": 1280, "screen-2xl": 1536,
};
const BREAKPOINTS: Readonly<Record<string, number>> = { sm: 640, md: 768, lg: 1024, xl: 1280, "2xl": 1536 };

const SHADOWS: Readonly<Record<string, ShadowValue | null>> = {
  sm: { x: 0, y: 1, blur: 2, spread: 0, color: "#0000000D" },
  "": { x: 0, y: 1, blur: 3, spread: 0, color: "#0000001A" },
  md: { x: 0, y: 4, blur: 6, spread: -1, color: "#0000001A" },
  lg: { x: 0, y: 10, blur: 15, spread: -3, color: "#0000001A" },
  xl: { x: 0, y: 20, blur: 25, spread: -5, color: "#0000001A" },
  "2xl": { x: 0, y: 25, blur: 50, spread: -12, color: "#00000040" },
  none: null,
};

const round4 = (n: number): number => Number(n.toFixed(4));

/** `[24px]`, `[1.5rem]`, `[50%]`, `[100vh]`, `[1.2]` -> value + unit (unit "" for a bare number). */
function parseArbitrary(tok: string): { value: number; unit: string } | null {
  const m = /^\[(-?\d+(?:\.\d+)?)(px|rem|em|%|vh|vw)?\]$/.exec(tok);
  if (!m) return null;
  return { value: Number(m[1]), unit: m[2] ?? "" };
}

/** A spacing value in px from a scale key or `[..px|rem|em]`. */
function spacingPx(tok: string): number | undefined {
  if (Object.prototype.hasOwnProperty.call(SPACING, tok)) return SPACING[tok];
  const a = parseArbitrary(tok);
  if (!a) return undefined;
  if (a.unit === "px" || a.unit === "") return a.unit === "" ? undefined : round4(a.value);
  if (a.unit === "rem" || a.unit === "em") return round4(a.value * 16);
  return undefined;
}

// ───────────────────────────── declarations ─────────────────────────────

interface Decl {
  prop: string;
  value: unknown;
  /** Order inside one breakpoint, mirrors Tailwind's stylesheet order (p before px/py before pt...). */
  rank: number;
}

type Parsed =
  | { kind: "decls"; decls: Decl[] }
  | { kind: "ignored" }
  | { kind: "unsupported"; code: string }
  | { kind: "unknown" };

const decls = (...d: Decl[]): Parsed => ({ kind: "decls", decls: d });
const one = (prop: string, value: unknown, rank = 0): Parsed => decls({ prop, value, rank });
const IGNORED: Parsed = { kind: "ignored" };
const UNKNOWN: Parsed = { kind: "unknown" };
const unsupported = (code: string): Parsed => ({ kind: "unsupported", code });

const IGNORED_EXACT: ReadonlySet<string> = new Set([
  "relative", "static", "antialiased", "subpixel-antialiased", "truncate", "underline", "no-underline", "line-through", "overline",
  "font-sans", "font-serif", "font-mono", "container", "grow", "grow-0", "shrink", "shrink-0", "flex-1", "flex-auto", "flex-initial",
  "flex-none", "transition", "inline", "contents", "list-none", "list-disc", "list-decimal", "text-ellipsis", "text-clip", "text-wrap",
  "text-nowrap", "text-balance", "text-pretty", "visible", "resize-none", "group", "peer",
  "w-auto", "w-fit", "w-min", "w-max", "h-auto", "h-full", "h-fit", "h-min", "h-max", "min-h-0", "max-w-none", "items-baseline", "self-auto",
  "self-start", "self-center", "self-end", "self-stretch", "object-center", "object-top", "object-bottom", "object-left", "object-right",
  "aspect-auto", "aspect-square", "aspect-video", "origin-center", "outline-none", "appearance-none",
]);

const IGNORED_PREFIX: readonly string[] = [
  "transition-", "duration-", "delay-", "ease-", "cursor-", "select-", "pointer-events-", "z-", "whitespace-", "break-", "list-", "ring",
  "outline", "backdrop-", "blur", "brightness-", "contrast-", "grayscale", "saturate-", "align-", "decoration-", "underline-offset-",
  "line-clamp-", "animate-", "fill-", "stroke-", "sr-", "snap-", "scroll-", "will-change-", "mix-blend-", "bg-opacity-", "text-opacity-",
  "border-opacity-", "font-feature-", "accent-", "caret-", "placeholder-", "divide-", "order-", "basis-", "min-w-",
];

/** Splits "md:hover:bg-[url(a:b)]" on the colons that are not inside [...]. */
export function splitVariants(cls: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of cls) {
    if (ch === "[") depth++;
    if (ch === "]") depth = Math.max(0, depth - 1);
    if (ch === ":" && depth === 0) {
      parts.push(cur);
      cur = "";
    } else cur += ch;
  }
  parts.push(cur);
  return parts;
}

function colorOf(tok: string, custom: Readonly<Record<string, string>> | undefined): string | null {
  let name = tok;
  let alpha: number | null = null;
  const am = /^(.+)\/(\d{1,3})$/.exec(tok);
  if (am) {
    name = am[1] ?? "";
    alpha = Number(am[2]);
    if (alpha > 100) return null;
  }
  let hex: string | null = null;
  const arb = /^\[(#[0-9a-fA-F]{3,8})\]$/.exec(name);
  if (arb) hex = normalizeHex(arb[1] ?? "");
  else if (Object.prototype.hasOwnProperty.call(TAILWIND_PALETTE, name)) hex = TAILWIND_PALETTE[name] ?? null;
  else if (custom && Object.prototype.hasOwnProperty.call(custom, name)) hex = normalizeHex(custom[name] ?? "");
  if (!hex) return null;
  return alpha === null ? hex : withAlpha(hex, alpha);
}

function widthOf(tok: string): Length | undefined {
  if (tok === "full") return { value: 100, unit: "%" };
  if (tok === "screen") return { value: 100, unit: "vw" };
  const frac = /^(\d{1,2})\/(\d{1,2})$/.exec(tok);
  if (frac) {
    const a = Number(frac[1]);
    const b = Number(frac[2]);
    if (b > 0 && b <= 12 && a > 0 && a <= b) return { value: round4((a / b) * 100), unit: "%" };
    return undefined;
  }
  const arb = parseArbitrary(tok);
  if (arb) {
    if (arb.unit === "px" || arb.unit === "%" || arb.unit === "vw") return { value: round4(arb.value), unit: arb.unit };
    if (arb.unit === "rem" || arb.unit === "em") return { value: round4(arb.value * 16), unit: "px" };
    return undefined;
  }
  const px = spacingPx(tok);
  return px === undefined ? undefined : { value: px, unit: "px" };
}

function heightOf(tok: string): Length | undefined {
  if (tok === "screen") return { value: 100, unit: "vh" };
  const arb = parseArbitrary(tok);
  if (arb) {
    if (arb.unit === "px" || arb.unit === "vh" || arb.unit === "vw") return { value: round4(arb.value), unit: arb.unit };
    if (arb.unit === "rem" || arb.unit === "em") return { value: round4(arb.value * 16), unit: "px" };
    return undefined;
  }
  const px = spacingPx(tok);
  return px === undefined ? undefined : { value: px, unit: "px" };
}

const SIDE_MAP: Readonly<Record<string, string[]>> = {
  "": ["Top", "Right", "Bottom", "Left"], x: ["Left", "Right"], y: ["Top", "Bottom"], t: ["Top"], r: ["Right"], b: ["Bottom"], l: ["Left"],
};

function parseUtility(base: string, negative: boolean, custom: Readonly<Record<string, string>> | undefined): Parsed {
  const cls = base;

  // layout
  switch (cls) {
    case "flex": case "inline-flex": return one("flex", true);
    case "block": case "inline-block": return one("flex", false);
    case "flex-row": return one("direction", "row");
    case "flex-col": return one("direction", "column");
    case "flex-row-reverse": return one("direction", "row-reverse");
    case "flex-col-reverse": return one("direction", "column-reverse");
    case "flex-wrap": case "flex-wrap-reverse": return one("wrap", "wrap");
    case "flex-nowrap": return one("wrap", "nowrap");
    case "absolute": return unsupported("ABSOLUTE_POSITION");
    case "fixed": return unsupported("FIXED_POSITION");
    case "sticky": return unsupported("STICKY_POSITION");
    case "grid": case "inline-grid": return unsupported("GRID_LAYOUT");
    case "hidden": case "invisible": case "sr-only": return unsupported("HIDDEN_VARIANT");
    case "transform": case "transform-gpu": case "transform-none": return unsupported("TRANSFORM");
    case "mx-auto": return one("mxAuto", true);
    case "uppercase": return one("textTransform", "uppercase");
    case "lowercase": return one("textTransform", "lowercase");
    case "capitalize": return one("textTransform", "capitalize");
    case "normal-case": return one("textTransform", "none");
    case "italic": return one("fontStyle", "italic");
    case "not-italic": return one("fontStyle", "normal");
    case "border": return one("borderWidth", 1);
    case "rounded": return one("radius", 4);
    case "shadow": return one("shadow", SHADOWS[""]);
    case "overflow-hidden": return one("overflow", "hidden");
    case "overflow-auto": case "overflow-scroll": return one("overflow", "auto");
    case "overflow-visible": return one("overflow", "visible");
    case "border-solid": case "border-dashed": case "border-dotted": case "border-double":
      return one("borderStyle", cls.slice("border-".length));
    default:
  }
  if (IGNORED_EXACT.has(cls)) return IGNORED;

  if (/^(?:inset|top|right|bottom|left)-/.test(cls) || /^-?(?:inset|top|right|bottom|left)-/.test(cls)) return unsupported("POSITION_OFFSET");
  if (/^(?:grid-(?:cols|rows|flow)|col-(?:span|start|end)|row-(?:span|start|end)|auto-(?:cols|rows))-/.test(cls)) return unsupported("GRID_LAYOUT");
  if (/^(?:rotate|scale|translate|skew)(?:-[xy])?-/.test(cls)) return unsupported("TRANSFORM");

  let m: RegExpExecArray | null;

  // items / justify
  if ((m = /^items-(start|center|end|stretch)$/.exec(cls))) return one("alignItems", m[1]);
  if (cls === "items-flex-start") return one("alignItems", "start");
  if (cls === "items-flex-end") return one("alignItems", "end");
  if ((m = /^justify-(start|center|end|between|around|evenly)$/.exec(cls))) {
    const v = m[1];
    return one("justify", v === "between" ? "space-between" : v === "around" ? "space-around" : v === "evenly" ? "space-evenly" : v);
  }
  if (cls === "justify-normal" || cls === "justify-stretch") return IGNORED;

  // gap / space
  if ((m = /^gap(?:-([xy]))?-(.+)$/.exec(cls))) {
    const px = spacingPx(m[2] ?? "");
    if (px === undefined) return UNKNOWN;
    if (m[1] === "x") return one("gapColumn", px, 1);
    if (m[1] === "y") return one("gapRow", px, 1);
    return decls({ prop: "gapRow", value: px, rank: 0 }, { prop: "gapColumn", value: px, rank: 0 });
  }
  if ((m = /^space-([xy])-(.+)$/.exec(cls))) {
    const px = spacingPx(m[2] ?? "");
    if (px === undefined) return UNKNOWN;
    return one(m[1] === "x" ? "gapColumn" : "gapRow", px, 0);
  }

  // padding
  if ((m = /^p([xytrbl]?)-(.+)$/.exec(cls))) {
    const px = spacingPx(m[2] ?? "");
    if (px === undefined) return UNKNOWN;
    if (negative) return UNKNOWN;
    const sides = SIDE_MAP[m[1] ?? ""] ?? [];
    const rank = m[1] === "" ? 0 : m[1] === "x" || m[1] === "y" ? 1 : 2;
    return decls(...sides.map((s) => ({ prop: `padding${s}`, value: px, rank })));
  }
  // margin: non-negative values map like padding; `auto` (except mx-auto) and negatives only set marginSet
  if ((m = /^m([xytrbl]?)-(.+)$/.exec(cls))) {
    const v = m[2] ?? "";
    if (v === "auto") return one("marginSet", true);
    const px = spacingPx(v);
    if (px === undefined) return UNKNOWN;
    if (negative) return one("marginSet", true);
    const sides = SIDE_MAP[m[1] ?? ""] ?? [];
    const rank = m[1] === "" ? 0 : m[1] === "x" || m[1] === "y" ? 1 : 2;
    return decls(...sides.map((s) => ({ prop: `margin${s}`, value: px, rank })));
  }

  // sizes
  if ((m = /^w-(.+)$/.exec(cls))) {
    const w = widthOf(m[1] ?? "");
    return w ? one("width", w) : UNKNOWN;
  }
  if ((m = /^max-w-(.+)$/.exec(cls))) {
    const v = m[1] ?? "";
    if (v === "full") return one("maxWidth", { value: 100, unit: "%" });
    if (Object.prototype.hasOwnProperty.call(MAX_W, v)) return one("maxWidth", { value: MAX_W[v] ?? 0, unit: "px" });
    const w = /^\[/.test(v) ? widthOf(v) : undefined;
    return w ? one("maxWidth", w) : UNKNOWN;
  }
  if ((m = /^min-h-(.+)$/.exec(cls))) {
    const h = heightOf(m[1] ?? "");
    return h ? one("minHeight", h) : UNKNOWN;
  }
  if ((m = /^h-(.+)$/.exec(cls))) {
    const h = heightOf(m[1] ?? "");
    return h ? one("height", h) : UNKNOWN;
  }

  // text
  if ((m = /^text-(left|center|right|justify|start|end)$/.exec(cls))) {
    const v = m[1];
    return one("textAlign", v === "left" ? "start" : v === "right" ? "end" : v);
  }
  if ((m = /^text-(xs|sm|base|lg|xl|2xl|3xl|4xl|5xl|6xl|7xl|8xl|9xl)$/.exec(cls))) {
    const entry = FONT_SIZES[m[1] ?? ""];
    if (!entry) return UNKNOWN;
    const lh: Length = entry[1] === 0 ? { value: 1, unit: "em" } : { value: round4(entry[1] / entry[0]), unit: "em" };
    return decls({ prop: "fontSize", value: entry[0], rank: 0 }, { prop: "lineHeight", value: lh, rank: 0 });
  }
  if ((m = /^text-(\[.+\])$/.exec(cls))) {
    const arb = parseArbitrary(m[1] ?? "");
    if (arb) {
      if (arb.unit === "px") return one("fontSize", round4(arb.value));
      if (arb.unit === "rem" || arb.unit === "em") return one("fontSize", round4(arb.value * 16));
      return UNKNOWN;
    }
  }
  if ((m = /^font-(thin|extralight|light|normal|medium|semibold|bold|extrabold|black)$/.exec(cls))) return one("fontWeight", FONT_WEIGHTS[m[1] ?? ""]);
  if ((m = /^font-\[(\d{3})\]$/.exec(cls))) {
    const w = Number(m[1]);
    return w >= 100 && w <= 900 && w % 100 === 0 ? one("fontWeight", w) : UNKNOWN;
  }
  if ((m = /^leading-(.+)$/.exec(cls))) {
    const v = m[1] ?? "";
    if (Object.prototype.hasOwnProperty.call(LEADING, v)) return one("lineHeight", { value: LEADING[v] ?? 1, unit: "em" }, 1);
    const arb = parseArbitrary(v);
    if (arb) {
      if (arb.unit === "") return one("lineHeight", { value: round4(arb.value), unit: "em" }, 1);
      if (arb.unit === "px") return one("lineHeight", { value: round4(arb.value), unit: "px" }, 1);
      if (arb.unit === "rem" || arb.unit === "em") return one("lineHeight", { value: round4(arb.value * 16), unit: "px" }, 1);
      return UNKNOWN;
    }
    const px = spacingPx(v);
    return px === undefined ? UNKNOWN : one("lineHeight", { value: px, unit: "px" }, 1);
  }
  if ((m = /^tracking-(.+)$/.exec(cls))) {
    const v = m[1] ?? "";
    if (Object.prototype.hasOwnProperty.call(TRACKING, v)) return one("letterSpacing", { value: TRACKING[v] ?? 0, unit: "em" });
    const arb = parseArbitrary(v);
    if (arb && arb.unit === "px") return one("letterSpacing", { value: round4(arb.value), unit: "px" });
    if (arb && arb.unit === "em") return one("letterSpacing", { value: round4(arb.value), unit: "em" });
    return UNKNOWN;
  }

  // rounded / border
  if (/^rounded-(?:t|b|l|r|tl|tr|bl|br|s|e|ss|se|es|ee)(?:-|$)/.test(cls)) return unsupported("PARTIAL_RADIUS");
  if ((m = /^rounded-(none|sm|md|lg|xl|2xl|3xl|full)$/.exec(cls))) return one("radius", RADII[m[1] ?? ""]);
  if ((m = /^rounded-(\[.+\])$/.exec(cls))) {
    const arb = parseArbitrary(m[1] ?? "");
    if (arb && arb.unit === "px") return one("radius", round4(arb.value));
    if (arb && (arb.unit === "rem" || arb.unit === "em")) return one("radius", round4(arb.value * 16));
    return UNKNOWN;
  }
  if (/^border-(?:t|b|l|r|x|y|s|e)(?:-|$)/.test(cls)) return unsupported("PARTIAL_BORDER");
  if ((m = /^border-(0|2|4|8)$/.exec(cls))) return one("borderWidth", Number(m[1]));
  if ((m = /^border-(\[\d+px\])$/.exec(cls))) {
    const arb = parseArbitrary(m[1] ?? "");
    return arb ? one("borderWidth", round4(arb.value)) : UNKNOWN;
  }
  if ((m = /^opacity-(\d{1,3})$/.exec(cls))) {
    const n = Number(m[1]);
    return n <= 100 ? one("opacity", round4(n / 100)) : UNKNOWN;
  }
  if ((m = /^shadow-(sm|md|lg|xl|2xl|none)$/.exec(cls))) return one("shadow", SHADOWS[m[1] ?? ""] ?? undefined);
  if ((m = /^object-(cover|contain|fill)$/.exec(cls))) return one("objectFit", m[1]);

  // colours (after every named text-/border- utility above)
  if ((m = /^text-(.+)$/.exec(cls))) {
    const c = colorOf(m[1] ?? "", custom);
    return c ? one("color", c) : UNKNOWN;
  }
  if ((m = /^bg-(.+)$/.exec(cls))) {
    const c = colorOf(m[1] ?? "", custom);
    // bg-* that is not a colour (gradient, image, size) is not mapped: unknown, never guessed.
    return c ? one("background", c) : UNKNOWN;
  }
  if ((m = /^border-(.+)$/.exec(cls))) {
    const c = colorOf(m[1] ?? "", custom);
    return c ? one("borderColor", c) : UNKNOWN;
  }

  for (const p of IGNORED_PREFIX) if (cls.startsWith(p)) return IGNORED;
  return UNKNOWN;
}

// ───────────────────────────── resolver ─────────────────────────────

interface Entry {
  bp: number;
  index: number;
  decl: Decl;
}

/** Resolves Tailwind classes to effective values at 390 / 768 / 1440 px. */
export function resolveTailwind(classes: string | readonly string[], opts: TailwindOptions = {}): TailwindResolution {
  const list: string[] = (typeof classes === "string" ? classes.split(/\s+/) : Array.from(classes)).filter((c) => c.length > 0);
  const unknown: string[] = [];
  const ignored: string[] = [];
  const unsupportedList: UnsupportedClass[] = [];
  const seenUnknown = new Set<string>();
  const seenIgnored = new Set<string>();
  const seenUnsupported = new Set<string>();
  const entries: Entry[] = [];

  const markUnsupported = (cls: string, code: string): void => {
    const key = `${cls}|${code}`;
    if (seenUnsupported.has(key)) return;
    seenUnsupported.add(key);
    unsupportedList.push({ cls, code });
  };

  list.forEach((raw, index) => {
    const parts = splitVariants(raw);
    let utility = parts[parts.length - 1] ?? "";
    const variants = parts.slice(0, -1);
    if (utility.startsWith("!")) utility = utility.slice(1);
    const negative = utility.startsWith("-");
    const base = negative ? utility.slice(1) : utility;
    let bp = 0;
    let stateVariant = false;
    for (const v of variants) {
      if (Object.prototype.hasOwnProperty.call(BREAKPOINTS, v)) bp = Math.max(bp, BREAKPOINTS[v] ?? 0);
      else stateVariant = true;
    }
    const parsed = parseUtility(base, negative, opts.customColors);
    if (stateVariant) {
      // hover:, focus:, dark:, max-md:, group-hover: ... A state variant never changes the resting layout.
      markUnsupported(raw, parsed.kind === "unsupported" ? parsed.code : "STATE_VARIANT");
      return;
    }
    if (negative && parsed.kind !== "unsupported") {
      // A negative value is a margin or an offset; neither is mapped.
      if (/^(?:m[xytrbl]?|translate|rotate|scale|skew|top|left|right|bottom|inset|z|order|space)/.test(base)) {
        if (/^(?:translate|rotate|scale|skew)/.test(base)) markUnsupported(raw, "TRANSFORM");
        else if (/^(?:top|left|right|bottom|inset)/.test(base)) markUnsupported(raw, "POSITION_OFFSET");
        else {
          if (!seenIgnored.has(raw)) {
            seenIgnored.add(raw);
            ignored.push(raw);
          }
          if (/^m[xytrbl]?-/.test(base)) entries.push({ bp, index, decl: { prop: "marginSet", value: true, rank: 0 } });
        }
        return;
      }
    }
    if (parsed.kind === "unsupported") {
      markUnsupported(raw, parsed.code);
      return;
    }
    if (parsed.kind === "unknown") {
      if (!seenUnknown.has(raw)) {
        seenUnknown.add(raw);
        unknown.push(raw);
      }
      return;
    }
    if (parsed.kind === "ignored") {
      if (!seenIgnored.has(raw)) {
        seenIgnored.add(raw);
        ignored.push(raw);
      }
      return;
    }
    for (const decl of parsed.decls) entries.push({ bp, index, decl });
  });

  entries.sort((a, b) => a.bp - b.bp || a.decl.rank - b.decl.rank || a.index - b.index);

  const effective = { mobile: {}, tablet: {}, desktop: {} } as Record<Viewport, ResolvedProps>;
  for (const vp of VIEWPORTS) {
    const width = VIEWPORT_WIDTHS[vp];
    const props: Record<string, unknown> = {};
    for (const e of entries) {
      if (e.bp > width) continue;
      if (e.decl.value === undefined) delete props[e.decl.prop];
      else props[e.decl.prop] = e.decl.value;
    }
    effective[vp] = props as ResolvedProps;
  }
  return { effective, unknown, unsupported: unsupportedList, ignored };
}
