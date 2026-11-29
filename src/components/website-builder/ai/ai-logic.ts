/** Pure logic of the Website Builder AI screens (no React, no network). */
import { fmtThb } from "@/lib/ai-cost-format";
import type { BrandColor, CompanyProfileDto } from "@/lib/website-builder/types";
import type { CompanyAnalysis, VariantDto } from "@/lib/website-builder/ai/api-types";

// ── error messages ──────────────────────────────────────────────────────────
export interface AiErrorLike {
  status?: number;
  code?: string;
  message?: string;
}

const CODE_MESSAGE: Record<string, string> = {
  "E-CONFLICT": "หน้านี้ถูกแก้ไขไปแล้วหลังจากที่ AI เสนอ กรุณาให้ AI เสนอใหม่อีกครั้ง",
  invalid_answer: "AI ตอบกลับในรูปแบบที่ใช้ไม่ได้ กรุณาลองอีกครั้ง",
  unparseable_answer: "AI ตอบกลับในรูปแบบที่ใช้ไม่ได้ กรุณาลองอีกครั้ง",
  no_valid_updates: "AI ไม่มีข้อความที่ใช้ได้ให้แก้ไขในหน้านี้",
  patch_rejected: "การแก้ไขที่ AI เสนอไม่ผ่านการตรวจสอบ จึงไม่ได้นำไปใช้",
  patch_not_allowed: "การแก้ไขนี้ไม่ได้รับอนุญาต จึงไม่นำไปใช้",
  patch_removes_all: "การแก้ไขนี้จะลบทุกส่วนของหน้า จึงไม่นำไปใช้",
  model_call_failed: "เรียก AI ไม่สำเร็จ กรุณาลองใหม่อีกครั้งในอีกสักครู่",
  ai_failed: "AI ทำงานไม่สำเร็จ กรุณาลองอีกครั้ง",
};

const STATUS_MESSAGE: Record<number, string> = {
  400: "ข้อมูลที่ส่งไม่ถูกต้อง",
  404: "ไม่พบข้อมูลที่ต้องการ อาจถูกลบไปแล้ว",
  409: "โปรเจกต์ถูกล็อกหรือเก็บเข้าคลังแล้ว จึงแก้ไขไม่ได้",
  422: "AI ตอบกลับในรูปแบบที่ใช้ไม่ได้ กรุณาลองอีกครั้ง",
  502: "เรียก AI ไม่สำเร็จ กรุณาลองใหม่อีกครั้งในอีกสักครู่",
};

/** Thai message for a failed AI call. A known code wins; then the server's own Thai sentence for 400/404/409; then the status. */
export function aiErrorMessage(e: AiErrorLike): string {
  if (e.code && Object.prototype.hasOwnProperty.call(CODE_MESSAGE, e.code)) return CODE_MESSAGE[e.code];
  const status = typeof e.status === "number" ? e.status : 0;
  const server = typeof e.message === "string" ? e.message.trim() : "";
  if ((status === 400 || status === 404 || status === 409) && server) return server;
  if (Object.prototype.hasOwnProperty.call(STATUS_MESSAGE, status)) return STATUS_MESSAGE[status];
  return server || "เกิดข้อผิดพลาด กรุณาลองอีกครั้ง";
}

/** True when the page moved under the user (stale baseRevision): the screen must ask for a new preview. */
export function isConflict(e: AiErrorLike): boolean {
  return e.status === 409 && e.code === "E-CONFLICT";
}

// ── company analysis ────────────────────────────────────────────────────────
export type AnalysisKey = "businessSummary" | "services" | "targetAudience" | "toneOfVoice" | "sellingPoints" | "brandColors" | "brandFonts";

export const ANALYSIS_FIELDS: ReadonlyArray<{ key: AnalysisKey; label: string }> = [
  { key: "businessSummary", label: "สรุปธุรกิจ" },
  { key: "services", label: "บริการ" },
  { key: "targetAudience", label: "กลุ่มเป้าหมาย" },
  { key: "toneOfVoice", label: "น้ำเสียงแบรนด์" },
  { key: "sellingPoints", label: "จุดขาย" },
  { key: "brandColors", label: "สีแบรนด์" },
  { key: "brandFonts", label: "ฟอนต์แบรนด์" },
];

