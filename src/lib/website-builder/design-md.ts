/**
 * Deterministic DESIGN.md reader. Pure: no I/O, no AI, never throws.
 *
 * The Markdown is untrusted reference data. This module only reads values out of it and every value that can end up in
 * CSS goes through sanitizeCssColor / sanitizeFontFamily (or a unit whitelist for radii). Nothing in the document is
 * ever treated as an instruction.
 */
import type {
  DesignColorToken,
  DesignFontToken,
  DesignNamedValue,
  DesignOverrides,
  DesignPreview,
  DesignScaleRow,
  DesignTheme,
  DesignTokenStatus,
  DesignTokens,
} from "./design-library-types";

const MAX_COLORS = 200;
const MAX_FONTS = 20;
const MAX_ROWS = 100;
const MAX_SECTIONS = 100;

const DEFAULT_FONT = "Inter";
const DEFAULT_RADIUS = "8px";

// ───────────────────────────── sanitizers ─────────────────────────────

const HEX_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const RGB_RE = /^rgba?\(([0-9.,% /]+)\)$/i;

/** A CSS colour the app is willing to put in a style attribute, or null. Only `#hex` and `rgb()/rgba()` of plain numbers pass. */
export function sanitizeCssColor(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  if (s.length === 0 || s.length > 64) return null;
  if (HEX_RE.test(s)) return s.toLowerCase();
  const m = RGB_RE.exec(s);
  if (!m) return null;
  const nums = m[1].match(/\d*\.?\d+/g);
  if (!nums || (nums.length !== 3 && nums.length !== 4)) return null;
  // Every character must belong to a number or a separator: no stray dots such as "1..2".
  if (/\.{2,}|\d\.\d*\./.test(m[1])) return null;
  return s;
}

// Built from a string: the project's TypeScript target does not allow the /u flag in a literal.
const FONT_DISALLOWED = new RegExp("[^\\p{L}\\p{N} -]", "gu");

/** A font family reduced to letters, digits, spaces and hyphens, at most 60 characters. Empty when nothing is left. */
export function sanitizeFontFamily(v: unknown): string {
  if (typeof v !== "string") return "";
  return v
    .replace(FONT_DISALLOWED, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60)
    .trim();
}

function sanitizeRadius(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  return /^\d{1,4}(?:\.\d{1,3})?(?:px|rem|em)$/.test(s) ? s : null;
}

// ───────────────────────────── colour maths ─────────────────────────────

type Rgb = [number, number, number];

function toRgb(c: string): Rgb | null {
  if (c.startsWith("#")) {
    let h = c.slice(1);
    if (h.length === 3 || h.length === 4) h = h.split("").map((x) => x + x).join("");
    const n = (i: number) => parseInt(h.slice(i, i + 2), 16);
    const rgb: Rgb = [n(0), n(2), n(4)];
    return rgb.some((x) => Number.isNaN(x)) ? null : rgb;
  }
  const m = RGB_RE.exec(c);
  if (!m) return null;
  const nums = m[1].match(/\d*\.?\d+%?/g);
  if (!nums || nums.length < 3) return null;
  const rgb = nums.slice(0, 3).map((t) => {
    const x = parseFloat(t);
    const v = t.endsWith("%") ? (x / 100) * 255 : x;
    return Math.max(0, Math.min(255, v));
  });
  return [rgb[0], rgb[1], rgb[2]];
}

