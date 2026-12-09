/**
 * Website Builder AI routes: request and response bodies. Types only, so the screens can import this file.
 *
 * Error body of every AI route: { error: <Thai sentence>, code?: string, jobId?: string, revision?: number }.
 *  - 400 bad request body, 404 project/page/variant not found (also another organisation's), 409 locked or archived
 *    project, or stale baseRevision (code "E-CONFLICT", revision = current revision)
 *  - 422 the model's answer could not be used (code = engine code: invalid_answer | unparseable_answer |
 *    no_valid_updates | patch_rejected, jobId set) or a patch to apply is not allowed
 *    (code "patch_not_allowed" | "patch_removes_all" | page patch codes such as E-PATCH-OP)
 *  - 502 model call failed or the AI key is missing (code "model_call_failed", jobId set)
 */
import type { DesignOverrides, DesignPreview } from "../design-library-types";
import type { AiJobListItem } from "./server";
import type { CompanyAnalysis, Finding } from "./parse";
import type { ProfileFillKey } from "./profile-fill";
import type { PageDto, SeoInput } from "../pages-types";
import type { WbPatch } from "../tree/patch-types";
import type { WbDocument } from "../tree/types";
import type { SitePlan } from "./blueprint/types";
import type { SampleScan } from "../sources/sample-scan-logic";

export type { AiJobListItem, CompanyAnalysis, Finding };

/** Every AI call returns the id of its WbAiJob row (also one AI Cost row, job type WEBSITE_BUILDER_*). */
export interface AiJobRef {
  jobId: string;
}

// ── POST /api/website-builder/projects/[id]/ai/company-analysis ─────────────
/** websiteText: optional text pasted from the customer's site (cut at 12000 characters). Nothing is saved to the profile. */
export interface CompanyAnalysisRequest {
  websiteText?: string;
}
/** A suggestion only: the screen applies chosen fields through PUT /customers/[id]/profile. */
export interface CompanyAnalysisResponse extends AiJobRef {
  analysis: CompanyAnalysis;
}

// ── POST /api/website-builder/customers/[id]/profile/ai-fill ────────────────
/**
 * AI completes only the missing fields of a customer's Company Profile. `current` is the profile as typed on the
 * screen (same shape as PUT /customers/[id]/profile). `rewrite` lists fields that are filled but may be replaced.
 * The server computes the target fields itself; the answer holds only target fields (plus `unknown`). Nothing is saved.
 * 400 when there is no source text, no note, no image and nothing typed. No targets: no model call, jobId null.
 */
export interface ProfileFillRequest {
  current: Record<string, unknown>;
  sources?: Array<{ label: string; text: string }>;
  note?: string;
  rewrite?: string[];
  /** Page-design pictures (PNG/JPEG/WEBP data URLs): at most 5, each at most 700,000 chars, 3,000,000 in all. Never stored. */
  images?: string[];
}
export interface ProfileFillResponse {
  /** null when nothing was missing and no model call was made. */
  jobId: string | null;
  analysis: Partial<CompanyAnalysis>;
  targets: ProfileFillKey[];
}

// ── POST /api/website-builder/projects/[id]/ai/design-direction ─────────────
export type DesignDirectionRequest = Record<string, never>;

export interface VariantDto {
  id: string;
  /** "AI_DIRECTION" (from design-direction) or "CRITIQUE" (holder created by a page critique when no variant existed). */
  kind: string;
  name: string;
  libraryId: string | null;
  reason: string;
  overrides: DesignOverrides;
  /** Preview colours and fonts of the library style with the overrides applied; null when the style no longer exists. */
  preview: DesignPreview | null;
  score: number | null;
  hasCritique: boolean;
  /** Chosen by the user (selectVariant). */
  selected: boolean;
  /** This is the project's activeVariantId. */
  active: boolean;
  createdAt: string;
}
export interface DesignDirectionResponse extends AiJobRef {
  variants: VariantDto[];
}

// ── GET /api/website-builder/projects/[id]/variants ─────────────────────────
export interface VariantsResponse {
  activeVariantId: string | null;
  variants: VariantDto[];
}

// ── POST /api/website-builder/projects/[id]/variants/[variantId]/select ─────
/** No body. Applies the variant's library style + overrides to the project and sets activeVariantId. */
export interface SelectVariantResponse {
  activeVariantId: string;
  libraryId: string;
  libraryName: string | null;
  designRevision: number;
}

// ── GET /api/website-builder/projects/[id]/ai/jobs ──────────────────────────
/** A job as the screen gets it: the amount is null for anyone who may not see costs (same rule as the AI Cost page: admins only). */
export type AiJobRow = Omit<AiJobListItem, "costUsd"> & { costUsd: number | null };
export interface AiJobsResponse {
  jobs: AiJobRow[];
  /** All AI jobs of the project, not only the listed ones. `costUsd` is USD as stored, null when hidden. */
  totals: { jobs: number; tokens: number; costUsd: number | null };
  /** True when the amounts are included (admins). */
  showCost: boolean;
}

// ── POST /api/website-builder/pages/[pageId]/ai/copy ────────────────────────
/**
 * Step 1 (preview): { apply: false } (or no body). Calls the model, saves nothing.
 * Step 2 (apply): { apply: true, baseRevision, patch } with the patch from step 1. No model call. The patch must
 * contain only `set content.<text field>` ops (heading.text, text.html, button.text, icon-box.title/description).
 */
export type PageCopyRequest =
  | { apply?: false }
  | { apply: true; baseRevision: number; patch: WbPatch };
