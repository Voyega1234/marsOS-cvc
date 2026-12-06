/**
 * Table-driven emitters (COMPONENT_SCHEMA §3.1 mapping tables, ENGINE §1 step 3).
 * Each P0 type has a list of MapEntry rows; no emitter holds free-form logic. The allow-list used by
 * the assert step (U-11) is derived from the same rows, so a new key has exactly one place to live.
 */
import { fieldTable, getEntry, getField } from "../tree/catalogue";
import type { CatalogueEntry } from "../tree/catalogue";
import { hasOwn, isRecord } from "../tree/guards";
import { globalsReference } from "../tree/tokens";
import type { WbNode } from "../tree/types";
import type { AssetMap, LinkMap, ResolvedDesignSystem, ResolvedLength, ResolvedTypography } from "./types";
import { dimensions, escapePlain, gaps, sameValue, slider, typographySettings, upperColor } from "./values";
import type { TypoSizing } from "./values";

type Section = "content" | "style" | "advanced";
type Dev = "desktop" | "tablet" | "mobile";
type Kind =
  | "str" | "plain" | "slider" | "dim" | "gap" | "color" | "typo" | "icon" | "link" | "media"
  | "border" | "shadow" | "classes" | "number";

interface MapEntry {
  section: Section;
  /** Field name in the tree. */
  field: string;
  /** Elementor key (typography: group prefix; border / shadow: key prefix). */
  key: string;
  as: Kind;
  /** Logical value -> Elementor value (alignment vocabularies). */
  map?: Readonly<Record<string, string>>;
  /** Static keys emitted next to the field whenever it has a value on any device. */
  starter?: Readonly<Record<string, unknown>>;
  /** Keep a tablet/mobile value equal to the inherited one (V-032: row containers declare mobile direction). */
  noPrune?: true;
}

export interface EmitEnv {
  ds: ResolvedDesignSystem;
  assets: AssetMap;
  links: LinkMap;
  report(code: string, path: string): void;
}

const row = (section: Section, field: string, key: string, as: Kind, extra: Partial<MapEntry> = {}): MapEntry => ({
  section, field, key, as, ...extra,
});
const c = (field: string, key: string, as: Kind = "str", extra: Partial<MapEntry> = {}): MapEntry => row("content", field, key, as, extra);
const s = (field: string, key: string, as: Kind = "str", extra: Partial<MapEntry> = {}): MapEntry => row("style", field, key, as, extra);
const a = (field: string, key: string, as: Kind, extra: Partial<MapEntry> = {}): MapEntry => row("advanced", field, key, as, extra);

const FLEX: Readonly<Record<string, string>> = { start: "flex-start", end: "flex-end" };
const BUTTON_ALIGN: Readonly<Record<string, string>> = { start: "left", end: "right" };
const VIDEO_ASPECT: Readonly<Record<string, string>> = { "16:9": "169", "4:3": "43", "1:1": "11" };
const CLASSIC = { background_background: "classic" } as const;

/** Advanced keys of every widget (COMPONENT_SCHEMA §3 "Common Advanced keys"). */
const WIDGET_ADVANCED: readonly MapEntry[] = [
  a("margin", "_margin", "dim"),
  a("padding", "_padding", "dim"),
  a("width", "_element_custom_width", "slider", { starter: { _element_width: "initial" } }),
  a("cssId", "_element_id", "str"),
  a("cssClasses", "_css_classes", "classes"),
  a("zIndex", "_z_index", "number"),
];

/** Containers use `margin` / `padding` without the underscore, and those two live in `style`. */
const CONTAINER_ADVANCED: readonly MapEntry[] = [
  a("cssId", "_element_id", "str"),
  a("cssClasses", "css_classes", "classes"), // key name not verified in the spec
  a("zIndex", "z_index", "number"), // key name not verified in the spec
];

