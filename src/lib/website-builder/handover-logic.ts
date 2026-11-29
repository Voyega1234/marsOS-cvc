/**
 * Handover & Disconnect: the pure parts (checklist, next step, status, DTO mapping, precheck rules).
 * No database, no network, no server import: handover-server.ts does the work and calls these.
 */
import {
  HANDOVER_STEPS, HANDOVER_STEP_LABEL, HANDOVER_STATUSES,
  type HandoverDto, type HandoverStatus, type HandoverStepKey, type HandoverStepView,
} from "./deploy-types";
import { readJson } from "./util";

export type StepState = HandoverStepView["state"];

/** Seven steps, all "todo". */
export function initialChecklist(): HandoverStepView[] {
  return HANDOVER_STEPS.map((key) => ({ key, label: HANDOVER_STEP_LABEL[key], state: "todo" as StepState, at: null, message: null }));
}

/** Reads the stored checklist. Always returns the seven steps in the contract order; a broken value gives a fresh list. */
export function parseChecklist(raw: string | null | undefined): HandoverStepView[] {
  const stored = readJson<unknown>(raw, []);
  const list = Array.isArray(stored) ? (stored as Array<Partial<HandoverStepView> | null>) : [];
  return initialChecklist().map((blank) => {
    const hit = list.find((s) => s && s.key === blank.key);
    if (!hit) return blank;
    const state: StepState = hit.state === "done" || hit.state === "failed" || hit.state === "skipped" ? hit.state : "todo";
    return {
      key: blank.key,
      label: blank.label,
      state,
      at: typeof hit.at === "string" ? hit.at : null,
      message: typeof hit.message === "string" ? hit.message : null,
    };
  });
}

/** Index of the first step that is not done or skipped; -1 when nothing is left. */
export function nextStepIndex(steps: HandoverStepView[]): number {
  for (let i = 0; i < steps.length; i++) {
    if (steps[i].state !== "done" && steps[i].state !== "skipped") return i;
  }
  return -1;
}

/** Returns a new list with the result of one step applied. */
export function applyStepResult(steps: HandoverStepView[], key: HandoverStepKey, state: StepState, message: string | null, atIso: string): HandoverStepView[] {
  return steps.map((s) => (s.key === key ? { ...s, state, at: atIso, message } : s));
}

export type ConfirmWord = "DISCONNECT" | "REVOKE";

/** The word a step needs before it may run, or null. */
export function confirmWordFor(key: HandoverStepKey): ConfirmWord | null {
  if (key === "disconnect") return "DISCONNECT";
  if (key === "revoke") return "REVOKE";
  return null;
}

/** Status after a run: DONE when nothing is left, INCOMPLETE on a failed step, NEEDS_CONFIRMATION when waiting for a word. */
export function deriveStatus(steps: HandoverStepView[], waitingForWord: boolean): HandoverStatus {
  const next = nextStepIndex(steps);
  if (next < 0) return "DONE";
  if (waitingForWord) return "NEEDS_CONFIRMATION";
  if (steps[next].state === "failed") return "INCOMPLETE";
  const started = steps.some((s) => s.state !== "todo");
  return started ? "RUNNING" : "OPEN";
}

/** The typed word the screen must ask for, derived from the stored status and the checklist. */
export function needsConfirmOf(status: HandoverStatus, steps: HandoverStepView[]): ConfirmWord | null {
  if (status !== "NEEDS_CONFIRMATION") return null;
  const i = nextStepIndex(steps);
  return i < 0 ? null : confirmWordFor(steps[i].key);
}

export function statusOf(raw: string): HandoverStatus {
  return (HANDOVER_STATUSES as readonly string[]).indexOf(raw) !== -1 ? (raw as HandoverStatus) : "OPEN";
}

/* ------------------------------------------------------------------ server-only report */

export interface HandoverReport {
  /** Application Password UUID. Server only, never in the DTO. */
  appPasswordUuid?: string;
  /** The advance call in progress holds the lease until this time (ISO). */
  leaseUntil?: string;
}

export function parseReport(raw: string | null | undefined): HandoverReport {
  const r = readJson<Record<string, unknown>>(raw, {});
  const out: HandoverReport = {};
  if (typeof r.appPasswordUuid === "string" && isUuidLike(r.appPasswordUuid)) out.appPasswordUuid = r.appPasswordUuid;
  if (typeof r.leaseUntil === "string") out.leaseUntil = r.leaseUntil;
  return out;
}

/** The UUID ends up in a URL path, so only the characters of a UUID are accepted. */
export function isUuidLike(v: unknown): v is string {
  return typeof v === "string" && /^[A-Fa-f0-9-]{8,64}$/.test(v);
}

export function leaseActive(report: HandoverReport, nowMs: number): boolean {
  if (!report.leaseUntil) return false;
  const t = Date.parse(report.leaseUntil);
  return Number.isFinite(t) && t > nowMs;
}

