/** Value checks for one catalogue field (V-020, V-021, V-022, V-023, V-044, V-045, V-050, V-051, V-053). */
import type { FieldSpec } from "./catalogue";
import { hasMax4Decimals, hasOwn, isRecord } from "./guards";
import { isBundledIcon } from "./icons-fa5";
import { isNodeId } from "./ids";
import { findTextViolations, isAllowedUrl } from "./text";
import { TREE_LIMITS } from "./types";

/** Elementor's font list, as far as COMPONENT_SCHEMA F14 verified it. */
export const DEFAULT_FONTS: ReadonlySet<string> = new Set([
  "Kanit", "Prompt", "Sarabun", "IBM Plex Sans Thai", "Noto Sans Thai", "Noto Serif Thai", "Anuphan",
  "Bai Jamjuree", "Mitr", "Chakra Petch", "Inter", "Manrope", "Poppins", "DM Sans",
]);

/** Keys that are never allowed anywhere in content/style/advanced/responsive (V-050). */
export const FORBIDDEN_KEYS: ReadonlySet<string> = new Set([
  "__dynamic__", "custom_css", "customCss", "_attributes", "custom_attributes", "customAttributes",
]);

export type TextMode = "editor" | "ai" | "import" | "compile";

export interface FieldCtx {
  report(code: string, path: string): void;
  fonts: ReadonlySet<string>;
  /** Upper-case #RRGGBB(AA) values that are in the project palette. */
  palette: ReadonlySet<string>;
  textMode: TextMode;
}

const COLOR_RE = /^#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?$/;
const CSS_ID_RE = /^[a-z][a-z0-9-]{0,49}$/;
const CSS_CLASS_RE = /^[a-z][a-z0-9-]{0,39}$/;
const PAGE_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const ICON_RE = /^(fas|far|fab) fa-[a-z0-9]+(?:-[a-z0-9]+){0,5}$/;
const ICON_LIBRARY: Readonly<Record<string, string>> = { fas: "fa-solid", far: "fa-regular", fab: "fa-brands" };

function textViolationCode(mode: TextMode): string {
  if (mode === "editor") return "E-051";
  if (mode === "compile") return "E-052";
  return "W-051"; // ai / import: the caller removes the markup and reports it
}

function checkKeys(value: Record<string, unknown>, allowed: readonly string[], path: string, ctx: FieldCtx): void {
  for (const key of Object.keys(value)) {
    if (FORBIDDEN_KEYS.has(key)) ctx.report("E-050", `${path}.${key}`);
    else if (!allowed.includes(key)) ctx.report("E-020", `${path}.${key}`);
  }
}

/** Number check shared by all numeric fields: finite, <= 4 decimals, optional range. */
function checkNumber(value: unknown, path: string, ctx: FieldCtx, min: number, max: number, integer = false): value is number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    ctx.report("E-023", path);
    return false;
  }
  if (!hasMax4Decimals(value) || (integer && !Number.isInteger(value)) || value < min || value > max) {
    ctx.report("E-023", path);
    return false;
  }
  return true;
}

function checkColor(value: unknown, path: string, ctx: FieldCtx): void {
  if (typeof value !== "string" || !COLOR_RE.test(value)) {
    ctx.report("E-020", path);
    return;
  }
  if (!ctx.palette.has(value.toUpperCase())) ctx.report("W-044", path);
}

function checkUnit(unit: unknown, units: readonly string[], path: string, ctx: FieldCtx): void {
  if (typeof unit !== "string" || !units.includes(unit)) ctx.report("E-023", path);
}

function checkTypography(value: unknown, path: string, ctx: FieldCtx): void {
  if (!isRecord(value)) {
    ctx.report("E-020", path);
    return;
  }
  checkKeys(value, ["fontFamily", "fontWeight", "fontSize", "lineHeight", "letterSpacing", "textTransform", "fontStyle"], path, ctx);
  const sub = (key: string): unknown => (hasOwn(value, key) ? value[key] : undefined);
  const family = sub("fontFamily");
  if (family !== undefined) {
    if (typeof family !== "string" || family.length === 0 || family.length > 100) ctx.report("E-021", `${path}.fontFamily`);
    else if (!ctx.fonts.has(family)) ctx.report("E-045", `${path}.fontFamily`);
  }
  const weight = sub("fontWeight");
  if (weight !== undefined && !(typeof weight === "number" && Number.isInteger(weight) && weight >= 100 && weight <= 900 && weight % 100 === 0)) {
    ctx.report("E-020", `${path}.fontWeight`);
  }
  const lengths: [string, readonly string[], number, number][] = [
    ["fontSize", ["px", "em", "rem", "vw"], 1, 1000],
    ["lineHeight", ["em", "px", "rem"], 0.1, 1000],
    ["letterSpacing", ["px", "em"], -100, 100],
  ];
  for (const [key, units, min, max] of lengths) {
    const v = sub(key);
    if (v !== undefined) checkLength(v, `${path}.${key}`, ctx, units, min, max);
  }
  const transform = sub("textTransform");
  if (transform !== undefined && !(typeof transform === "string" && ["none", "uppercase", "lowercase", "capitalize"].includes(transform))) {
    ctx.report("E-020", `${path}.textTransform`);
  }
  const style = sub("fontStyle");
  if (style !== undefined && !(typeof style === "string" && ["normal", "italic"].includes(style))) ctx.report("E-020", `${path}.fontStyle`);
}

