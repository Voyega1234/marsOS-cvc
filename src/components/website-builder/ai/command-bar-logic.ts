/** Pure state rules of the AI command bar (no React, no network). */
import { aiErrorMessage, isConflict, previewCounters, type AiErrorLike } from "./ai-logic";
import type { PageChatEditPreviewResponse, PageRedesignPreviewResponse } from "@/lib/website-builder/ai/api-types";

export const MAX_TEXT = 1500;
export const STALE_MESSAGE = "หน้านี้ถูกแก้ไขไปแล้ว กรุณาให้ AI ทำใหม่อีกครั้ง";
export const SAVING_MESSAGE = "กำลังบันทึกการแก้ไขล่าสุด รอสักครู่";

export type BarState =
  | { kind: "idle" }
  | { kind: "running"; mode: "edit" | "redesign" }
  | { kind: "editPreview"; preview: PageChatEditPreviewResponse }
  | { kind: "redesignPreview"; preview: PageRedesignPreviewResponse; view: "before" | "after" }
  | { kind: "applying" }
  | { kind: "done"; versionId: string };

export interface Gate {
  locked: boolean;
  queueIdle: boolean;
  /** True while a request (preview or apply) runs. */
  busy: boolean;
}

/** Why nothing can be sent or applied right now, or null. */
export function gateReason(g: Gate): string | null {
  if (g.locked) return "โปรเจกต์ถูกล็อก ใช้ AI แก้หน้านี้ไม่ได้";
  if (g.busy) return "AI กำลังทำงาน";
  if (!g.queueIdle) return SAVING_MESSAGE;
  return null;
}

/** Null when the edit can be sent. */
export function canSendEdit(g: Gate, text: string): string | null {
  const r = gateReason(g);
  if (r) return r;
  if (!text.trim()) return "กรุณาพิมพ์คำสั่งที่ต้องการให้ AI แก้";
  if (text.length > MAX_TEXT) return "คำสั่งยาวเกิน 1,500 ตัวอักษร";
  return null;
}

/** Null when a redesign can be started (guidance is optional). */
export function canSendRedesign(g: Gate, guidance: string): string | null {
  const r = gateReason(g);
  if (r) return r;
  if (guidance.length > MAX_TEXT) return "แนวทางยาวเกิน 1,500 ตัวอักษร";
  return null;
}

export type ApplyCheck = { ok: true } | { ok: false; message: string; dropPreview: boolean };

/** Apply is refused when the page moved on since the preview; then the preview must go. */
export function checkApply(g: Gate, previewBaseRevision: number, currentRevision: number): ApplyCheck {
  const r = gateReason(g);
  if (r) return { ok: false, message: r, dropPreview: false };
  if (previewBaseRevision !== currentRevision) return { ok: false, message: STALE_MESSAGE, dropPreview: true };
  return { ok: true };
}

/** What to show for a failed call, and whether the preview is stale. A 409 conflict is the stale case. */
export function failureOutcome(e: AiErrorLike): { message: string; dropPreview: boolean } {
  if (e.status === 409 || isConflict(e)) return { message: e.status === 409 && e.code !== "E-CONFLICT" ? aiErrorMessage(e) : STALE_MESSAGE, dropPreview: true };
  return { message: aiErrorMessage(e), dropPreview: false };
}

/** The document the editor should show for a state (null = the real page). */
export function previewDocOf(s: BarState) {
  return s.kind === "redesignPreview" && s.view === "after" ? s.preview.doc : null;
}

export function withView(s: BarState, view: "before" | "after"): BarState {
  return s.kind === "redesignPreview" ? { ...s, view } : s;
}

export interface EditSummary {
  summary: string;
  refused: string | null;
  counts: string;
  dropped: string[];
  /** True when there is nothing to apply (refused or no operations). */
  nothing: boolean;
}

export function editSummary(p: PageChatEditPreviewResponse): EditSummary {
  const c = previewCounters({ changed: p.changed, removed: p.removed, dropped: p.dropped });
  const nothing = p.refused !== null || p.patch.ops.length === 0;
  return {
    summary: p.summary,
    refused: p.refused,
    counts: `แก้ ${c.changed} ส่วน · ลบ ${c.removed} ส่วน`,
    dropped: p.dropped,
    nothing,
  };
}

/** Selected-block scope: the chip applies only while a block is selected. */
export function scopeNodeId(selectedNodeId: string | null, wholePage: boolean): string | undefined {
  return selectedNodeId && !wholePage ? selectedNodeId : undefined;
}
