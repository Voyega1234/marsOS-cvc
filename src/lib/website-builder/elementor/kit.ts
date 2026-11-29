/**
 * Kit delta (ENGINE §4, COMPONENT_SCHEMA §4 T1). Pure. The bridge merges this delta into the raw
 * kit settings; client items with other ids are never mentioned here.
 *
 * Documented choices where tree/tokens.ts leaves a gap:
 * - system colour `secondary` takes the value of token `color.muted` when the design system has one;
 * - system typography `primary` takes the values of `type.h1` (the heading font, T1);
 * - only system items the design system actually provides are listed (never add or remove items, F5).
 */
import { kitRefForToken, parseTokenId } from "../tree/tokens";
import type { BridgeCapabilities, HelloSettings, KitDelta, ResolvedDesignSystem, ResolvedTypography } from "./types";
import { slider, sortKeys, typographySettings, upperColor, gaps } from "./values";

export const SYSTEM_COLOR_IDS = ["primary", "secondary", "text", "accent"] as const;
export const SYSTEM_TYPOGRAPHY_IDS = ["primary", "secondary", "text", "accent"] as const;

/** Token that fills each system item (inverse of SYSTEM_KIT_ITEMS, plus the two documented choices). */
const SYSTEM_COLOR_TOKEN: Readonly<Record<string, string>> = {
  primary: "color.primary",
  secondary: "color.muted",
  text: "color.text",
  accent: "color.accent",
};
const SYSTEM_TYPOGRAPHY_TOKEN: Readonly<Record<string, string>> = {
  primary: "type.h1",
  secondary: "type.lead",
  text: "type.body",
  accent: "type.button",
};

const DEFAULT_CONTENT_WIDTH = 1200;

function own<T>(record: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined;
}

/** Kit typography item fields: unlinked group with the responsive sizes of the type scale (T4). */
export function kitTypographyFields(t: ResolvedTypography): Record<string, unknown> {
  return typographySettings(
    "typography",
    t,
    { fontSize: t.fontSizeTablet, lineHeight: t.lineHeightTablet },
    { fontSize: t.fontSizeMobile, lineHeight: t.lineHeightMobile },
  );
}

/** Custom item ids and titles of the design system, sorted by token id. */
function customTokens(ids: readonly string[], group: "colors" | "typography"): { tokenId: string; id: string; title: string }[] {
  const out: { tokenId: string; id: string; title: string }[] = [];
  for (const tokenId of [...ids].sort()) {
    const ref = kitRefForToken(tokenId);
    const parsed = parseTokenId(tokenId);
    if (!ref || !parsed || ref.group !== group || ref.system) continue;
    out.push({ tokenId, id: ref.id, title: `MarsOS · ${parsed.role}` });
  }
  return out;
}

/** The kit ids the design system will have after the delta is merged: system ids plus our custom ids. */
export function kitIdsOf(delta: KitDelta): { colors: Set<string>; typography: Set<string> } {
  const colors = new Set<string>(SYSTEM_COLOR_IDS);
  const typography = new Set<string>(SYSTEM_TYPOGRAPHY_IDS);
  const read = (key: string, into: Set<string>): void => {
    const items = delta.settings[key];
    if (!Array.isArray(items)) return;
    for (const item of items) {
      if (typeof item === "object" && item !== null && "_id" in item && typeof item._id === "string") into.add(item._id);
    }
  };
  read("custom_colors", colors);
  read("custom_typography", typography);
  return { colors, typography };
}

export function compileKit(ds: ResolvedDesignSystem, hello: HelloSettings | null, caps: BridgeCapabilities): KitDelta {
  void hello; // Hello header/footer keys are P1.
  const settings: Record<string, unknown> = {};

  const systemColors: Record<string, unknown>[] = [];
  for (const id of SYSTEM_COLOR_IDS) {
    const token = own(SYSTEM_COLOR_TOKEN, id);
    const color = token === undefined ? undefined : own(ds.colors, token);
    if (color !== undefined) systemColors.push({ _id: id, color: upperColor(color) });
  }
  settings.system_colors = systemColors;

  settings.custom_colors = customTokens(Object.keys(ds.colors), "colors").map(({ tokenId, id, title }) => ({
    _id: id,
    title,
    color: upperColor(own(ds.colors, tokenId) ?? ""),
  }));

  const systemTypography: Record<string, unknown>[] = [];
  for (const id of SYSTEM_TYPOGRAPHY_IDS) {
    const token = own(SYSTEM_TYPOGRAPHY_TOKEN, id);
    const t = token === undefined ? undefined : own(ds.typography, token);
    if (t) systemTypography.push({ _id: id, ...kitTypographyFields(t) });
  }
  settings.system_typography = systemTypography;

  const customTypography: Record<string, unknown>[] = [];
  for (const { tokenId, id, title } of customTokens(Object.keys(ds.typography), "typography")) {
    const t = own(ds.typography, tokenId);
    if (t) customTypography.push({ _id: id, title, ...kitTypographyFields(t) });
  }
  settings.custom_typography = customTypography;

  settings.container_width = slider(ds.contentWidth ?? DEFAULT_CONTENT_WIDTH, "px");
  if (ds.defaultGap !== undefined) settings.space_between_widgets = gaps(ds.defaultGap, ds.defaultGap);
  const background = own(ds.colors, "color.background");
  if (background !== undefined) {
    settings.body_background_background = "classic"; // key names not verified (PoC-2)
    settings.body_background_color = upperColor(background);
  }
  settings.default_generic_fonts = "Sans-serif"; // key not verified (PoC-2)

  // `viewport_*`, `active_breakpoints`, `page_title_selector` and Hello keys are never written here.
  const sorted = sortKeys(settings);
  return { kitId: caps.elementor.kitId, settings: isPlainRecord(sorted) ? sorted : {} };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