export interface AnalysisRow {
  key: AnalysisKey;
  label: string;
  current: string;
  suggested: string;
  /** The suggestion equals the current value: nothing to apply. */
  same: boolean;
}

function colorsText(list: BrandColor[]): string {
  return list.map((c) => (c.name ? `${c.name} ${c.value}` : c.value)).join(", ");
}

function fieldText(key: AnalysisKey, v: unknown): string {
  if (key === "brandColors") return Array.isArray(v) ? colorsText(v as BrandColor[]) : "";
  if (Array.isArray(v)) return (v as string[]).join(", ");
  return typeof v === "string" ? v : "";
}

/** The fields the model filled in, each with the current and the suggested value as text. Fields it left out are not offered. */
export function analysisRows(analysis: CompanyAnalysis, profile: Pick<CompanyProfileDto, AnalysisKey> | null): AnalysisRow[] {
  const rows: AnalysisRow[] = [];
  for (const f of ANALYSIS_FIELDS) {
    const raw = (analysis as unknown as Record<string, unknown>)[f.key];
    if (raw === undefined || raw === null) continue;
    if (Array.isArray(raw) ? raw.length === 0 : typeof raw === "string" && !raw.trim()) continue;
    const suggested = fieldText(f.key, raw);
    const current = profile ? fieldText(f.key, (profile as unknown as Record<string, unknown>)[f.key]) : "";
    rows.push({ key: f.key, label: f.label, current, suggested, same: current === suggested });
  }
  return rows;
}

/** Keys that are ticked by default: offered and different from what the profile has. */
export function defaultTicked(rows: AnalysisRow[]): AnalysisKey[] {
  return rows.filter((r) => !r.same).map((r) => r.key);
}

/**
 * Body for PUT /customers/[id]/profile: the whole current profile (so nothing else is lost) with only the ticked
 * fields replaced by the suggestion.
 */
export function mergeAnalysisIntoProfile(
  profile: CompanyProfileDto, analysis: CompanyAnalysis, ticked: ReadonlyArray<AnalysisKey>,
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    businessSummary: profile.businessSummary,
    services: profile.services.slice(),
    targetAudience: profile.targetAudience,
    toneOfVoice: profile.toneOfVoice,
    sellingPoints: profile.sellingPoints.slice(),
    brandColors: profile.brandColors.map((c) => ({ name: c.name, value: c.value })),
    brandFonts: profile.brandFonts.slice(),
    logoAssetId: profile.logoAssetId,
    sourceNotes: profile.sourceNotes,
    sourceUrls: profile.sourceUrls.slice(),
  };
  const a = analysis as unknown as Record<string, unknown>;
  for (const f of ANALYSIS_FIELDS) {
    if (ticked.indexOf(f.key) < 0) continue;
    const v = a[f.key];
    if (v === undefined || v === null) continue;
    if (f.key === "brandColors") {
      body.brandColors = (v as BrandColor[]).map((c) => ({ name: c.name, value: c.value }));
    } else if (Array.isArray(v)) {
      body[f.key] = (v as string[]).slice();
    } else {
      body[f.key] = v;
    }
  }
  return body;
}

// ── variants ────────────────────────────────────────────────────────────────
export const KIND_AI_DIRECTION = "AI_DIRECTION";

/** Direction cards: only AI_DIRECTION variants (never the CRITIQUE holder). Active first, then chosen, then score, then newest. */
export function directionCards(variants: ReadonlyArray<VariantDto>): VariantDto[] {
  return variants
    .filter((v) => v.kind === KIND_AI_DIRECTION)
    .slice()
    .sort((a, b) => {
      if (a.active !== b.active) return a.active ? -1 : 1;
      if (a.selected !== b.selected) return a.selected ? -1 : 1;
      const sa = a.score === null ? -1 : a.score;
      const sb = b.score === null ? -1 : b.score;
      if (sa !== sb) return sb - sa;
      return a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0;
    });
}

/** Re-running design direction deletes earlier AI variants that were not chosen: true when there is something to lose. */
export function hasReplaceableDirections(variants: ReadonlyArray<VariantDto>): boolean {
  return variants.some((v) => v.kind === KIND_AI_DIRECTION && !v.selected);
}

