/** Typed fetch helpers of the visual editor. Same origin, session cookie. */
import type { WbPatch } from "@/lib/website-builder/tree/patch-types";
import type { WbDocument } from "@/lib/website-builder/tree/types";
import type {
  ApplyPatchOutput, PageVersionDto, PageWithDoc, ReplaceTreeOutput,
} from "@/lib/website-builder/pages-types";
import type { EditorRenderContext } from "./editor-types";

export class EditorApiError extends Error {
  status: number;
  body: Record<string, unknown>;
  constructor(message: string, status: number, body: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

async function call<T>(url: string, method: string, json?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: json !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: json !== undefined ? JSON.stringify(json) : undefined,
    cache: "no-store",
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const msg = typeof data.error === "string" ? data.error : `เกิดข้อผิดพลาด (${res.status})`;
    throw new EditorApiError(msg, res.status, data);
  }
  return data as T;
}

const base = (pageId: string) => `/api/website-builder/pages/${encodeURIComponent(pageId)}`;

export function fetchPage(pageId: string): Promise<PageWithDoc> {
  return call<PageWithDoc>(base(pageId), "GET");
}

export async function fetchRenderContext(projectId: string): Promise<EditorRenderContext> {
  const r = await call<{ context: EditorRenderContext }>(`/api/website-builder/projects/${encodeURIComponent(projectId)}/render-context`, "GET");
  return r.context;
}

export function postPatch(pageId: string, baseRevision: number, patch: WbPatch): Promise<ApplyPatchOutput> {
  return call<ApplyPatchOutput>(`${base(pageId)}/patch`, "POST", { baseRevision, patch });
}

/** Replaces the whole tree (undo / redo). */
export function putTree(pageId: string, baseRevision: number, doc: WbDocument): Promise<ReplaceTreeOutput> {
  return call<ReplaceTreeOutput>(`${base(pageId)}/tree`, "PUT", { baseRevision, doc });
}

export async function listVersions(pageId: string): Promise<PageVersionDto[]> {
  const r = await call<{ versions: PageVersionDto[] }>(`${base(pageId)}/versions`, "GET");
  return r.versions;
}

export async function saveVersion(pageId: string, label?: string): Promise<PageVersionDto> {
  const r = await call<{ version: PageVersionDto }>(`${base(pageId)}/versions`, "POST", label && label.trim() ? { label: label.trim() } : {});
  return r.version;
}

/** Restores a saved version; the current state is saved as a version first by the server. */
export function restoreVersion(pageId: string, versionId: string): Promise<PageWithDoc> {
  return call<PageWithDoc>(`${base(pageId)}/versions/${encodeURIComponent(versionId)}`, "POST");
}

export const canvasUrl = (pageId: string, mode: "edit" | "view"): string => `${base(pageId)}/canvas?mode=${mode}`;