const MAPS: Readonly<Record<string, readonly MapEntry[]>> = {
  container: [
    c("htmlTag", "html_tag"),
    s("contentWidth", "content_width"),
    s("boxedWidth", "boxed_width", "slider", { noPrune: true }),
    s("width", "width", "slider", { noPrune: true }),
    s("minHeight", "min_height", "slider"),
    s("direction", "flex_direction", "str", { noPrune: true }),
    s("justify", "flex_justify_content", "str", { map: FLEX }),
    s("alignItems", "flex_align_items", "str", { map: FLEX }),
    s("gap", "flex_gap", "gap"),
    s("wrap", "flex_wrap"),
    s("padding", "padding", "dim"),
    s("margin", "margin", "dim"),
    s("background", "background_color", "color", { starter: CLASSIC }),
    s("backgroundImage", "background_image", "media", {
      starter: { ...CLASSIC, background_position: "center center", background_size: "cover" },
    }),
    s("border", "border", "border"),
    s("borderColor", "border_color", "color"),
    s("radius", "border_radius", "dim"),
    s("shadow", "box_shadow", "shadow"),
    s("overflow", "overflow"),
    ...CONTAINER_ADVANCED,
  ],
  heading: [
    c("text", "title"),
    c("tag", "header_size"),
    c("link", "link", "link"),
    s("align", "align"),
    s("color", "title_color", "color"),
    s("typography", "typography", "typo"),
    ...WIDGET_ADVANCED,
  ],
  text: [
    c("html", "editor"),
    s("align", "align"),
    s("color", "text_color", "color"),
    s("typography", "typography", "typo"),
    s("linkColor", "link_color", "color"),
    ...WIDGET_ADVANCED,
  ],
  image: [
    c("image", "image", "media"),
    c("size", "image_size"),
    c("link", "link", "link", { starter: { link_to: "custom" } }),
    c("caption", "caption", "plain", { starter: { caption_source: "custom" } }),
    s("align", "align"),
    s("width", "width", "slider"),
    s("maxWidth", "space", "slider"),
    s("height", "height", "slider"),
    s("fit", "object-fit"),
    s("radius", "image_border_radius", "dim"),
    ...WIDGET_ADVANCED,
  ],
  video: [
    c("youtubeUrl", "youtube_url", "plain"),
    c("aspect", "aspect_ratio", "str", { map: VIDEO_ASPECT, starter: { video_type: "youtube" } }),
    ...WIDGET_ADVANCED,
  ],
  button: [
    c("text", "text", "plain"),
    c("link", "link", "link"),
    c("icon", "selected_icon", "icon"),
    c("iconPosition", "icon_align"),
    s("align", "align", "str", { map: BUTTON_ALIGN }),
    s("size", "size"),
    s("textColor", "button_text_color", "color"),
    s("background", "background_color", "color", { starter: CLASSIC }),
    s("typography", "typography", "typo"),
    s("hoverText", "hover_color", "color"),
    s("hoverBackground", "button_background_hover_color", "color", { starter: { button_background_hover_background: "classic" } }),
    s("border", "border", "border"),
    s("borderColor", "border_color", "color"),
    s("radius", "border_radius", "dim"),
    s("padding", "text_padding", "dim"),
    ...WIDGET_ADVANCED,
  ],
  "icon-box": [
    c("icon", "selected_icon", "icon"),
    c("title", "title_text"),
    c("description", "description_text"),
    c("link", "link", "link"),
    c("titleTag", "title_size"),
    s("position", "position", "str", { noPrune: true }),
    s("textAlign", "text_align"),
    s("iconColor", "primary_color", "color"),
    s("iconSize", "icon_size", "slider"),
    s("iconSpace", "icon_space", "slider"),
    s("titleColor", "title_color", "color"),
    s("titleTypography", "title_typography", "typo"),
    s("descriptionColor", "description_color", "color"),
    s("descriptionTypography", "description_typography", "typo"),
    s("titleSpace", "title_bottom_space", "slider"),
    ...WIDGET_ADVANCED,
  ],
  spacer: [s("height", "space", "slider"), ...WIDGET_ADVANCED],
};

const DEVICES = ["desktop", "tablet", "mobile"] as const;
const TYPO_SUFFIXES = ["font_family", "font_weight", "text_transform", "font_style"] as const;
const TYPO_SIZED = ["font_size", "line_height", "letter_spacing"] as const;

function mapsFor(type: string): readonly MapEntry[] {
  return hasOwn(MAPS, type) ? (MAPS[type] ?? []) : [];
}

