/**
 * Component catalogue as data tables (COMPONENT_SCHEMA §3). The validator only reads these
 * tables, so a new component type is a new entry here and no validator change.
 * P0 types: container, heading, text, image, button, icon-box, spacer.
 */
import type { CompatRequirement, ElMapping } from "./types";
import type { TextClass } from "./text";

export type Unit = "px" | "%" | "em" | "rem" | "vw" | "vh";

export type FieldKind =
  | { k: "enum"; values: readonly string[] }
  | { k: "text"; cls: TextClass; max: number }
  | { k: "length"; units: readonly Unit[]; min?: number; max?: number } // {value, unit}
  | { k: "box"; units: readonly Unit[]; allowNegative?: boolean } // {top,right,bottom,left,unit?}
  | { k: "gap" } // {row, column, unit?}
  | { k: "color" } // #RRGGBB or #RRGGBBAA
  | { k: "typography" }
  | { k: "border" } // {style, width}
  | { k: "shadow" }
  | { k: "link" } // {url,...} or {pageId}
  | { k: "icon" } // {value, library}
  | { k: "asset"; altRequired: boolean } // value lives in node.assets, never as a literal
  | { k: "boolean" }
  | { k: "number"; min: number; max: number; integer?: boolean }
  | { k: "cssId" }
  | { k: "cssClasses" }
  | { k: "items"; item: Readonly<Record<string, FieldSpec>>; min: number; max: number };

export interface FieldSpec {
  kind: FieldKind;
  /** R: may appear under responsive.tablet / responsive.mobile. */
  r?: true;
  /** G: the Elementor control falls back to a kit global when empty, so a token or literal is required (V-041). */
  g?: true;
  required?: true;
  /** Marks a spacing/radius field that may hold a `space.*` token (T5). Colour and typography kinds are implicitly tokenable. */
  space?: true;
  /** Documented default applied by the compiler when the field is absent. */
  default?: unknown;
}

export type FieldTable = Readonly<Record<string, FieldSpec>>;

export interface CatalogueEntry {
  type: string;
  el: ElMapping;
  tier: "P0" | "P1" | "P2";
  requires: readonly CompatRequirement[];
  /** none: no children; free: up to 40 children; items: one container child per content.items row. */
  children: "none" | "free" | "items";
  content: FieldTable;
  style: FieldTable;
  /** Common advanced keys this type does not take (they live in `style` for containers). */
  advancedOmit?: readonly string[];
}

export type Catalogue = Readonly<Record<string, CatalogueEntry>>;

const BOX_UNITS: readonly Unit[] = ["px", "%", "em", "rem", "vw", "vh"];
const RADIUS_UNITS: readonly Unit[] = ["px", "%", "em", "rem"];
const ALIGN = ["start", "center", "end", "justify"] as const;
const HEADING_TAGS = ["h1", "h2", "h3", "h4", "h5", "h6", "p", "div", "span"] as const;

const typography = (): FieldSpec => ({ kind: { k: "typography" }, r: true });
const color = (): FieldSpec => ({ kind: { k: "color" } });
const gColor = (): FieldSpec => ({ kind: { k: "color" }, g: true });
const gTypography = (): FieldSpec => ({ ...typography(), g: true });
const text = (cls: TextClass, max: number, required = false): FieldSpec =>
  required ? { kind: { k: "text", cls, max }, required: true } : { kind: { k: "text", cls, max } };
const enumOf = (values: readonly string[], r = false): FieldSpec => (r ? { kind: { k: "enum", values }, r: true } : { kind: { k: "enum", values } });
const length = (units: readonly Unit[], min = 0, max = 10000): FieldSpec => ({ kind: { k: "length", units, min, max }, r: true });
const box = (units: readonly Unit[], allowNegative = false): FieldSpec => ({ kind: { k: "box", units, allowNegative }, r: true, space: true });
const link = (): FieldSpec => ({ kind: { k: "link" } });

/** Advanced keys common to every node (§1.2). `position` accepts only "" (absolute/fixed rejected). */
export const ADVANCED_FIELDS: FieldTable = {
  margin: box(BOX_UNITS, true),
  padding: box(BOX_UNITS),
  width: length(["px", "%", "vw"]),
  cssId: { kind: { k: "cssId" } },
  cssClasses: { kind: { k: "cssClasses" } },
  zIndex: { kind: { k: "number", min: -9999, max: 9999, integer: true } },
  position: { kind: { k: "enum", values: [""] } },
};

const container: CatalogueEntry = {
  type: "container",
  el: { elType: "container" },
  tier: "P0",
  requires: ["container"],
  children: "free",
  content: {
    htmlTag: { kind: { k: "enum", values: ["div", "section", "header", "footer", "main", "article", "aside", "nav"] }, default: "div" },
  },
  style: {
    contentWidth: { kind: { k: "enum", values: ["boxed", "full"] }, default: "boxed" },
    boxedWidth: length(["px", "%", "vw"], 0, 4000),
    width: length(["px", "%", "vw"]),
    minHeight: length(["px", "vh", "em", "rem", "vw"]),
    direction: enumOf(["row", "column", "row-reverse", "column-reverse"], true),
    justify: enumOf(["start", "center", "end", "space-between", "space-around", "space-evenly"], true),
    alignItems: enumOf(["start", "center", "end", "stretch"], true),
    gap: { kind: { k: "gap" }, r: true, space: true },
    wrap: enumOf(["nowrap", "wrap"], true),
    padding: box(BOX_UNITS),
    margin: box(BOX_UNITS, true),
    background: color(),
    backgroundImage: { kind: { k: "asset", altRequired: false } },
    border: { kind: { k: "border" } },
    borderColor: color(),
    radius: { ...box(RADIUS_UNITS), space: true },
    shadow: { kind: { k: "shadow" } },
    overflow: enumOf(["visible", "hidden", "auto"]),
  },
  advancedOmit: ["margin", "padding", "width"],
};