export interface PageCopyPreviewResponse extends AiJobRef {
  applied: false;
  /** The revision the patch was built against: send it back as baseRevision. */
  baseRevision: number;
  patch: WbPatch;
  updated: number;
  dropped: string[];
}
export interface PageCopyApplyResponse {
  applied: true;
  /** A version labelled "ก่อน AI เขียนข้อความ" (reason AUTO) was saved before the patch. */
  versionId: string;
  doc: WbDocument;
  revision: number;
  updated: number;
  /** Always [] on apply: the patch was already filtered in the preview. */
  dropped: string[];
}
export type PageCopyResponse = PageCopyPreviewResponse | PageCopyApplyResponse;

// ── POST /api/website-builder/pages/[pageId]/ai/critique ────────────────────
export type PageCritiqueRequest = Record<string, never>;
/** Stored in the active variant's critique column (a holder variant is created when the project has none). */
export interface PageCritiqueResponse extends AiJobRef {
  score: number;
  findings: Finding[];
  variantId: string;
}

// ── POST /api/website-builder/pages/[pageId]/ai/chat-edit ───────────────────
/**
 * Step 1 (preview): { instruction, selectedNodeId?, images?, apply: false }. `images`: at most 2 screenshots as png, jpeg or webp data URLs. Calls the model, saves nothing.
 * Step 2 (apply): { apply: true, baseRevision, patch } with the preview's patch. No model call. Saves a version
 * labelled "ก่อนแก้ด้วย AI" first. A patch that would remove every root node is refused (422, "patch_removes_all").
 */
export type PageChatEditRequest =
  | { instruction: string; selectedNodeId?: string; apply?: false; images?: string[] }
  | { apply: true; baseRevision: number; patch: WbPatch };
export interface PageChatEditPreviewResponse extends AiJobRef {
  applied: false;
  baseRevision: number;
  summary: string;
  /** Why the model declined, or null. */
  refused: string | null;
  dropped: string[];
  /** Empty ops when refused or nothing to do. */
  patch: WbPatch;
  /** Node ids the patch changes / removes (from a trial run on a copy of the page). */
  changed: string[];
  removed: string[];
}
export interface PageChatEditApplyResponse {
  applied: true;
  versionId: string;
  doc: WbDocument;
  revision: number;
  changed: string[];
  removed: string[];
}
export type PageChatEditResponse = PageChatEditPreviewResponse | PageChatEditApplyResponse;

// ── POST /api/website-builder/pages/[pageId]/ai/seo ─────────────────────────
/** Preview: { apply: false }. Apply: { apply: true, seo } writes title/metadesc/focuskw to the page, no model call. */
export interface PageSeoValue {
  title: string;
  metadesc: string;
  focuskw: string;
}
export type PageSeoRequest = { apply?: false } | { apply: true; seo: PageSeoValue };
export interface PageSeoPreviewResponse extends AiJobRef {
  applied: false;
  seo: PageSeoValue;
}
export interface PageSeoApplyResponse {
  applied: true;
  page: PageDto;
  seo: SeoInput;
}
export type PageSeoResponse = PageSeoPreviewResponse | PageSeoApplyResponse;

// ── POST /api/website-builder/projects/[id]/ai/site-plan ────────────────────
/**
 * Step 1 of "let the AI build the site": plans the pages from the project sources and creates one empty page per
 * planned page. `mode` is required when the project already has pages (409 PAGES_EXIST without it).
 */
export interface SitePlanRequest {
  mode?: "replace" | "append";
  /** "single" (default): one page that follows the page design. "menu": one page per item of the menu in the page design. */
  pageMode?: "single" | "menu";
}
export interface SitePlanPageRef {
  key: string;
  /** How many sections the plan gives this page. */
  sections: number;
  page: PageDto;
}
export interface SitePlanResponse extends AiJobRef {
  plan: SitePlan;
  pages: SitePlanPageRef[];
  dropped: string[];
}

// ── POST /api/website-builder/projects/[id]/ai/page-build ───────────────────
/** Step 2, once per planned page: writes that page and stores it. `planJobId` is the jobId of the site plan. */
export interface PageBuildRequest {
  planJobId: string;
  pageKey: string;
}
export interface PageBuildResponse extends AiJobRef {
  pageId: string;
  pageKey: string;
  revision: number;
  dropped: string[];
  /** Places where the page wanted a picture and none was available. */
  needsImage: string[];
}

// ── POST /api/website-builder/pages/[pageId]/ai/redesign ────────────────────
/** Preview: { guidance? } costs one call and changes nothing. Apply: { apply: true, jobId, baseRevision }, no model call. */
export type PageRedesignRequest = { apply?: false; guidance?: string } | { apply: true; jobId: string; baseRevision: number };
export interface PageRedesignPreviewResponse extends AiJobRef {
  applied: false;
  baseRevision: number;
  doc: WbDocument;
  dropped: string[];
}
export interface PageRedesignApplyResponse {
  applied: true;
  versionId: string;
  doc: WbDocument;
  revision: number;
}
export type PageRedesignResponse = PageRedesignPreviewResponse | PageRedesignApplyResponse;

// ── POST /api/website-builder/projects/[id]/ai/sample-scan ──────────────────
/** Reads one stored page-design image: its menu, its colours and where its photos are. The result is stored with the source. */
export interface SampleScanRequest {
  sourceId: string;
}
export interface SampleScanResponse extends AiJobRef {
  scan: SampleScan;
  dropped: string[];
}