function isResponsive(entry: CatalogueEntry | undefined, m: MapEntry): boolean {
  if (!entry) return false;
  return getField(fieldTable(entry, m.section), m.field)?.r === true;
}

const allowCache = new Map<string, ReadonlySet<string>>();

/** Every settings key (and `__globals__` key) a type may emit. Anything else fails the assert step (U-11, EN-3). */
export function allowedKeys(type: string): ReadonlySet<string> {
  const cached = allowCache.get(type);
  if (cached) return cached;
  const entry = getEntry(type);
  const out = new Set<string>(["__globals__", "hide_desktop", "hide_tablet", "hide_mobile"]);
  const addR = (key: string, responsive: boolean): void => {
    out.add(key);
    if (responsive) {
      out.add(`${key}_tablet`);
      out.add(`${key}_mobile`);
    }
  };
  for (const m of mapsFor(type)) {
    const r = isResponsive(entry, m);
    switch (m.as) {
      case "border":
        out.add(`${m.key}_border`);
        out.add(`${m.key}_width`);
        break;
      case "shadow":
        out.add(`${m.key}_box_shadow_type`);
        out.add(`${m.key}_box_shadow`);
        break;
      case "typo":
        out.add(`${m.key}_typography`);
        for (const sfx of TYPO_SUFFIXES) out.add(`${m.key}_${sfx}`);
        for (const sfx of TYPO_SIZED) addR(`${m.key}_${sfx}`, true);
        break;
      default:
        addR(m.key, r);
    }
    for (const k of Object.keys(m.starter ?? {})) out.add(k);
  }
  allowCache.set(type, out);
  return out;
}

// ---- value resolution -------------------------------------------------------------------------

function rawAt(node: WbNode, m: MapEntry, dev: Dev): unknown {
  const sec = dev === "desktop" ? node[m.section] : node.responsive[dev]?.[m.section];
  if (!sec || !hasOwn(sec, m.field)) return undefined;
  return sec[m.field];
}

function tokenAt(node: WbNode, m: MapEntry, dev: Dev): string | undefined {
  const path = dev === "desktop" ? `${m.section}.${m.field}` : `responsive.${dev}.${m.section}.${m.field}`;
  return hasOwn(node.tokens, path) ? node.tokens[path] : undefined;
}

function nodePath(node: WbNode, m: MapEntry, dev: Dev): string {
  const base = dev === "desktop" ? `${m.section}.${m.field}` : `responsive.${dev}.${m.section}.${m.field}`;
  return `nodes.${node.id}.${base}`;
}

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function readLength(v: unknown): ResolvedLength | undefined {
  if (!isRecord(v) || !isNum(v.value) || typeof v.unit !== "string") return undefined;
  const unit = v.unit;
  if (unit !== "px" && unit !== "em" && unit !== "rem" && unit !== "vw") return undefined;
  return { value: v.value, unit };
}

function readBox(v: unknown): { top: number; right: number; bottom: number; left: number; unit: string } | undefined {
  if (!isRecord(v) || !isNum(v.top) || !isNum(v.right) || !isNum(v.bottom) || !isNum(v.left)) return undefined;
  return { top: v.top, right: v.right, bottom: v.bottom, left: v.left, unit: typeof v.unit === "string" ? v.unit : "px" };
}

function spaceToken(env: EmitEnv, token: string, path: string): { value: number; unit: string } | undefined {
  const sp = hasOwn(env.ds.spacing, token) ? env.ds.spacing[token] : undefined;
  if (!sp) {
    env.report("E-043", path);
    return undefined;
  }
  return { value: sp.value, unit: sp.unit ?? "px" };
}

function lookup(map: Readonly<Record<string, string>> | undefined, value: string): string {
  return map && hasOwn(map, value) ? (map[value] ?? value) : value;
}