/* ------------------------------------------------------------------ DTO */

export interface HandoverRowLike {
  id: string;
  projectId: string;
  deploymentId: string | null;
  status: string;
  checklist: string;
  notes: string | null;
  bridgeRemovedAt: Date | null;
  credentialsRevokedAt: Date | null;
  verifiedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

/** Row to DTO. The `report` column (password UUID) is deliberately not an input. */
export function toHandoverDto(r: HandoverRowLike, extra: { projectName: string; customerName: string; siteUrl: string | null }): HandoverDto {
  const steps = parseChecklist(r.checklist);
  const status = statusOf(r.status);
  return {
    id: r.id,
    projectId: r.projectId,
    projectName: extra.projectName,
    customerName: extra.customerName,
    deploymentId: r.deploymentId,
    siteUrl: extra.siteUrl,
    status,
    steps,
    needsConfirm: needsConfirmOf(status, steps),
    notes: r.notes,
    bridgeRemovedAt: r.bridgeRemovedAt ? r.bridgeRemovedAt.toISOString() : null,
    credentialsRevokedAt: r.credentialsRevokedAt ? r.credentialsRevokedAt.toISOString() : null,
    verifiedAt: r.verifiedAt ? r.verifiedAt.toISOString() : null,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

/* ------------------------------------------------------------------ precheck rules */

export interface DeploymentFacts {
  id: string;
  projectId: string;
  kind: string;
  status: string;
  /** WbDeployment.qa (JSON text). */
  qa: string;
  /** WbDeployment.result (JSON text). */
  result: string;
}

export function isQaApproved(qaRaw: string): boolean {
  const qa = readJson<{ approval?: unknown }>(qaRaw, {});
  return qa.approval !== null && qa.approval !== undefined;
}

export function isRolledBack(resultRaw: string): boolean {
  const r = readJson<{ revertedById?: unknown }>(resultRaw, {});
  return r.revertedById !== null && r.revertedById !== undefined;
}

/** A Thai message for the first rule the deployment breaks, or null when it may be handed over. */
export function checkDeploymentForHandover(dep: DeploymentFacts, projectId: string, newestDoneFinalId: string | null): string | null {
  if (dep.projectId !== projectId) return "การ push นี้ไม่ใช่ของโปรเจกต์นี้";
  if (dep.kind !== "FINAL") return "ส่งมอบได้เฉพาะการ push จริง (FINAL) เท่านั้น ไม่ใช่พรีวิวหรือการย้อนกลับ";
  if (dep.status !== "DONE") return "การ push จริงยังไม่สำเร็จ ต้องให้การ push จริงเสร็จสมบูรณ์ก่อนส่งมอบ";
  if (isRolledBack(dep.result)) return "การ push นี้ถูกย้อนกลับไปแล้ว ต้อง push จริงใหม่ก่อนส่งมอบ";
  if (newestDoneFinalId !== null && newestDoneFinalId !== dep.id) return "มีการ push จริงที่ใหม่กว่านี้แล้ว ให้ส่งมอบจากการ push ล่าสุดเท่านั้น";
  if (!isQaApproved(dep.qa)) return "การ push จริงนี้ยังไม่ผ่านการอนุมัติ QA ต้องอนุมัติ QA ก่อนส่งมอบ";
  return null;
}

export const DRIFT_MESSAGE = "มีการแก้ไขเว็บใน WordPress หลังการ push ล่าสุด กรุณา push ใหม่หรือยอมรับการแก้ไขนั้นก่อนส่งมอบ";
export const ACTIVE_JOB_MESSAGE = "Bridge ยังมีงาน import หรือ rollback ที่ทำงานอยู่ รอให้เสร็จก่อนแล้วลองอีกครั้ง";
export const REVOKED_CONNECTION_MESSAGE = "การเชื่อมต่อของเว็บนี้ถูกยกเลิกไปแล้ว ไม่สามารถทำขั้นตอนส่งมอบต่อได้";
export const PLUGIN_MANUAL_MESSAGE = "ลบปลั๊กอินอัตโนมัติไม่ได้ ให้ผู้ดูแลเว็บเข้าหน้า Plugins แล้วลบปลั๊กอิน “MarsOS Website Bridge” ด้วยตัวเอง";
export const PASSWORD_MANUAL_MESSAGE = "เพิกถอนรหัสอัตโนมัติไม่ได้ ให้ผู้ดูแลเว็บเข้า WordPress (Users > Profile) ลบ Application Password ของ MarsOS ด้วยตัวเอง แล้วกดทำขั้นถัดไปเพื่อตรวจอีกครั้ง";
export const VERIFY_STILL_WORKS_MESSAGE = "รหัสเดิมยังใช้งานได้อยู่ ต้องลบ Application Password ใน WordPress ก่อน (Users > Profile) แล้วกดตรวจอีกครั้ง";
