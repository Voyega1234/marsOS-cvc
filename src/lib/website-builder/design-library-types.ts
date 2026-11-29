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

/** One thumbnail sent to POST /api/website-builder/design-library/thumbnails. */
export interface DesignThumbnailItem {
  /** Refero style_id of the library row that gets the image. */
  styleId: string;
  /** The image bytes, base64 (no data: prefix). */
  dataBase64: string;
}

export type DesignThumbnailOutcome = "set" | "unchanged" | "failed";

export interface DesignThumbnailItemResult {
  styleId: string;
  outcome: DesignThumbnailOutcome;
  /** Set when `outcome` is `failed`. Short, in Thai, no image content. */
  reason?: string;
}

export interface DesignThumbnailResult {
  set: number;
  unchanged: number;
  failed: number;
  results: DesignThumbnailItemResult[];
}

/** One row of order.csv sent to POST /api/website-builder/design-library/order. A field left out stays as it is. */
export interface DesignOrderItem {
  /** Refero style_id of the library row. */
  styleId: string;
  /** ISO date-time. */
  createdAt?: string;
  trendingRank?: number;
  popularRank?: number;
}

export type DesignOrderOutcome = "set" | "unchanged" | "failed";

export interface DesignOrderItemResult {
  styleId: string;
  outcome: DesignOrderOutcome;
  /** Set when `outcome` is `failed`. Short, in Thai. */
  reason?: string;
}

export interface DesignOrderResult {
  set: number;
  unchanged: number;
  failed: number;
  results: DesignOrderItemResult[];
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

/** Limits shared by the thumbnail importer in the browser and the thumbnails route. */
export const DESIGN_THUMBNAIL_LIMITS = {
  maxItemsPerBatch: 40,
  maxBatchBytes: 3_000_000,
  maxImageBytes: 200_000,
} as const;

/** Limits shared by the order.csv importer in the browser and the order route. */
export const DESIGN_ORDER_LIMITS = {
  maxItemsPerBatch: 500,
  maxBatchBytes: 200_000,
} as const;

/** Ranks in order.csv are integers from 1 to this value. */
export const DESIGN_ORDER_RANK_MAX = 1_000_000;

const ORDER_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i;

/**
 * An order.csv created_at as a full ISO string (UTC, `...Z`), or null when it is not a real date-time, is before
 * the year 2000 or is more than one day in the future. A value without a time zone is read as UTC, so the
 * browser, the script and the server all agree.
 */
export function normalizeDesignOrderDate(text: string, now: number = Date.now()): string | null {
  const m = ORDER_DATE_RE.exec(text.trim());
  if (!m) return null;
  const [, y, mo, d, h = "00", mi = "00", , zone] = m;
  if (Number(h) > 23 || Number(mi) > 59) return null;
  const base = text.trim().replace(/\s*(Z|[+-]\d{2}:?\d{2})$/i, "").replace(" ", "T");
  const withTime = base.includes("T") ? base : `${base}T00:00:00`;
  const zoneText = zone ? (zone.toUpperCase() === "Z" ? "Z" : zone.length === 5 ? `${zone.slice(0, 3)}:${zone.slice(3)}` : zone) : "Z";
  const ms = Date.parse(`${withTime}${zoneText}`);
  if (!Number.isFinite(ms)) return null;
  const date = new Date(ms);
  // Reject calendar overflow such as 2024-02-31 (Date would roll it into March) when no zone shifts the day.
  if (!zone || zone.toUpperCase() === "Z") {
    if (date.getUTCFullYear() !== Number(y) || date.getUTCMonth() + 1 !== Number(mo) || date.getUTCDate() !== Number(d)) return null;
  }
  if (date.getUTCFullYear() < 2000) return null;
  if (ms > now + 24 * 60 * 60 * 1000) return null;
  return date.toISOString();
}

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