/** Elementor value(s) of one non-colour, non-typography field on one device, keyed by desktop Elementor key. */
function resolveParts(m: MapEntry, node: WbNode, dev: Dev, env: EmitEnv): Record<string, unknown> | undefined {
  const raw = rawAt(node, m, dev);
  const token = tokenAt(node, m, dev);
  const path = nodePath(node, m, dev);
  switch (m.as) {
    case "str":
      return typeof raw === "string" ? { [m.key]: lookup(m.map, raw) } : undefined;
    case "plain":
      return typeof raw === "string" ? { [m.key]: escapePlain(raw) } : undefined;
    case "slider": {
      const len = isRecord(raw) && isNum(raw.value) && typeof raw.unit === "string" ? { value: raw.value, unit: raw.unit } : undefined;
      return len ? { [m.key]: slider(len.value, len.unit) } : undefined;
    }
    case "dim": {
      if (token !== undefined) {
        const sp = spaceToken(env, token, path);
        return sp ? { [m.key]: dimensions(sp.value, sp.value, sp.value, sp.value, sp.unit) } : undefined;
      }
      const box = readBox(raw);
      return box ? { [m.key]: dimensions(box.top, box.right, box.bottom, box.left, box.unit) } : undefined;
    }
    case "gap": {
      if (token !== undefined) {
        const sp = spaceToken(env, token, path);
        return sp ? { [m.key]: gaps(sp.value, sp.value) } : undefined;
      }
      return isRecord(raw) && isNum(raw.row) && isNum(raw.column) ? { [m.key]: gaps(raw.row, raw.column) } : undefined;
    }
    case "icon":
      return isRecord(raw) && typeof raw.value === "string" && typeof raw.library === "string"
        ? { [m.key]: { library: raw.library, value: raw.value } }
        : undefined;
    case "link": {
      if (!isRecord(raw)) return undefined;
      let url: string | undefined;
      if (typeof raw.pageId === "string") {
        url = hasOwn(env.links, raw.pageId) ? env.links[raw.pageId] : undefined;
        if (url === undefined) {
          env.report("E-053", `${path}.pageId`);
          return undefined;
        }
      } else if (typeof raw.url === "string") url = raw.url;
      if (url === undefined) return undefined;
      return {
        [m.key]: {
          custom_attributes: "",
          is_external: raw.newTab === true ? "on" : "",
          nofollow: raw.nofollow === true ? "on" : "",
          url,
        },
      };
    }
    case "media": {
      const assetPath = `${m.section}.${m.field}`;
      const ref = hasOwn(node.assets, assetPath) ? node.assets[assetPath] : undefined;
      if (!ref) return undefined;
      const entry = hasOwn(env.assets, ref.assetId) ? env.assets[ref.assetId] : undefined;
      if (!entry) {
        env.report("E-070", `nodes.${node.id}.assets.${assetPath}`);
        return undefined;
      }
      const expectedAlt = ref.decorative === true ? "" : (ref.alt ?? "");
      if (entry.alt !== undefined && entry.alt !== expectedAlt) env.report("E-071", `nodes.${node.id}.assets.${assetPath}`);
      // F10: Elementor reads alt from the attachment when `id` is set, so the MEDIA alt stays "".
      return { [m.key]: { alt: "", id: entry.attachmentId, size: "", source: "library", url: entry.url } };
    }
    case "border": {
      if (!isRecord(raw) || typeof raw.style !== "string") return undefined;
      const w = raw.width;
      const box = isNum(w) ? { top: w, right: w, bottom: w, left: w, unit: "px" } : readBox(w);
      if (!box) return undefined;
      return {
        [`${m.key}_border`]: raw.style,
        [`${m.key}_width`]: dimensions(box.top, box.right, box.bottom, box.left, box.unit),
      };
    }
    case "shadow": {
      if (!isRecord(raw) || !isNum(raw.x) || !isNum(raw.y) || !isNum(raw.blur) || !isNum(raw.spread) || typeof raw.color !== "string") {
        return undefined;
      }
      return {
        [`${m.key}_box_shadow_type`]: "yes",
        [`${m.key}_box_shadow`]: { blur: raw.blur, color: upperColor(raw.color), horizontal: raw.x, spread: raw.spread, vertical: raw.y },
      };
    }
    case "classes":
      return Array.isArray(raw) && raw.every((x) => typeof x === "string") ? { [m.key]: raw.join(" ") } : undefined;
    case "number":
      return isNum(raw) ? { [m.key]: raw } : undefined;
    case "color":
    case "typo":
      return undefined; // handled by emitColor / emitTypography
  }
}