function luminance([r, g, b]: Rgb): number {
  const f = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

function contrast(a: string, b: string): number {
  const ra = toRgb(a);
  const rb = toRgb(b);
  if (!ra || !rb) return 1;
  const la = luminance(ra);
  const lb = luminance(rb);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function hslSatLight([r, g, b]: Rgb): { s: number; l: number } {
  const R = r / 255, G = g / 255, B = b / 255;
  const max = Math.max(R, G, B);
  const min = Math.min(R, G, B);
  const l = (max + min) / 2;
  if (max === min) return { s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  return { s, l };
}

function blackOrWhiteFor(bg: string): string {
  return contrast("#000000", bg) >= contrast("#ffffff", bg) ? "#000000" : "#ffffff";
}

// ───────────────────────────── Markdown helpers ─────────────────────────────

interface Sub {
  title: string;
  lines: string[];
}

/** Splits lines on headings of the given prefix ("## " or "### "), ignoring headings inside fenced code blocks. */
function splitByHeading(lines: string[], prefix: string): Sub[] {
  const out: Sub[] = [{ title: "", lines: [] }];
  let fence = false;
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    if (!fence && line.startsWith(prefix)) {
      out.push({ title: line.slice(prefix.length).trim(), lines: [] });
    } else out[out.length - 1].lines.push(line);
  }
  return out;
}

function splitRow(line: string): string[] {
  let t = line.trim();
  if (t.startsWith("|")) t = t.slice(1);
  if (t.endsWith("|") && !t.endsWith("\\|")) t = t.slice(0, -1);
  const cells: string[] = [];
  let cur = "";
  for (let i = 0; i < t.length; i++) {
    if (t[i] === "\\" && t[i + 1] === "|") {
      cur += "|";
      i++;
    } else if (t[i] === "|") {
      cells.push(cur);
      cur = "";
    } else cur += t[i];
  }
  cells.push(cur);
  return cells.map(cleanCell);
}

function cleanCell(c: string): string {
  return c.replace(/`/g, "").replace(/\s+/g, " ").trim();
}

/** First Markdown table in the lines: lower-cased header cells and the body rows. */
function readTable(lines: string[]): { header: string[]; rows: string[][] } | null {
  let i = 0;
  while (i < lines.length && !lines[i].trim().startsWith("|")) i++;
  if (i >= lines.length) return null;
  const header = splitRow(lines[i]).map((h) => h.toLowerCase());
  i++;
  if (i < lines.length && splitRow(lines[i]).every((c) => /^:?-{1,}:?$/.test(c))) i++;
  const rows: string[][] = [];
  for (; i < lines.length; i++) {
    const l = lines[i];
    if (!l.trim().startsWith("|")) break;
    rows.push(splitRow(l));
  }
  return { header, rows };
}

function colIndex(header: string[], names: string[], fallback: number): number {
  for (const n of names) {
    const i = header.indexOf(n);
    if (i >= 0) return i;
  }
  return fallback;
}

/** `- **Key:** value` bullets as a map keyed by the lower-cased key. */
function readBullets(lines: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const l of lines) {
    const m = /^\s*[-*]\s+\*\*([^*]+?):\*\*\s*(.*)$/.exec(l);
    if (m && !(m[1].trim().toLowerCase() in out)) out[m[1].trim().toLowerCase()] = m[2].trim();
  }
  return out;
}

function dash(v: string): string {
  return v === "—" || v === "–" || v === "-" ? "" : v;
}

function emptyTokens(): DesignTokens {
  return {
    title: "", tagline: "", theme: null, overview: "", colors: [], fonts: [], typeScale: [], spacing: [], radius: [],
    density: "", sectionGap: "", elementGap: "", sections: [],
  };
}

// ───────────────────────────── parser ─────────────────────────────

/** Reads the tokens of one document. Anything that is missing or malformed is left empty; this never throws. */
export function parseDesignMd(md: string): DesignTokens {
  const t = emptyTokens();
  try {
    if (typeof md !== "string" || md.length === 0) return t;
    const lines = md.replace(/^﻿/, "").split(/\r?\n/);
    const top = splitByHeading(lines, "## ");
    const preface = top[0].lines;

    // Title: "# <Name> — Style Reference"
    const h1 = preface.find((l) => /^#\s+\S/.test(l));
    if (h1) t.title = h1.replace(/^#\s+/, "").replace(/\s+[—–-]\s+Style Reference\s*$/i, "").trim().slice(0, 200);
    const quote = preface.find((l) => /^>\s*\S/.test(l));
    if (quote) t.tagline = quote.replace(/^>\s*/, "").trim().slice(0, 300);
    const themeIdx = preface.findIndex((l) => /\*\*Theme:\*\*/i.test(l));
    if (themeIdx >= 0) {
      const m = /\*\*Theme:\*\*\s*(light|dark|mixed)/i.exec(preface[themeIdx]);
      if (m) t.theme = m[1].toLowerCase() as DesignTheme;
    }

    // Overview: first plain paragraph after the Theme line (or after the tagline) that is not the disclaimer.
    let start = themeIdx >= 0 ? themeIdx + 1 : quote ? preface.indexOf(quote) + 1 : h1 ? preface.indexOf(h1) + 1 : 0;
    while (start < preface.length) {
      while (start < preface.length && preface[start].trim() === "") start++;
      if (start >= preface.length) break;
      const para: string[] = [];
      while (start < preface.length && preface[start].trim() !== "") para.push(preface[start++]);
      const text = para.join(" ").trim();
      if (/^[#>|]|^[-*]\s/.test(text) || /^Source measurements are normalized/i.test(text)) continue;
      t.overview = text.slice(0, 2000);
      break;
    }

    t.sections = top.slice(1, MAX_SECTIONS + 1).map((s) => s.title.slice(0, 120));

    const findSection = (re: RegExp) => top.slice(1).find((s) => re.test(s.title));

    // Colours
    const colors = findSection(/tokens.*colou?rs?/i);
    if (colors) {
      const tbl = readTable(colors.lines);
      if (tbl) {
        const iName = colIndex(tbl.header, ["name"], 0);
        const iVal = colIndex(tbl.header, ["value"], 1);
        const iTok = colIndex(tbl.header, ["token"], 2);
        const iRole = colIndex(tbl.header, ["role"], 3);
        for (const r of tbl.rows) {
          const value = sanitizeCssColor(r[iVal]);
          if (!value) continue;
          const token = /^--[A-Za-z0-9_-]{1,80}$/.test(r[iTok] ?? "") ? r[iTok] : "";
          const c: DesignColorToken = { name: (r[iName] ?? "").slice(0, 80), value, token, role: (r[iRole] ?? "").slice(0, 400) };
          t.colors.push(c);
          if (t.colors.length >= MAX_COLORS) break;
        }
      }
    }

    // Typography
    const typo = findSection(/tokens.*typography/i);
    if (typo) {
      for (const sub of splitByHeading(typo.lines, "### ").slice(1)) {
        if (/^type scale/i.test(sub.title)) {
          const tbl = readTable(sub.lines);
          if (!tbl) continue;
          const ix = {
            role: colIndex(tbl.header, ["role"], 0), family: colIndex(tbl.header, ["family"], 1), weight: colIndex(tbl.header, ["weight"], 2),
            size: colIndex(tbl.header, ["size"], 3), lh: colIndex(tbl.header, ["line height"], 4),
            ls: colIndex(tbl.header, ["letter spacing"], 5), token: colIndex(tbl.header, ["token"], 6),
          };
          for (const r of tbl.rows.slice(0, MAX_ROWS)) {
            const row: DesignScaleRow = {
              role: dash(r[ix.role] ?? "").slice(0, 80), family: dash(r[ix.family] ?? "").slice(0, 80), weight: dash(r[ix.weight] ?? "").slice(0, 40),
              size: dash(r[ix.size] ?? "").slice(0, 40), lineHeight: dash(r[ix.lh] ?? "").slice(0, 40),
              letterSpacing: dash(r[ix.ls] ?? "").slice(0, 40), token: dash(r[ix.token] ?? "").slice(0, 80),
            };
            t.typeScale.push(row);
          }
          continue;
        }
        if (t.fonts.length >= MAX_FONTS) continue;
        // "### Family — description · `--font-token`": the family is what comes before the first dash.
        const family = cleanCell(sub.title.split(/\s[—–]\s/)[0].replace(/\s·\s.*$/, "")).slice(0, 80);
        if (!family) continue;
        const b = readBullets(sub.lines);
        const weights = (b["weights"] ?? "").match(/\d{2,4}/g)?.map(Number).filter((n) => n >= 1 && n <= 1000) ?? [];
        const f: DesignFontToken = {
          family, substitute: cleanCell(b["substitute"] ?? "").slice(0, 200), weights: weights.slice(0, 12), role: cleanCell(b["role"] ?? "").slice(0, 400),
        };
        t.fonts.push(f);
      }
    }

    // Spacing & shapes
    const shapes = findSection(/tokens.*spacing/i);
    if (shapes) {
      const dm = /\*\*Density:\*\*\s*(.+)/i.exec(shapes.lines.join("\n"));
      if (dm) t.density = cleanCell(dm[1]).slice(0, 40);
      for (const sub of splitByHeading(shapes.lines, "### ").slice(1)) {
        if (/^spacing/i.test(sub.title)) {
          const tbl = readTable(sub.lines);
          if (!tbl) continue;
          const iName = colIndex(tbl.header, ["name"], 0);
          const iVal = colIndex(tbl.header, ["value"], 1);
          const iTok = colIndex(tbl.header, ["token"], 2);
          for (const r of tbl.rows.slice(0, MAX_ROWS)) {
            const n: DesignNamedValue = { name: (r[iName] ?? "").slice(0, 80), value: (r[iVal] ?? "").slice(0, 40), token: (r[iTok] ?? "").slice(0, 80) };
            if (n.value) t.spacing.push(n);
          }
        } else if (/^(border )?radius/i.test(sub.title)) {
          const tbl = readTable(sub.lines);
          if (!tbl) continue;
          const iName = colIndex(tbl.header, ["element", "name"], 0);
          const iVal = colIndex(tbl.header, ["value"], 1);
          for (const r of tbl.rows.slice(0, MAX_ROWS)) {
            const n: DesignNamedValue = { name: (r[iName] ?? "").slice(0, 80), value: (r[iVal] ?? "").slice(0, 40), token: "" };
            if (n.value) t.radius.push(n);
          }
        } else if (/^layout/i.test(sub.title)) {
          const b = readBullets(sub.lines);
          t.sectionGap = cleanCell(b["section gap"] ?? "").slice(0, 40);
          t.elementGap = cleanCell(b["element gap"] ?? "").slice(0, 40);
        }
      }
    }
    return t;
  } catch {
    return t;
  }
}

/** PARSED when the document gave at least one colour and one font, PARTIAL otherwise. */
export function tokenStatusOf(tokens: DesignTokens): DesignTokenStatus {
  return tokens.colors.length >= 1 && tokens.fonts.length >= 1 ? "PARSED" : "PARTIAL";
}

// ───────────────────────────── preview ─────────────────────────────

const TEXT_ROLE = /text|heading|body|ink/i;

/** The handful of values a gallery card needs. Every colour in it has passed sanitizeCssColor. */
export function buildPreview(tokens: DesignTokens): DesignPreview {
  const cols = tokens.colors.filter((c) => sanitizeCssColor(c.value) !== null);
  const dark = tokens.theme === "dark";

  // background
  let background: string | null =
    cols.find((c) => /page background|canvas/i.test(c.role))?.value ?? cols.find((c) => /background/i.test(c.role))?.value ?? null;
  if (!background && cols.length) {
    const byLum = [...cols].sort((a, b) => luminance(toRgb(a.value) ?? [0, 0, 0]) - luminance(toRgb(b.value) ?? [0, 0, 0]));
    background = (dark ? byLum[0] : byLum[byLum.length - 1]).value;
  }
  if (!background) background = dark ? "#0a0a0a" : "#ffffff";
  const bg = background;

  // text
  const textCands = cols.filter((c) => TEXT_ROLE.test(c.role));
  let text = textCands.sort((a, b) => contrast(b.value, bg) - contrast(a.value, bg))[0]?.value ?? null;
  if (!text) text = blackOrWhiteFor(bg);

  const mutedText = cols.find((c) => /secondary|muted|supporting/i.test(c.role) && contrast(c.value, bg) >= 3)?.value ?? text;
  const surface = cols.find((c) => /card|surface|panel/i.test(c.role) && c.value !== bg)?.value ?? bg;
  const border = cols.find((c) => /border|divider|hairline/i.test(c.role))?.value ?? mutedText;

  // accent: most saturated colour that is readable on the background and is not a plain text colour
  let accent: string | null = null;
  let best = -1;
  for (const c of cols) {
    if (contrast(c.value, bg) < 3) continue;
    if (TEXT_ROLE.test(c.role) && !/button|cta|accent|link|brand|action|highlight/i.test(c.role)) continue;
    const rgb = toRgb(c.value);
    if (!rgb) continue;
    const { s, l } = hslSatLight(rgb);
    const score = s * (1 - Math.abs(l - 0.5));
    if (score > best) {
      best = score;
      accent = c.value;
    }
  }
  if (!accent) accent = text;

  const palette: string[] = [];
  for (const c of cols) {
    if (!palette.includes(c.value)) palette.push(c.value);
    if (palette.length >= 8) break;
  }

  const fonts = tokens.fonts.map((f) => ({ family: sanitizeFontFamily(f.family), role: f.role })).filter((f) => f.family);
  const headingFont = fonts[0]?.family || DEFAULT_FONT;
  const bodyFont = fonts.find((f) => /body/i.test(f.role))?.family || fonts[0]?.family || DEFAULT_FONT;

  const radius = sanitizeRadius(tokens.radius.find((r) => /^cards?$/i.test(r.name.trim()))?.value) ?? DEFAULT_RADIUS;
  const buttonRadius = sanitizeRadius(tokens.radius.find((r) => /^buttons?$/i.test(r.name.trim()))?.value) ?? radius;

  return { background: bg, surface, text, mutedText, accent, accentText: blackOrWhiteFor(accent), border, palette, headingFont, bodyFont, radius, buttonRadius };
}

const OVERRIDE_COLOR_KEYS = ["background", "surface", "text", "mutedText", "accent", "accentText", "border"] as const;

/** Cleans overrides: colours through sanitizeCssColor, fonts through sanitizeFontFamily. Invalid entries are dropped. */
export function sanitizeOverrides(o: unknown): DesignOverrides {
  const out: DesignOverrides = {};
  if (!o || typeof o !== "object") return out;
  const src = o as Record<string, unknown>;
  for (const k of ["headingFont", "bodyFont"] as const) {
    const f = sanitizeFontFamily(src[k]);
    if (f) out[k] = f;
  }
  const colors = src.colors;
  if (colors && typeof colors === "object") {
    const cleaned: NonNullable<DesignOverrides["colors"]> = {};
    for (const k of OVERRIDE_COLOR_KEYS) {
      const c = sanitizeCssColor((colors as Record<string, unknown>)[k]);
      if (c) cleaned[k] = c;
    }
    if (Object.keys(cleaned).length) out.colors = cleaned;
  }
  return out;
}

/** The preview with brand overrides on top. Overrides are re-sanitised here, so a stored value can never reach CSS unchecked. */
export function applyOverrides(preview: DesignPreview, overrides: DesignOverrides | null | undefined): DesignPreview {
  const o = sanitizeOverrides(overrides);
  const next: DesignPreview = { ...preview, palette: [...preview.palette] };
  if (o.headingFont) next.headingFont = o.headingFont;
  if (o.bodyFont) next.bodyFont = o.bodyFont;
  if (o.colors) {
    for (const k of OVERRIDE_COLOR_KEYS) {
      const v = o.colors[k];
      if (v) next[k] = v;
    }
    // A new accent without its own text colour gets the black or white that reads best on it.
    if (o.colors.accent && !o.colors.accentText) next.accentText = blackOrWhiteFor(o.colors.accent);
  }
  return next;
}