const heading: CatalogueEntry = {
  type: "heading",
  el: { elType: "widget", widgetType: "heading" },
  tier: "P0",
  requires: ["container"],
  children: "none",
  content: {
    text: text("inline", 2000, true),
    tag: { kind: { k: "enum", values: HEADING_TAGS }, default: "h2" },
    link: link(),
  },
  style: {
    align: enumOf(ALIGN, true),
    color: gColor(),
    typography: gTypography(),
  },
};

const textWidget: CatalogueEntry = {
  type: "text",
  el: { elType: "widget", widgetType: "text-editor" },
  tier: "P0",
  requires: ["container"],
  children: "none",
  content: {
    html: text("rich", 20000, true),
  },
  style: {
    align: enumOf(ALIGN, true),
    color: gColor(),
    typography: gTypography(),
    linkColor: color(),
  },
};

const image: CatalogueEntry = {
  type: "image",
  el: { elType: "widget", widgetType: "image" },
  tier: "P0",
  requires: ["container"],
  children: "none",
  content: {
    image: { kind: { k: "asset", altRequired: true }, required: true },
    size: { kind: { k: "enum", values: ["large", "full"] }, default: "large" },
    link: link(),
    caption: text("plain", 300),
  },
  style: {
    align: enumOf(["start", "center", "end"], true), // justify rejected
    width: length(["px", "%", "vw"]),
    maxWidth: length(["px", "%", "vw"]),
    height: length(["px", "vh", "em", "rem", "vw"]),
    fit: enumOf(["fill", "cover", "contain"], true),
    radius: { ...box(RADIUS_UNITS), space: true },
  },
};

const video: CatalogueEntry = {
  type: "video",
  el: { elType: "widget", widgetType: "video" },
  tier: "P0",
  requires: ["container"],
  children: "none",
  content: {
    // The YouTube URL shape (11-character id) is checked in validate-tree.ts (E-020).
    youtubeUrl: text("plain", 200, true),
    aspect: { kind: { k: "enum", values: ["16:9", "4:3", "1:1"] }, default: "16:9" },
  },
  // Elementor's video widget has no width, max-width, radius or align control of its own, so none are offered here.
  style: {},
};

const button: CatalogueEntry = {
  type: "button",
  el: { elType: "widget", widgetType: "button" },
  tier: "P0",
  requires: ["container"],
  children: "none",
  content: {
    text: text("plain", 80, true),
    link: link(),
    icon: { kind: { k: "icon" } },
    iconPosition: { kind: { k: "enum", values: ["row", "row-reverse"] }, default: "row" },
  },
  style: {
    align: enumOf(ALIGN, true), // compiler maps start/end to left/right
    size: { kind: { k: "enum", values: ["xs", "sm", "md", "lg", "xl"] }, default: "sm" },
    textColor: color(),
    background: gColor(),
    typography: gTypography(),
    hoverText: color(),
    hoverBackground: color(),
    border: { kind: { k: "border" } },
    borderColor: color(),
    radius: { ...box(RADIUS_UNITS), space: true },
    padding: box(BOX_UNITS),
  },
};

const iconBox: CatalogueEntry = {
  type: "icon-box",
  el: { elType: "widget", widgetType: "icon-box" },
  tier: "P0",
  requires: ["container"],
  children: "none",
  content: {
    icon: { kind: { k: "icon" } },
    title: text("inline", 2000, true),
    description: text("inline", 2000),
    link: link(),
    titleTag: { kind: { k: "enum", values: ["h1", "h2", "h3", "h4", "h5", "h6", "p", "div", "span"] }, default: "h3" },
  },
  style: {
    position: enumOf(["block-start", "inline-start", "inline-end"], true),
    textAlign: enumOf(ALIGN, true),
    iconColor: gColor(),
    iconSize: length(["px", "em", "rem"], 1, 1000),
    iconSpace: length(["px", "em", "rem"], 0, 1000),
    titleColor: gColor(),
    titleTypography: gTypography(),
    descriptionColor: gColor(),
    descriptionTypography: gTypography(),
    titleSpace: length(["px", "em", "rem"], 0, 1000),
  },
};

const spacer: CatalogueEntry = {
  type: "spacer",
  el: { elType: "widget", widgetType: "spacer" },
  tier: "P0",
  requires: ["container"],
  children: "none",
  content: {},
  style: {
    height: { ...length(["px", "vh", "em", "rem", "vw"], 0, 2000), default: { value: 20, unit: "px" } },
  },
};

export const CATALOGUE: Catalogue = {
  container,
  heading,
  text: textWidget,
  image,
  video,
  button,
  "icon-box": iconBox,
  spacer,
};

export function getEntry(type: string, catalogue: Catalogue = CATALOGUE): CatalogueEntry | undefined {
  return Object.prototype.hasOwnProperty.call(catalogue, type) ? catalogue[type] : undefined;
}

/** Fields of a section ("content" | "style" | "advanced") for a type, with `advancedOmit` applied. */
export function fieldTable(entry: CatalogueEntry, section: "content" | "style" | "advanced"): FieldTable {
  if (section === "content") return entry.content;
  if (section === "style") return entry.style;
  const omit = entry.advancedOmit ?? [];
  if (omit.length === 0) return ADVANCED_FIELDS;
  return Object.fromEntries(Object.entries(ADVANCED_FIELDS).filter(([key]) => !omit.includes(key)));
}

export function getField(table: FieldTable, key: string): FieldSpec | undefined {
  return Object.prototype.hasOwnProperty.call(table, key) ? table[key] : undefined;
}