function withSuffix(parts: Record<string, unknown>, dev: "tablet" | "mobile"): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(parts)) out[`${key}_${dev}`] = parts[key];
  return out;
}

function emitColor(m: MapEntry, node: WbNode, env: EmitEnv, settings: Record<string, unknown>, globals: Record<string, string>): void {
  const token = tokenAt(node, m, "desktop");
  const raw = rawAt(node, m, "desktop");
  let applied = false;
  if (token !== undefined) {
    const ref = globalsReference(token);
    if (ref) {
      globals[m.key] = ref; // T2: a token emits only __globals__, never the literal
      applied = true;
    } else env.report("E-043", nodePath(node, m, "desktop"));
  } else if (typeof raw === "string") {
    settings[m.key] = upperColor(raw); // T3
    applied = true;
  }
  if (applied && m.starter) Object.assign(settings, m.starter);
}

function readTypography(raw: unknown): ResolvedTypography | undefined {
  if (!isRecord(raw)) return undefined;
  const out: ResolvedTypography = {};
  if (typeof raw.fontFamily === "string") out.fontFamily = raw.fontFamily;
  if (isNum(raw.fontWeight)) out.fontWeight = raw.fontWeight;
  const fontSize = readLength(raw.fontSize);
  if (fontSize) out.fontSize = fontSize;
  const lineHeight = readLength(raw.lineHeight);
  if (lineHeight) out.lineHeight = lineHeight;
  const letterSpacing = readLength(raw.letterSpacing);
  if (letterSpacing) out.letterSpacing = letterSpacing;
  const transform = raw.textTransform;
  if (transform === "none" || transform === "uppercase" || transform === "lowercase" || transform === "capitalize") out.textTransform = transform;
  const fontStyle = raw.fontStyle;
  if (fontStyle === "normal" || fontStyle === "italic") out.fontStyle = fontStyle;
  return out;
}

function sizingFor(t: ResolvedTypography, dev: "tablet" | "mobile", fallbackToDesktop: boolean): TypoSizing {
  const pick = (own: ResolvedLength | undefined, desktop: ResolvedLength | undefined): ResolvedLength | undefined =>
    own ?? (fallbackToDesktop ? desktop : undefined);
  if (dev === "tablet") {
    return {
      fontSize: pick(t.fontSizeTablet, t.fontSize),
      lineHeight: pick(t.lineHeightTablet, t.lineHeight),
      letterSpacing: fallbackToDesktop ? t.letterSpacing : undefined,
    };
  }
  return {
    fontSize: pick(t.fontSizeMobile, t.fontSize),
    lineHeight: pick(t.lineHeightMobile, t.lineHeight),
    letterSpacing: fallbackToDesktop ? t.letterSpacing : undefined,
  };
}

/**
 * Typography (T3, T4). A token with no device override is linked (`__globals__` only). Any literal
 * or any device override makes the whole group unlinked: `custom` plus every sub-field as a literal.
 */
function emitTypography(m: MapEntry, node: WbNode, env: EmitEnv, settings: Record<string, unknown>, globals: Record<string, string>): void {
  const resolve = (dev: Dev): ResolvedTypography | undefined => {
    const token = tokenAt(node, m, dev);
    if (token !== undefined) {
      const t = hasOwn(env.ds.typography, token) ? env.ds.typography[token] : undefined;
      if (!t) env.report("E-043", nodePath(node, m, dev));
      return t;
    }
    return readTypography(rawAt(node, m, dev));
  };
  const base = resolve("desktop");
  const tablet = resolve("tablet");
  const mobile = resolve("mobile");
  if (!base) return;
  const baseToken = tokenAt(node, m, "desktop");
  if (!tablet && !mobile) {
    if (baseToken !== undefined) {
      const ref = globalsReference(baseToken);
      if (ref) globals[`${m.key}_typography`] = ref;
      else env.report("E-043", nodePath(node, m, "desktop"));
      return;
    }
    Object.assign(settings, typographySettings(m.key, base));
    return;
  }
  const tabletEff = tablet ? sizingFor(tablet, "tablet", true) : sizingFor(base, "tablet", false);
  const mobileEff = mobile ? sizingFor(mobile, "mobile", true) : sizingFor(tablet ?? base, "mobile", false);
  Object.assign(settings, typographySettings(m.key, base, tabletEff, mobileEff));
}

