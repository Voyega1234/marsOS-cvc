/**
 * Mars Report — shared shapes. Safe to import from the browser (no server code here).
 *
 * Rule of the module: every number on a report comes from `SourceResult.data` / `tables`, which the server reads from
 * the database (or Search Console). The AI only receives `facts` and only returns text.
 */

import type { LanguageId } from "./language";

export const SOURCE_IDS = [
  "brand-radar",
  "gsc",
  "articles",
  "backlinks",
  "website-monitor",
  "local-seo",
  "line-tracking",
] as const;
export type SourceId = (typeof SOURCE_IDS)[number];

export function isSourceId(x: unknown): x is SourceId {
  return typeof x === "string" && (SOURCE_IDS as readonly string[]).includes(x);
}

/** Inclusive calendar days in Bangkok time, YYYY-MM-DD. The comparison period has the same meaning. */
export interface ReportPeriod {
  from: string;
  to: string;
  /** e.g. "พฤศจิกายน 2026" */
  label: string;
  compareFrom: string;
  compareTo: string;
  compareLabel: string;
}

/** One thing a source can report on: a brand, a site, a customer, a location... */
export interface SourceTarget {
  id: string;
  name: string;
  /** second line in the picker */
  sub?: string;
  /** website, used to match the same customer across modules */
  domain?: string;
}

/** A plain table: used as the appendix of the report and as one tab of the spreadsheet */
export interface DataTable {
  key: string;
  /** Thai, up to 60 characters */
  title: string;
  columns: string[];
  rows: (string | number | null)[][];
}

export interface SourceResult<T = unknown> {
  source: SourceId;
  target: SourceTarget;
  period: ReportPeriod;
  /** true = nothing was recorded in the period; the section shows `emptyReason` in place of charts */
  empty: boolean;
  emptyReason?: string;
  /** what the section component renders. JSON-safe: dates are ISO strings. null when empty */
  data: T | null;
  /** compact JSON for the AI: totals, changes against the comparison period (already computed) and top rows */
  facts: Record<string, unknown>;
  tables: DataTable[];
  /** things the reader must know, in Thai, e.g. "สแกนครั้งล่าสุดวันที่ ..." */
  notes: string[];
}

export interface CollectCtx {
  orgId: string;
  userId: string;
  role: string;
}

// ── AI text ──────────────────────────────────────────────────────────────────

/** Something found on the web, never mixed with the numbers of the system */
export interface OutsideNote { title: string; detail: string; url: string; site: string }

export type Tone = "good" | "bad" | "neutral";

export interface AnalysisHighlight { tone: Tone; title: string; detail: string }
export interface AnalysisAction { priority: "high" | "medium" | "low"; title: string; reason: string; source: SourceId | "" }
/** The write-up of one slide: one sentence that says the finding, then 2-3 short points */
export interface BlockText { headline: string; points: string[] }

/**
 * `blocks` is keyed by block id (see blocks.ts). `headline`, `paragraphs` and `watch` are the old per-source text of
 * reports made before slides existed: they are still read, never written by new reports.
 */
export interface AnalysisSection { headline: string; paragraphs: string[]; watch: string[]; blocks?: Record<string, BlockText> }

export interface ReportAnalysis {
  title: string;
  summary: string[];
  highlights: AnalysisHighlight[];
  sections: Partial<Record<SourceId, AnalysisSection>>;
  actions: AnalysisAction[];
  /** numbers the AI wrote that are not in the data it was given: shown to the reader as unverified */
  unverified: string[];
}

export interface UsageInfo { model: string; inputTokens: number; outputTokens: number; costUsd: number }

export interface MarsReport {
  id: string;
  createdAt: string;
  request: string;
  period: ReportPeriod;
  subject: string;
  results: SourceResult[];
  /** block ids the user left out in the plan */
  hidden?: string[];
  /** what the analysis should concentrate on, from the plan */
  focus?: string;
  analysis: ReportAnalysis | null;
  /** why there is no analysis (the charts and tables are still complete) */
  analysisError?: string;
  usage?: UsageInfo;
  /** the language of the text and the labels; missing = Thai (reports made before the choice existed) */
  language?: LanguageId;
  /** context from the web, with its sources. Missing = not asked for; empty = nothing usable was found */
  outside?: OutsideNote[];
}

// ── Model choice ─────────────────────────────────────────────────────────────

/** The model used until the user picks another one */
export const DEFAULT_REPORT_MODEL = "openai/gpt-6.3-astra";

export interface ReportModel {
  /** OpenRouter id, "vendor/model" */
  id: string;
  name: string;
  /** USD per 1M tokens; null = not published */
  inPerM: number | null;
  outPerM: number | null;
}

/** AI vendor (the part of the model id before "/") with its models */
export interface ReportProvider {
  id: string;
  name: string;
  models: ReportModel[];
}

export interface ReportModelsResponse {
  /** null = the live list could not be read; the picker then accepts a typed "vendor/model" id */
  providers: ReportProvider[] | null;
  defaultModel: string;
}

/** Picker data: every source with the things it can report on */
export interface SourceTargets {
  source: SourceId;
  targets: SourceTarget[];
  /** set when this source could not be read; the other sources still work */
  error?: string;
}

export interface ChatTurn { role: "user" | "assistant"; content: string }