function checkLength(value: unknown, path: string, ctx: FieldCtx, units: readonly string[], min: number, max: number): void {
  if (!isRecord(value)) {
    ctx.report("E-020", path);
    return;
  }
  checkKeys(value, ["value", "unit"], path, ctx);
  checkNumber(value.value, `${path}.value`, ctx, min, max);
  checkUnit(value.unit, units, `${path}.unit`, ctx);
}

function checkLink(value: unknown, path: string, ctx: FieldCtx): void {
  if (!isRecord(value)) {
    ctx.report("E-020", path);
    return;
  }
  for (const key of Object.keys(value)) {
    if (key === "custom_attributes" || key === "customAttributes") {
      if (value[key] !== "") ctx.report("E-050", `${path}.${key}`);
    } else if (FORBIDDEN_KEYS.has(key)) {
      ctx.report("E-050", `${path}.${key}`);
    } else if (!["url", "pageId", "newTab", "nofollow"].includes(key)) {
      ctx.report("E-020", `${path}.${key}`);
    }
  }
  const hasUrl = hasOwn(value, "url");
  const hasPage = hasOwn(value, "pageId");
  if (hasUrl === hasPage) ctx.report("E-020", path); // exactly one of url / pageId
  if (hasUrl) {
    const url = value.url;
    if (typeof url !== "string") ctx.report("E-020", `${path}.url`);
    else if (url.length > 2048) ctx.report("E-021", `${path}.url`);
    else if (!isAllowedUrl(url)) ctx.report("E-053", `${path}.url`);
  }
  if (hasPage && !(typeof value.pageId === "string" && PAGE_ID_RE.test(value.pageId))) ctx.report("E-053", `${path}.pageId`);
  for (const flag of ["newTab", "nofollow"]) {
    if (hasOwn(value, flag) && typeof value[flag] !== "boolean") ctx.report("E-020", `${path}.${flag}`);
  }
}

