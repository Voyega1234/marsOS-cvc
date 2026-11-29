/**
 * Types of the Elementor compiler. Spec: docs/ELEMENTOR_ENGINE_SPEC.md §1 (compiler) and §4 (kit),
 * docs/BRIDGE_API.md §5 (`GET /capabilities`).
 */
import type { TokenId, TreeIssue, WbDocument } from "../tree/types";

/** `E-` issues make the compile fail (ok=false, empty output); `W-` issues are reported only. */
export type ValidationIssue = TreeIssue;

export interface ElementorElement {
  id: string;
  elType: "container" | "widget";
  isInner?: boolean;
  widgetType?: string;
  settings: Record<string, unknown>;
  elements: ElementorElement[];
}

export type LengthUnit = "px" | "em" | "rem" | "vw";

export interface ResolvedLength {
  value: number;
  unit: LengthUnit;
}

/** A design-system typography token with values. Responsive sizes are optional (T4). */
export interface ResolvedTypography {
  fontFamily?: string;
  fontWeight?: number;
  fontSize?: ResolvedLength;
  fontSizeTablet?: ResolvedLength;
  fontSizeMobile?: ResolvedLength;
  lineHeight?: ResolvedLength;
  lineHeightTablet?: ResolvedLength;
  lineHeightMobile?: ResolvedLength;
  letterSpacing?: ResolvedLength;
  textTransform?: "none" | "uppercase" | "lowercase" | "capitalize";
  fontStyle?: "normal" | "italic";
}

/** A spacing / radius token. Compiles to a literal (T5): one value for every side (or row and column). */
export interface ResolvedSpace {
  value: number;
  unit?: "px" | "%" | "em" | "rem";
}

/**
 * The project design system with token values. Kit item ids are not stored here: they derive
 * from the token id (tree/tokens.ts `kitRefForToken`), so compile and kit cannot disagree.
 */
export interface ResolvedDesignSystem {
  /** "color.primary" -> "#1B2B3A" (#RRGGBB or #RRGGBBAA). */
  colors: Readonly<Record<TokenId, string>>;
  /** "type.h1" -> values. */
  typography: Readonly<Record<TokenId, ResolvedTypography>>;
  /** "space.section" -> value. */
  spacing: Readonly<Record<TokenId, ResolvedSpace>>;
  /** Kit `container_width` in px. Default 1200. */
  contentWidth?: number;
  /** Kit `space_between_widgets` in px (row and column). Omitted from the delta when absent. */
  defaultGap?: number;
}

export interface AssetMapEntry {
  attachmentId: number;
  url: string;
  /** The alt text stored on the attachment (F10). When present it must match the usage alt. */
  alt?: string;
}

/** assetId -> attachment on THIS connection. */
export type AssetMap = Readonly<Record<string, AssetMapEntry>>;

/** pageId -> absolute permalink on THIS connection. */
export type LinkMap = Readonly<Record<string, string>>;

/** `GET /capabilities` response, BRIDGE_API §5. */
export interface BridgeCapabilities {
  bridge: { version: string; api: number; supported: boolean };
  wp: {
    version: string;
    multisite: boolean;
    https: boolean;
    environment: string;
    locale: string;
    blogPublic: boolean;
    permalinks: string;
  };
  php: { version: string; maxExecutionTime: number; memoryLimit: string; postMaxSize: string; uploadMaxFilesize: string };
  elementor: {
    active: boolean;
    version: string | null;
    tested: boolean;
    features: Readonly<Record<string, boolean>>;
    kitId: number | null;
    cssPrintMethod: string;
    widgets: readonly string[];
  };
  elementorPro: { active: boolean; version: string | null; licenseActive: boolean | null };
  theme: { stylesheet: string; template: string; version: string };
  yoast: { active: boolean; version: string | null };
  formPlugins: Readonly<Record<string, boolean>>;
  cachePlugins: readonly string[];
  user: { id: number; manageOptions: boolean; unfilteredHtml: boolean };
  limits: {
    maxPartBytes: number;
    maxParts: number;
    maxPackageBytes: number;
    maxPages: number;
    stepBudgetMs: number;
    rateLimitPerMinute: number;
  };
}

/** Hello header/footer settings: P1. Accepted by `compileKit` and ignored in P0. */
export type HelloSettings = Readonly<Record<string, unknown>>;

export interface CompileInput {
  doc: WbDocument;
  designSystem: ResolvedDesignSystem;
  assets: AssetMap;
  links: LinkMap;
  caps: BridgeCapabilities;
  /** post_status of the page. Default "publish". */
  status?: "publish" | "draft";
}

export interface PostFields {
  post_title: string;
  post_name: string;
  post_status: "publish" | "draft";
  page_template: string;
}

export interface CompileResult {
  ok: boolean;
  issues: ValidationIssue[];
  /** `_elementor_data`. Empty when ok=false. */
  elementorData: ElementorElement[];
  /** `_elementor_page_settings`, without the special keys (`post_title`, `template`). */
  pageSettings: Record<string, unknown>;
  postFields: PostFields;
  /** "sha256:<64 hex>" over canonical({elementorData, pageSettings, postFields}). Empty when ok=false. */
  compiledHash: string;
}

/**
 * What the app wants in the active kit (ENGINE §4). The bridge reads the kit's raw settings, applies
 * this delta with the merge rules and saves through `Kit::save`. The app never sends a full kit.
 */
export interface KitDelta {
  /** `caps.elementor.kitId`, informational. */
  kitId: number | null;
  settings: Record<string, unknown>;
}
