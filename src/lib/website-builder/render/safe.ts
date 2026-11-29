/**
 * Output safety helpers of the preview renderer. Every value that reaches HTML or CSS goes through one
 * of these functions: text is escaped, CSS values are rebuilt from validated numbers, units and colours
 * (anything else is dropped), font names are cut down to letters, digits, spaces and hyphens.
 * Pure: no DOM, no Node APIs.
 */
import { isAllowedUrl } from "../tree/text";

export function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** A finite number as CSS text: at most 4 decimals, no exponent, -0 becomes 0. */
export function cssNum(n: unknown): string | undefined {
  if (typeof n !== "number" || !isFinite(n) || Math.abs(n) > 100000) return undefined;
  const r = Math.round(n * 10000) / 10000;
  return String(r === 0 ? 0 : r);
}

export const CSS_UNITS: readonly string[] = ["px", "%", "em", "rem", "vw", "vh"];

export function cssUnit(unit: unknown, allowed: readonly string[] = CSS_UNITS): string | undefined {
  return typeof unit === "string" && allowed.indexOf(unit) !== -1 ? unit : undefined;
}

/** `{value, unit}` as "24px". */
export function cssLength(v: unknown, allowed: readonly string[] = CSS_UNITS): string | undefined {
  if (typeof v !== "object" || v === null) return undefined;
  const rec = v as Record<string, unknown>;
  const n = cssNum(rec.value);
  const u = cssUnit(rec.unit, allowed);
  return n !== undefined && u !== undefined ? n + u : undefined;
}

/** A number and a unit, both validated. */
export function cssSized(value: number, unit: string | undefined): string | undefined {
  const n = cssNum(value);
  const u = cssUnit(unit === undefined ? "px" : unit);
  return n !== undefined && u !== undefined ? n + u : undefined;
}

/** `{top,right,bottom,left,unit?}` as "t r b l". */
export function cssBox(v: unknown): string | undefined {
  if (typeof v !== "object" || v === null) return undefined;
  const rec = v as Record<string, unknown>;
  const unit = rec.unit === undefined ? "px" : cssUnit(rec.unit);
  if (unit === undefined) return undefined;
  const sides: string[] = [];
  const names = ["top", "right", "bottom", "left"];
  for (let i = 0; i < names.length; i++) {
    const n = cssNum(rec[names[i] as string]);
    if (n === undefined) return undefined;
    sides.push(n + unit);
  }
  return sides.join(" ");
}

const COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

/** Strict colour: #RGB, #RGBA, #RRGGBB or #RRGGBBAA. Anything else is dropped. */
export function cssColor(v: unknown): string | undefined {
  return typeof v === "string" && COLOR_RE.test(v) ? v.toUpperCase() : undefined;
}

const GENERIC_FAMILIES: readonly string[] = ["serif", "sans-serif", "monospace", "cursive", "fantasy", "system-ui"];

/** Letters, digits, spaces and hyphens only (ASCII). Empty result means "no font". */
export function cleanFontName(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const name = v.replace(/[^A-Za-z0-9 \-]/g, "").replace(/ +/g, " ").trim().slice(0, 60);
  return name.length > 0 ? name : undefined;
}

export function isGenericFamily(name: string): boolean {
  return GENERIC_FAMILIES.indexOf(name.toLowerCase()) !== -1;
}

/** href: http, https, mailto, tel, "#anchor" or a root-relative path. Everything else is dropped. */
export function safeHref(url: unknown): string | undefined {
  if (typeof url !== "string" || !isAllowedUrl(url)) return undefined;
  if (url.charAt(0) === "#" || (url.charAt(0) === "/" && url.charAt(1) !== "/")) return url;
  const m = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(url);
  if (!m) return undefined;
  const scheme = (m[1] as string).toLowerCase();
  return scheme === "http" || scheme === "https" || scheme === "mailto" || scheme === "tel" ? url : undefined;
}

const DATA_IMAGE_RE = /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/;

/** Asset URL: http(s), a root-relative path, or a base64 data:image. No quotes, parentheses, spaces or angle brackets. */
export function safeAssetUrl(url: unknown): string | undefined {
  if (typeof url !== "string" || url.length === 0 || url.length > 2000000) return undefined;
  if (DATA_IMAGE_RE.test(url)) return url;
  if (url.length > 4096 || /[\u0000- \u007f-\u009f"'()<>\\`]/.test(url)) return undefined;
  if (/^https?:\/\/[^/?#]+/i.test(url)) return url;
  if (url.charAt(0) === "/" && url.charAt(1) !== "/") return url;
  return undefined;
}

/** CSS id / class token. */
export function safeToken(v: unknown): string | undefined {
  return typeof v === "string" && /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/.test(v) ? v : undefined;
}

/** Node ids are 7 hex digits in practice; anything else is flattened so it cannot break an attribute or selector. */
export function safeId(id: string): string {
  return id.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 64);
}
