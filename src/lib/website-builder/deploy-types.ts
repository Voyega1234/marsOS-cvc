/**
 * The contract of push (WordPress deployment), visual QA and handover. Types and small constant tables only:
 * client-safe, no server import. The state machine lives in deploy-logic.ts / deploy-server.ts, the handover in
 * handover-server.ts, the QA in qa-logic.ts / qa-server.ts.
 */

/* ================================================================== push */

export const DEPLOY_KINDS = ["PREVIEW", "FINAL", "ROLLBACK"] as const;
export type DeployKind = (typeof DEPLOY_KINDS)[number];

/**
 * QUEUED: created, nothing sent yet. RUNNING: one request holds the lease and works on it. WAITING: between two
 * `advance` calls (also after a rate limit or a network error). NEEDS_CONFIRMATION: stopped until the user
 * confirms an overwrite. The last four are final.
 */
export const DEPLOY_STATUSES = ["QUEUED", "RUNNING", "WAITING", "NEEDS_CONFIRMATION", "DONE", "FAILED", "ROLLED_BACK", "CANCELLED"] as const;
export type DeployStatus = (typeof DEPLOY_STATUSES)[number];
export const DEPLOY_FINAL_STATUSES: readonly DeployStatus[] = ["DONE", "FAILED", "ROLLED_BACK", "CANCELLED"];
export const isDeployFinal = (s: string): boolean => (DEPLOY_FINAL_STATUSES as readonly string[]).indexOf(s) !== -1;

/** In the order they run. A ROLLBACK deployment has the single phase "rollback". */
export const DEPLOY_PHASES = ["freeze", "caps", "status", "assets", "compile", "validate", "begin", "parts", "commit", "stepping", "finalize", "rollback"] as const;
export type DeployPhase = (typeof DEPLOY_PHASES)[number];

export const DEPLOY_PHASE_LABEL: Record<DeployPhase, string> = {
  freeze: "ล็อกเวอร์ชันของทุกหน้า",
  caps: "ตรวจความพร้อมของ WordPress",
  status: "ตรวจสถานะงานในเว็บ",
  assets: "อัปโหลดรูปภาพ",
  compile: "สร้างแพ็กเกจ Elementor",
  validate: "ให้ Bridge ตรวจแพ็กเกจ",
  begin: "เริ่มงาน import",
  parts: "ส่งไฟล์ในแพ็กเกจ",
  commit: "ยืนยันแพ็กเกจ",
  stepping: "WordPress กำลังเขียนหน้าเว็บ",
  finalize: "อ่านผลลัพธ์",
  rollback: "ย้อนกลับไปก่อนการ push",
};

export const DEPLOY_STATUS_LABEL: Record<DeployStatus, string> = {
  QUEUED: "รอเริ่ม",
  RUNNING: "กำลังทำงาน",
  WAITING: "กำลังทำงาน",
  NEEDS_CONFIRMATION: "รอยืนยัน",
  DONE: "สำเร็จ",
  FAILED: "ไม่สำเร็จ",
  ROLLED_BACK: "ย้อนกลับแล้ว",
  CANCELLED: "ยกเลิกแล้ว",
};

export interface DeployReportPage {
  /** MarsOS page id. */
  pageId: string;
  title: string;
  slug: string;
  wpId: number;
  /** Public URL of the page in WordPress, as the bridge reported it. */
  url: string;
  /** "created" | "updated" (the bridge's word, shown as is; a page that is pushed again is always "updated"). */
  action: string;
}

/** The bridge job report, reduced to what may be shown. Never the raw bridge `details`. */
export interface DeployReport {
  pages: DeployReportPage[];
  kitChanged: boolean;
  seo: { written: number; skipped: number } | null;
  unpublished: number;
  warnings: Array<{ code: string; message: string }>;
}

/** Why a deployment waits in NEEDS_CONFIRMATION. */
export interface DeployConfirm {
  kind: "force-drift";
  /** Pages edited or deleted in WordPress after the previous push. */
  pages: Array<{ pageId: string; title: string; wpId: number; state: "changed" | "deleted" }>;
  /** True when the Elementor site settings (kit) were edited in WordPress. */
  kit: boolean;
}

export interface DeploymentDto {
  id: string;
  projectId: string;
  connectionId: string;
  /** Site address of the connection, for display. */
  siteUrl: string;
  kind: DeployKind;
  status: DeployStatus;
  phase: DeployPhase | null;
  progress: { done: number; total: number; unit: string } | null;
  packageHash: string | null;
  /** True once a bridge job exists for it. The job id itself is not sent to the browser. */
  hasRemoteJob: boolean;
  rollbackOfId: string | null;
  /** Id of the ROLLBACK deployment that reverted this one, when there is one. */
  revertedById: string | null;
  error: { code: string; message: string } | null;
  confirm: DeployConfirm | null;
  report: DeployReport | null;
  /** Last lines of the masked log, oldest first. */
  log: string[];
  qa: QaState;
  /** Server-computed switches for the buttons. */
  can: { advance: boolean; cancel: boolean; rollback: boolean; abandon: boolean };
  createdById: string;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  updatedAt: string;
}