/** Emits the settings of one node (ENGINE §1 step 3). Keys are unsorted; the caller sorts after step 4. */
export function emitSettings(node: WbNode, env: EmitEnv): Record<string, unknown> {
  const settings: Record<string, unknown> = {};
  const globals: Record<string, string> = {};
  const entry = getEntry(node.type);
  for (const m of mapsFor(node.type)) {
    if (m.as === "color") {
      emitColor(m, node, env, settings, globals);
      continue;
    }
    if (m.as === "typo") {
      emitTypography(m, node, env, settings, globals);
      continue;
    }
    const desktop = resolveParts(m, node, "desktop", env);
    let any = false;
    if (desktop) {
      Object.assign(settings, desktop);
      any = true;
    }
    let tabletEff = desktop;
    if (isResponsive(entry, m)) {
      const tablet = resolveParts(m, node, "tablet", env);
      if (tablet && (m.noPrune === true || !tabletEff || !sameValue(tablet, tabletEff))) {
        Object.assign(settings, withSuffix(tablet, "tablet"));
        tabletEff = tablet;
        any = true;
      }
      const mobile = resolveParts(m, node, "mobile", env);
      if (mobile && (m.noPrune === true || !tabletEff || !sameValue(mobile, tabletEff))) {
        Object.assign(settings, withSuffix(mobile, "mobile"));
        any = true;
      }
    }
    if (any && m.starter) Object.assign(settings, m.starter);
  }
  for (const dev of DEVICES) {
    if (node.responsive.hidden?.[dev] === true) settings[`hide_${dev}`] = `hidden-${dev}`; // F8
  }
  guardPercentImage(node, settings);
  if (Object.keys(globals).length > 0) settings.__globals__ = globals;
  return settings;
}

/**
 * A percentage-width image needs the widget itself to hold the full width. Elementor column containers wrap on
 * mobile, and a wrapped flex item is sized from the image's natural width, so a small file stretched by a
 * percentage width overflows its box (measured on Elementor 4.4.2). An explicit widget width always wins.
 */
function guardPercentImage(node: WbNode, settings: Record<string, unknown>): void {
  if (node.type !== "image" || hasOwn(settings, "_element_custom_width")) return;
  const percent = ["width", "width_tablet", "width_mobile"].some((key) => {
    const v = settings[key];
    return isRecord(v) && v.unit === "%";
  });
  if (!percent) return;
  settings._element_width = "initial";
  settings._element_custom_width = slider(100, "%");
}

/** ENGINE §1 step 4: defeat kit leaks. Every container gets explicit padding and gap (F6). */
export function enforceContainerDefaults(settings: Record<string, unknown>): void {
  if (!hasOwn(settings, "padding")) settings.padding = dimensions(0, 0, 0, 0);
  if (!hasOwn(settings, "flex_gap")) settings.flex_gap = gaps(0, 0);
}

/**
 * Same idea for widgets: Elementor fills an absent setting with its own default (a star icon and placeholder
 * text on the icon box, 50px on the spacer). The tree's "no icon", "no description" and its 20px spacer default
 * are written out so the pushed page shows what the editor shows.
 */
export function enforceWidgetDefaults(type: string, settings: Record<string, unknown>): void {
  if (type === "icon-box") {
    if (!hasOwn(settings, "selected_icon")) settings.selected_icon = { library: "", value: "" };
    if (!hasOwn(settings, "description_text")) settings.description_text = "";
  } else if (type === "spacer") {
    if (!hasOwn(settings, "space")) settings.space = slider(20, "px");
  } else if (type === "video") {
    settings.video_type = "youtube";
    if (!hasOwn(settings, "aspect_ratio")) settings.aspect_ratio = "169";
  } else if (type === "button") {
    // Elementor's own default for a button link is "#": a button without a link in the tree must stay link-less.
    if (!hasOwn(settings, "link")) settings.link = { custom_attributes: "", is_external: "", nofollow: "", url: "" };
  }
}
