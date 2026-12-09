/**
 * Profile import: shared types and limits. Pure, no server imports.
 * Files and links are turned into plain text, then into suggested Company Profile fields without any AI.
 * Every input (file bytes, URLs, fetched pages) is hostile.
 */
import type { CompanyAnalysis } from "../ai/parse";

export type ImportSourceKind = "docx" | "pptx" | "xlsx" | "csv" | "google_doc" | "google_sheet" | "google_slides" | "web_page";

export interface ExtractedSource {
  kind: ImportSourceKind;
  /** File name (sanitised, at most 200 chars) or host + path of the final URL. */
  label: string;
  /** Final URL for links, null for files. */
  url: string | null;
  /** The link exactly as the user typed it (capped), so the panel knows which pasted links are already read. Links only. */
  inputUrl?: string;
  /** Plain text, at most 40,000 chars. */
  text: string;
  truncated: boolean;
  /** Paragraphs / slides / rows counted. */
  units: number;
}

/** Internal result of an extraction. `table` and `headings` feed the mapper and are NOT sent to the client. */
export interface Extraction extends ExtractedSource {
  table: string[][] | null;
  headings: string[];
}

export type LinkFailureCode = "invalid" | "not_shared" | "blocked" | "too_large" | "timeout" | "unsupported" | "failed";

export interface LinkFailure {
  url: string;
  code: LinkFailureCode;
  message: string;
}

export interface ImportedItem {
  source: ExtractedSource;
  suggestions: CompanyAnalysis;
}

export interface ImportFileResponse extends ImportedItem {}

export interface ImportLinkResponse {
  items: ImportedItem[];
  failures: LinkFailure[];
}

export const IMPORT_LIMITS = {
  /** Uploaded file body. */
  maxFileBytes: 4_000_000,
  maxLabelChars: 200,
  maxTextChars: 40_000,
  // OOXML zip
  maxZipEntries: 1_000,
  maxZipDeclaredBytes: 25_000_000,
  maxDocxXmlBytes: 8_000_000,
  maxSlideXmlBytes: 2_000_000,
  maxSlides: 60,
  maxSharedStringsBytes: 8_000_000,
  maxSheetXmlBytes: 8_000_000,
  maxSheets: 5,
  maxSheetRows: 1_000,
  maxSheetCols: 30,
  maxSheetCells: 30_000,
  maxCellChars: 2_000,
  // CSV
  maxCsvBytes: 1_000_000,
  maxCsvRows: 2_000,
  maxCsvCols: 30,
  // Links
  maxUrls: 5,
  maxUrlChars: 2_000,
  maxFetchesPerCall: 8,
  maxSitePages: 3,
  maxGoogleHops: 4,
  deadlineMs: 25_000,
  fetchTimeoutMs: 10_000,
  maxDownloadBytes: 4_000_000,
  maxPageBytes: 1_500_000,
  maxEchoedUrlChars: 300,
  maxLinkBodyBytes: 8_000,
} as const;