/** POST /api/website-builder/projects/[id]/deployments → 201 { deployment } · 409 { error, code: "E_PUSH_ACTIVE", activeDeploymentId } */
export interface CreateDeploymentInput {
  kind: "PREVIEW" | "FINAL";
  connectionId: string;
}

/** GET /api/website-builder/projects/[id]/deployments → { deployments } (newest first, at most 30) */
export interface DeploymentListResponse {
  deployments: DeploymentDto[];
  /** What the screen needs to offer a new push. */
  targets: DeployTargets;
}

export interface DeployTarget {
  connectionId: string;
  name: string;
  siteUrl: string;
  status: string;
  /** Null when a push may start; otherwise the Thai reason it may not. */
  blocked: string | null;
}

/** A WordPress connection the project may be pointed at for one kind of push. */
export interface DeployTargetOption {
  connectionId: string;
  name: string;
  siteUrl: string;
  status: string;
}

/**
 * PUT /api/website-builder/projects/[id]/deployments/targets → 200 { targets }
 * Points the project at a WordPress connection for preview pushes or for the real site; null clears the choice.
 * 409 while a push of this project is running on the current site, and for the real site once it has been pushed.
 */
export interface SetDeployTargetInput {
  kind: "PREVIEW" | "FINAL";
  connectionId: string | null;
}

export interface DeployTargets {
  preview: DeployTarget | null;
  final: DeployTarget | null;
  /** Connections of type "preview" this project may use (its customer's, or not tied to a customer). */
  previewOptions: DeployTargetOption[];
  /** Connections of type "real site" this project may use. */
  finalOptions: DeployTargetOption[];
  /** True when the project is locked by a client approval (a FINAL push needs it). */
  approved: boolean;
  pageCount: number;
}

/**
 * POST /api/website-builder/deployments/[id]/advance (empty body) → 200 AdvanceOutput.
 * One call does a bounded slice of work (well under the route time limit) and returns. The screen calls it again
 * while `next === "poll"`, waiting `retryAfterMs` first. `busy` means another request holds the lease right now.
 */
export interface AdvanceOutput {
  deployment: DeploymentDto;
  next: "poll" | "confirm" | "done";
  retryAfterMs: number;
  busy: boolean;
}

/** POST /api/website-builder/deployments/[id]/confirm */
export interface ConfirmDeploymentInput {
  action: "force-drift";
  confirm: "FORCE";
}
/** POST /api/website-builder/deployments/[id]/cancel */
export interface CancelDeploymentInput {
  confirm: "CANCEL";
}
/** POST /api/website-builder/deployments/[id]/rollback → 201 { deployment } (a NEW row of kind ROLLBACK) */
export interface RollbackDeploymentInput {
  confirm: "ROLLBACK";
  /** Overwrite edits made in WordPress after the push. */
  force?: boolean;
}
/** POST /api/website-builder/deployments/[id]/abandon (admin only): marks a stuck row FAILED without calling WordPress. */
export interface AbandonDeploymentInput {
  /** The project name, typed by the user. */
  confirm: string;
}

/* ================================================================== visual QA */

export const QA_VIEWPORTS = [1440, 768, 390] as const;
export type QaViewport = (typeof QA_VIEWPORTS)[number];

export interface QaCheck {
  /** Stable key, e.g. "title", "h1", "headings", "text", "images", "links", "buttons", "noindex", "canonical". */
  key: string;
  label: string;
  ok: boolean;
  /** Short human text of what MarsOS has and what WordPress served. */
  expected: string;
  actual: string;
}

export interface QaStructuralPage {
  pageId: string;
  title: string;
  url: string;
  /** HTTP status of the WordPress page; 0 when it could not be fetched. */
  httpStatus: number;
  ok: boolean;
  checks: QaCheck[];
}

/** Made by the server: the pushed page's HTML compared with the MarsOS render of the same page version. */
export interface QaStructuralReport {
  format: 1;
  ranAt: string;
  ok: boolean;
  pages: QaStructuralPage[];
}

export interface QaVisualShot {
  viewport: QaViewport;
  /** Share of pixels that differ, 0..1. Null when the comparison could not be made. */
  diffRatio: number | null;
  /** Page height in CSS pixels on each side. */
  marsosHeight: number | null;
  wpHeight: number | null;
  note: string | null;
}

