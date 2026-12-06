/** Fetch helpers for the Website Builder AI screens. Unlike shared `api`, errors keep status, code, jobId and revision. */
import type { WbPatch } from "@/lib/website-builder/tree/patch-types";
import type { CompanyProfileDto } from "@/lib/website-builder/types";
import type {
  AiJobsResponse, CompanyAnalysisResponse, DesignDirectionResponse, PageChatEditResponse, PageCopyResponse,
  PageCritiqueResponse, PageSeoResponse, PageSeoValue, SelectVariantResponse, VariantsResponse,
  PageChatEditApplyResponse, PageChatEditPreviewResponse, PageCopyApplyResponse, PageCopyPreviewResponse,
  PageSeoApplyResponse, PageSeoPreviewResponse, PageRedesignApplyResponse, PageRedesignPreviewResponse, PageRedesignResponse,
} from "@/lib/website-builder/ai/api-types";

export class AiApiError extends Error {
  status: number;
  code?: string;
  jobId?: string;
  revision?: number;
  constructor(message: string, status: number, body: Record<string, unknown>) {
    super(message);
    this.name = "AiApiError";
    this.status = status;
    if (typeof body.code === "string") this.code = body.code;
    if (typeof body.jobId === "string") this.jobId = body.jobId;
    if (typeof body.revision === "number") this.revision = body.revision;
  }
}

async function call<T>(url: string, init: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, cache: "no-store", credentials: "same-origin" });
  let data: Record<string, unknown> = {};
  try {
    const parsed: unknown = await res.json();
    if (parsed && typeof parsed === "object") data = parsed as Record<string, unknown>;
  } catch {
    data = {};
  }
  if (!res.ok) {
    const msg = typeof data.error === "string" && data.error ? data.error : `เกิดข้อผิดพลาด (${res.status})`;
    throw new AiApiError(msg, res.status, data);
  }
  return data as T;
}

function post<T>(url: string, json?: unknown): Promise<T> {
  return call<T>(url, {
    method: "POST",
    headers: json !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: json !== undefined ? JSON.stringify(json) : undefined,
  });
}

const get = <T>(url: string): Promise<T> => call<T>(url, { method: "GET" });

const projectBase = (projectId: string) => `/api/website-builder/projects/${encodeURIComponent(projectId)}`;
const pageBase = (pageId: string) => `/api/website-builder/pages/${encodeURIComponent(pageId)}`;

// ── project level ───────────────────────────────────────────────────────────
export function runCompanyAnalysis(projectId: string, websiteText?: string): Promise<CompanyAnalysisResponse> {
  const text = websiteText ? websiteText.trim() : "";
  return post(`${projectBase(projectId)}/ai/company-analysis`, text ? { websiteText: text } : {});
}
export function runDesignDirection(projectId: string): Promise<DesignDirectionResponse> {
  return post(`${projectBase(projectId)}/ai/design-direction`, {});
}
export function fetchVariants(projectId: string): Promise<VariantsResponse> {
  return get(`${projectBase(projectId)}/variants`);
}
export function selectVariant(projectId: string, variantId: string): Promise<SelectVariantResponse> {
  return post(`${projectBase(projectId)}/variants/${encodeURIComponent(variantId)}/select`);
}
export function fetchAiJobs(projectId: string): Promise<AiJobsResponse> {
  return get(`${projectBase(projectId)}/ai/jobs`);
}

// ── customer profile (existing route) ───────────────────────────────────────
export async function fetchProfile(customerId: string): Promise<CompanyProfileDto> {
  const d = await get<{ profile: CompanyProfileDto }>(`/api/website-builder/customers/${encodeURIComponent(customerId)}/profile`);
  return d.profile;
}
export async function saveProfile(customerId: string, body: Record<string, unknown>): Promise<CompanyProfileDto> {
  const d = await call<{ profile: CompanyProfileDto }>(`/api/website-builder/customers/${encodeURIComponent(customerId)}/profile`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return d.profile;
}

// ── page level ──────────────────────────────────────────────────────────────
export function previewCopy(pageId: string): Promise<PageCopyPreviewResponse> {
  return post<PageCopyResponse>(`${pageBase(pageId)}/ai/copy`, {}) as Promise<PageCopyPreviewResponse>;
}
export function applyCopy(pageId: string, baseRevision: number, patch: WbPatch): Promise<PageCopyApplyResponse> {
  return post<PageCopyResponse>(`${pageBase(pageId)}/ai/copy`, { apply: true, baseRevision, patch }) as Promise<PageCopyApplyResponse>;
}
export function previewChatEdit(pageId: string, instruction: string, selectedNodeId?: string, images?: string[]): Promise<PageChatEditPreviewResponse> {
  const body: Record<string, unknown> = { instruction };
  if (selectedNodeId) body.selectedNodeId = selectedNodeId;
  if (images && images.length > 0) body.images = images;
  return post<PageChatEditResponse>(`${pageBase(pageId)}/ai/chat-edit`, body) as Promise<PageChatEditPreviewResponse>;
}
export function applyChatEdit(pageId: string, baseRevision: number, patch: WbPatch): Promise<PageChatEditApplyResponse> {
  return post<PageChatEditResponse>(`${pageBase(pageId)}/ai/chat-edit`, { apply: true, baseRevision, patch }) as Promise<PageChatEditApplyResponse>;
}
export function previewRedesign(pageId: string, guidance?: string): Promise<PageRedesignPreviewResponse> {
  const g = guidance ? guidance.trim() : "";
  return post<PageRedesignResponse>(`${pageBase(pageId)}/ai/redesign`, g ? { guidance: g } : {}) as Promise<PageRedesignPreviewResponse>;
}
export function applyRedesign(pageId: string, jobId: string, baseRevision: number): Promise<PageRedesignApplyResponse> {
  return post<PageRedesignResponse>(`${pageBase(pageId)}/ai/redesign`, { apply: true, jobId, baseRevision }) as Promise<PageRedesignApplyResponse>;
}
export function runCritique(pageId: string): Promise<PageCritiqueResponse> {
  return post(`${pageBase(pageId)}/ai/critique`, {});
}
export function previewSeo(pageId: string): Promise<PageSeoPreviewResponse> {
  return post<PageSeoResponse>(`${pageBase(pageId)}/ai/seo`, {}) as Promise<PageSeoPreviewResponse>;
}
export function applySeo(pageId: string, seo: PageSeoValue): Promise<PageSeoApplyResponse> {
  return post<PageSeoResponse>(`${pageBase(pageId)}/ai/seo`, { apply: true, seo }) as Promise<PageSeoApplyResponse>;
}