// ── apply gate ──────────────────────────────────────────────────────────────
export function canApply(a: { queueIdle: boolean; locked: boolean; previewBaseRevision: number | null; currentRevision: number }): string | null {
  if (a.locked) return "โปรเจกต์ถูกล็อก นำไปใช้ไม่ได้";
  if (a.previewBaseRevision === null) return "ยังไม่มีผลที่ AI เสนอ";
  if (!a.queueIdle) return "ยังมีการแก้ไขที่ยังไม่ได้บันทึก รอให้บันทึกเสร็จก่อน";
  if (a.previewBaseRevision !== a.currentRevision) return "หน้าถูกแก้ไขหลังจากที่ AI เสนอ กรุณาให้ AI เสนอใหม่อีกครั้ง";
  return null;
}

// ── preview counters ────────────────────────────────────────────────────────
export interface PreviewCounters {
  updated: number;
  dropped: number;
  changed: number;
  removed: number;
}

export function previewCounters(p: { updated?: number; dropped?: ReadonlyArray<string>; changed?: ReadonlyArray<string>; removed?: ReadonlyArray<string> }): PreviewCounters {
  return {
    updated: typeof p.updated === "number" ? p.updated : 0,
    dropped: p.dropped ? p.dropped.length : 0,
    changed: p.changed ? p.changed.length : 0,
    removed: p.removed ? p.removed.length : 0,
  };
}

/** One Thai line for the counters; pass kind "copy" (updated/dropped) or "edit" (changed/removed/dropped). */
export function counterText(kind: "copy" | "edit", c: PreviewCounters): string {
  const parts: string[] = [];
  if (kind === "copy") parts.push(`แก้ข้อความ ${c.updated} จุด`);
  else {
    parts.push(`แก้ ${c.changed} ส่วน`);
    parts.push(`ลบ ${c.removed} ส่วน`);
  }
  if (c.dropped > 0) parts.push(`ข้ามที่ใช้ไม่ได้ ${c.dropped} รายการ`);
  return parts.join(" · ");
}

/** A preview has something to apply when the patch has ops (a refused or empty answer does not). */
export function hasOps(patch: { ops?: ReadonlyArray<unknown> } | null | undefined): boolean {
  return Boolean(patch && Array.isArray(patch.ops) && patch.ops.length > 0);
}

// ── jobs list ───────────────────────────────────────────────────────────────
const OP_LABEL: Record<string, string> = {
  "website_builder.company_analysis": "วิเคราะห์ธุรกิจ",
  "website_builder.design_direction": "แนวทางดีไซน์",
  "website_builder.site_copy": "เขียนข้อความหน้า",
  "website_builder.critique": "ตรวจดีไซน์",
  "website_builder.chat_edit": "สั่งแก้ด้วย AI",
  "website_builder.seo_meta": "SEO",
};
export function operationLabel(op: string): string {
  return Object.prototype.hasOwnProperty.call(OP_LABEL, op) ? OP_LABEL[op] : op;
}

const STATUS_LABEL: Record<string, string> = {
  SUCCESS: "สำเร็จ", DONE: "สำเร็จ", COMPLETED: "สำเร็จ", FAILED: "ไม่สำเร็จ", ERROR: "ไม่สำเร็จ", RUNNING: "กำลังทำ", PENDING: "รอ",
};
export function jobStatusLabel(status: string): string {
  const k = status.toUpperCase();
  return Object.prototype.hasOwnProperty.call(STATUS_LABEL, k) ? STATUS_LABEL[k] : status;
}
export function jobStatusTone(status: string): "ok" | "bad" | "muted" {
  const k = status.toUpperCase();
  if (k === "SUCCESS" || k === "DONE" || k === "COMPLETED") return "ok";
  if (k === "FAILED" || k === "ERROR") return "bad";
  return "muted";
}

/** "1,234 โทเคน · ฿0.41" (baht, same fixed rate as the AI Cost page). A null cost (hidden from non-admins) shows tokens only. */
export function jobCostText(tokens: number, costUsd: number | null): string {
  const t = Math.max(0, Math.round(tokens)).toLocaleString("en-US");
  return costUsd === null ? `${t} โทเคน` : `${t} โทเคน · ${fmtThb(costUsd)}`;
}