export interface QaVisualPage {
  pageId: string;
  title: string;
  shots: QaVisualShot[];
}

/** Made by scripts/wb-visual-qa.mjs (Playwright, on a staff machine) and uploaded as JSON. */
export interface QaVisualReport {
  format: 1;
  ranAt: string;
  /** Must equal the deployment id it is uploaded to. */
  deploymentId: string;
  /** diffRatio at or under this passes. */
  threshold: number;
  ok: boolean;
  pages: QaVisualPage[];
}

export interface QaApproval {
  approvedAt: string;
  approvedById: string;
  approvedByName: string;
  note: string | null;
}

/** Stored as JSON in WbDeployment.qa. */
export interface QaState {
  structural: QaStructuralReport | null;
  visual: QaVisualReport | null;
  approval: QaApproval | null;
}

export const EMPTY_QA: QaState = { structural: null, visual: null, approval: null };

/** One page pair for the Playwright script and for the side-by-side viewer. */
export interface QaPlanPage {
  pageId: string;
  title: string;
  wpUrl: string;
  /** Same-origin MarsOS render of the page (login required): "/api/website-builder/pages/<id>/canvas". */
  marsosPath: string;
}

/** GET /api/website-builder/deployments/[id]/qa → { qa, plan } */
export interface QaResponse {
  qa: QaState;
  plan: { deploymentId: string; siteUrl: string; viewports: number[]; pages: QaPlanPage[] };
}
/** POST /api/website-builder/deployments/[id]/qa/run (empty body) → { qa }: runs the structural check now. */
/** POST /api/website-builder/deployments/[id]/qa/visual, body = QaVisualReport → { qa } */
/** POST /api/website-builder/deployments/[id]/qa/approve → { qa } */
export interface QaApproveInput {
  confirm: "APPROVE";
  note?: string | null;
}

/* ================================================================== handover */

/** In the order they run. */
export const HANDOVER_STEPS = ["precheck", "password-id", "disconnect", "remove-plugin", "bridge-gone", "revoke", "verify"] as const;
export type HandoverStepKey = (typeof HANDOVER_STEPS)[number];

export const HANDOVER_STEP_LABEL: Record<HandoverStepKey, string> = {
  precheck: "ตรวจว่า push จริงสำเร็จ ผ่าน QA และเว็บไม่ถูกแก้หลัง push",
  "password-id": "หารหัส Application Password ที่ระบบใช้อยู่",
  disconnect: "สั่ง MarsOS Bridge ตัดการเชื่อมต่อและปิดตัวเอง",
  "remove-plugin": "ลบไฟล์ปลั๊กอิน MarsOS Bridge ออกจากเว็บ",
  "bridge-gone": "ยืนยันว่า Bridge ไม่ตอบแล้ว",
  revoke: "เพิกถอน Application Password ใน WordPress",
  verify: "ยืนยันว่ารหัสเดิมใช้ไม่ได้แล้ว และลบรหัสออกจาก MarsOS",
};

/** OPEN: created. RUNNING: between steps. NEEDS_CONFIRMATION: waits for a typed word. INCOMPLETE: a step failed, can be resumed. */
export const HANDOVER_STATUSES = ["OPEN", "RUNNING", "NEEDS_CONFIRMATION", "INCOMPLETE", "DONE"] as const;
export type HandoverStatus = (typeof HANDOVER_STATUSES)[number];

export interface HandoverStepView {
  key: HandoverStepKey;
  label: string;
  /** "skipped" = could not be done automatically; `message` says what the customer's admin must do by hand. */
  state: "todo" | "done" | "failed" | "skipped";
  at: string | null;
  message: string | null;
}

export interface HandoverDto {
  id: string;
  projectId: string;
  projectName: string;
  customerName: string;
  deploymentId: string | null;
  siteUrl: string | null;
  status: HandoverStatus;
  steps: HandoverStepView[];
  /** The word the user must type before the next step runs, or null. */
  needsConfirm: "DISCONNECT" | "REVOKE" | null;
  notes: string | null;
  bridgeRemovedAt: string | null;
  credentialsRevokedAt: string | null;
  verifiedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** POST /api/website-builder/projects/[id]/handover → 201 { handover } */
export interface CreateHandoverInput {
  deploymentId: string;
  notes?: string | null;
}
/** POST /api/website-builder/handovers/[id]/advance → { handover } : runs steps until one needs a typed word, fails, or all are done. */
export interface AdvanceHandoverInput {
  confirm?: "DISCONNECT" | "REVOKE";
}
/** GET /api/website-builder/handovers → { handovers } · GET /api/website-builder/handovers/[id] → { handover } */
