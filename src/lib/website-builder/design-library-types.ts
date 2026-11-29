/**
 * Design Library: the contract between the server functions, the API routes and the screens.
 *
 * A library item is one DESIGN.md document plus what was read out of it. The Markdown is stored
 * exactly as it was imported (byte for byte) and is treated as untrusted reference data: it is
 * shown as plain text, never rendered as HTML and never followed as an instruction.
 */

/** Where an item came from. `refero` items are matched by `externalId` (the Refero style_id). */
export type DesignLibrarySource = "manual" | "refero";

export type DesignLibrarySort = "trending" | "popular" | "newest";

export type DesignTheme = "light" | "dark" | "mixed";

export type DesignTokenStatus = "PARSED" | "PARTIAL" | "PENDING";

export interface DesignColorToken {
  name: string;
  /** A validated CSS colour: `#rgb`, `#rrggbb`, `#rrggbbaa`, `rgb(...)` or `rgba(...)`. */
  value: string;
  /** The CSS custom property named in the document, for example `--color-ink`. May be empty. */
  token: string;
  role: string;
}

export interface DesignFontToken {
  family: string;
  substitute: string;
  weights: number[];
  role: string;
}

export interface DesignScaleRow {
  role: string;
  family: string;
  weight: string;
  size: string;
  lineHeight: string;
  letterSpacing: string;
  token: string;
}

export interface DesignNamedValue {
  name: string;
  value: string;
  token: string;
}

/** Everything the deterministic parser reads out of a DESIGN.md document. No AI is involved. */
export interface DesignTokens {
  title: string;
  tagline: string;
  theme: DesignTheme | null;
  overview: string;
  colors: DesignColorToken[];
  fonts: DesignFontToken[];
  typeScale: DesignScaleRow[];
  spacing: DesignNamedValue[];
  radius: DesignNamedValue[];
  density: string;
  sectionGap: string;
  elementGap: string;
  /** Every `##` heading found, in document order. */
  sections: string[];
}

/** The few values a gallery card needs to draw its preview. Stored on the row, so a list never loads the document. */
export interface DesignPreview {
  background: string;
  surface: string;
  text: string;
  mutedText: string;
  accent: string;
  accentText: string;
  border: string;
  palette: string[];
  headingFont: string;
  bodyFont: string;
  radius: string;
  buttonRadius: string;
}

/** One card in the gallery. Never carries the Markdown. */
export interface DesignLibraryCard {
  id: string;
  name: string;
  description: string;
  category: string;
  theme: DesignTheme | null;
  source: DesignLibrarySource;
  sourceUrl: string | null;
  thumbnailAssetId: string | null;
  logoAssetId: string | null;
  preview: DesignPreview;
  useCount: number;
  viewCount: number;
  createdAt: string;
}

export interface DesignLibraryListResult {
  items: DesignLibraryCard[];
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
}

/** GET /api/website-builder/design-library?q=&sort=&page=&category=&theme= */
export interface DesignLibraryListQuery {
  q?: string;
  sort?: DesignLibrarySort;
  page?: number;
  category?: string;
  theme?: DesignTheme;
}

export interface DesignLibraryDetail extends DesignLibraryCard {
  externalId: string | null;
  referenceUrl: string | null;
  usageRights: string;
  usageNotes: string | null;
  tags: string[];
  designMd: string;
  tokens: DesignTokens;
  tokenStatus: DesignTokenStatus;
  contentSha256: string | null;
  updatedAt: string;
}

/** One document sent to POST /api/website-builder/design-library/import. */
export interface DesignImportItem {
  name: string;
  /** Refero style_id. The key an existing row is matched on. */
  styleId: string;
  websiteUrl: string;
  referoUrl: string;
  /** SHA-256 (hex) of the UTF-8 bytes of `designMd`, as listed in the manifest. The server recomputes it. */
  sha256: string;
  designMd: string;
}

export type DesignImportOutcome = "added" | "updated" | "unchanged" | "failed";

export interface DesignImportItemResult {
  styleId: string;
  outcome: DesignImportOutcome;
  /** Set when `outcome` is `failed`. Short, in Thai, no document content. */
  error?: string;
}

export interface DesignImportResult {
  added: number;
  updated: number;
  unchanged: number;
  failed: number;
  results: DesignImportItemResult[];
}

/** One row of GET /api/website-builder/design-library/verify?source=refero */
export interface DesignVerifyRow {
  styleId: string;
  /** SHA-256 recomputed from the stored Markdown at the time of the request (a real read-back). */
  sha256: string;
  bytes: number;
  name: string;
  websiteUrl: string | null;
  referoUrl: string | null;
}

export interface DesignVerifyResult {
  source: DesignLibrarySource;
  count: number;
  rows: DesignVerifyRow[];
}

/** Brand overrides chosen when a library style is applied to a website project. */
export interface DesignOverrides {
  headingFont?: string;
  bodyFont?: string;
  /** Keyed by preview role: background, surface, text, mutedText, accent, accentText, border. */
  colors?: Partial<Record<"background" | "surface" | "text" | "mutedText" | "accent" | "accentText" | "border", string>>;
}

/** PUT /api/website-builder/projects/[id]/design-system */
export interface ApplyDesignInput {
  libraryId: string;
  overrides: DesignOverrides;
}

export interface ProjectDesignSystemDto {
  projectId: string;
  libraryId: string | null;
  libraryName: string | null;
  designMd: string;
  tokens: DesignTokens;
  overrides: DesignOverrides;
  /** `preview` of the library item with the overrides applied. */
  preview: DesignPreview;
  revision: number;
  updatedAt: string;
}

/** Limits shared by the importer in the browser and the import route. */
export const DESIGN_IMPORT_LIMITS = {
  maxItemsPerBatch: 40,
  maxBatchBytes: 3_000_000,
  maxDocumentBytes: 400_000,
  pageSize: 24,
} as const;

/** Font families offered when a style is applied. Names only: nothing is downloaded by picking one. */
export const DESIGN_FONT_CHOICES = [
  "Inter",
  "Manrope",
  "Plus Jakarta Sans",
  "DM Sans",
  "Poppins",
  "Montserrat",
  "Playfair Display",
  "Lora",
  "IBM Plex Sans Thai",
  "Noto Sans Thai",
  "Noto Serif Thai",
  "Sarabun",
  "Prompt",
  "Kanit",
  "Anuphan",
  "Bai Jamjuree",
  "Mitr",
  "Chakra Petch",
] as const;