/** Checks one value against its field spec and reports issues through `ctx`. */
export function validateFieldValue(spec: FieldSpec, value: unknown, path: string, ctx: FieldCtx): void {
  const kind = spec.kind;
  switch (kind.k) {
    case "enum":
      if (typeof value !== "string" || !kind.values.includes(value)) ctx.report("E-020", path);
      return;
    case "text": {
      if (typeof value !== "string") {
        ctx.report("E-020", path);
        return;
      }
      if (spec.required && value.length === 0) ctx.report("E-020", path);
      if (value.length > kind.max) ctx.report("E-021", path);
      if (value !== value.normalize("NFC")) ctx.report("E-021", path);
      if (findTextViolations(value, kind.cls).length > 0) ctx.report(textViolationCode(ctx.textMode), path);
      return;
    }
    case "length":
      checkLength(value, path, ctx, kind.units, kind.min ?? 0, kind.max ?? 10000);
      return;
    case "box": {
      if (!isRecord(value)) {
        ctx.report("E-020", path);
        return;
      }
      checkKeys(value, ["top", "right", "bottom", "left", "unit"], path, ctx);
      for (const side of ["top", "right", "bottom", "left"]) {
        if (!hasOwn(value, side)) ctx.report("E-020", `${path}.${side}`);
        else checkNumber(value[side], `${path}.${side}`, ctx, kind.allowNegative ? -10000 : 0, 10000);
      }
      if (hasOwn(value, "unit")) checkUnit(value.unit, kind.units, `${path}.unit`, ctx);
      return;
    }
    case "gap": {
      if (!isRecord(value)) {
        ctx.report("E-020", path);
        return;
      }
      checkKeys(value, ["row", "column", "unit"], path, ctx);
      for (const key of ["row", "column"]) {
        if (!hasOwn(value, key)) ctx.report("E-020", `${path}.${key}`);
        else checkNumber(value[key], `${path}.${key}`, ctx, 0, 10000);
      }
      if (hasOwn(value, "unit")) checkUnit(value.unit, ["px"], `${path}.unit`, ctx);
      return;
    }
    case "color":
      checkColor(value, path, ctx);
      return;
    case "typography":
      checkTypography(value, path, ctx);
      return;
    case "border": {
      if (!isRecord(value)) {
        ctx.report("E-020", path);
        return;
      }
      checkKeys(value, ["style", "width"], path, ctx);
      if (!(typeof value.style === "string" && ["solid", "dashed", "dotted", "double"].includes(value.style))) ctx.report("E-020", `${path}.style`);
      const w = value.width;
      if (isRecord(w)) validateFieldValue({ kind: { k: "box", units: ["px"] } }, w, `${path}.width`, ctx);
      else checkNumber(w, `${path}.width`, ctx, 0, 100);
      return;
    }
    case "shadow": {
      if (!isRecord(value)) {
        ctx.report("E-020", path);
        return;
      }
      checkKeys(value, ["x", "y", "blur", "spread", "color"], path, ctx);
      checkNumber(value.x, `${path}.x`, ctx, -500, 500);
      checkNumber(value.y, `${path}.y`, ctx, -500, 500);
      checkNumber(value.blur, `${path}.blur`, ctx, 0, 500);
      checkNumber(value.spread, `${path}.spread`, ctx, -500, 500);
      checkColor(value.color, `${path}.color`, ctx);
      return;
    }
    case "link":
      checkLink(value, path, ctx);
      return;
    case "icon": {
      if (!isRecord(value)) {
        ctx.report("E-020", path);
        return;
      }
      checkKeys(value, ["value", "library"], path, ctx);
      const v = value.value;
      if (typeof v !== "string" || !ICON_RE.test(v)) {
        ctx.report("E-020", `${path}.value`);
      } else if (ICON_LIBRARY[v.slice(0, 3)] !== value.library) {
        ctx.report("E-020", `${path}.library`);
      } else if (!isBundledIcon(v)) {
        // Elementor Free ships Font Awesome 5; a newer name (for example fa-shield-halved) draws nothing.
        ctx.report("E-020", `${path}.value`);
      }
      return;
    }
    case "asset":
      // Asset slots live in node.assets (V-070). A literal here would bypass the asset check.
      ctx.report("E-020", path);
      return;
    case "boolean":
      if (typeof value !== "boolean") ctx.report("E-020", path);
      return;
    case "number":
      checkNumber(value, path, ctx, kind.min, kind.max, kind.integer);
      return;
    case "cssId":
      if (typeof value !== "string" || !CSS_ID_RE.test(value)) ctx.report("E-021", path);
      return;
    case "cssClasses": {
      if (!Array.isArray(value)) {
        ctx.report("E-020", path);
        return;
      }
      if (value.length > TREE_LIMITS.maxCssClasses) ctx.report("E-021", path);
      value.forEach((cls, i) => {
        if (typeof cls !== "string" || !CSS_CLASS_RE.test(cls)) ctx.report("E-021", `${path}[${i}]`);
      });
      return;
    }
    case "items": {
      if (!Array.isArray(value)) {
        ctx.report("E-020", path);
        return;
      }
      if (value.length < kind.min || value.length > kind.max) ctx.report("E-022", path);
      value.forEach((row, i) => {
        const rowPath = `${path}[${i}]`;
        if (!isRecord(row)) {
          ctx.report("E-020", rowPath);
          return;
        }
        if (!isNodeId(row.id)) ctx.report("E-002", `${rowPath}.id`);
        for (const key of Object.keys(row)) {
          if (key === "id") continue;
          if (FORBIDDEN_KEYS.has(key)) {
            ctx.report("E-050", `${rowPath}.${key}`);
            continue;
          }
          const sub = hasOwn(kind.item, key) ? kind.item[key] : undefined;
          if (!sub) ctx.report("E-020", `${rowPath}.${key}`);
          else validateFieldValue(sub, row[key], `${rowPath}.${key}`, ctx);
        }
        for (const [key, sub] of Object.entries(kind.item)) {
          if (sub.required && !hasOwn(row, key)) ctx.report("E-020", `${rowPath}.${key}`);
        }
      });
      return;
    }
  }
}
