/**
 * Pure parts of the push state machine (no prisma, no network): the stored state JSON, the masked log, the
 * error classifier, the button switches and the mappers from the bridge's answers to the DTOs.
 * deploy-server.ts holds the database and bridge side.
 */
import type { BridgeCapabilities } from "./elementor/types";
import type { BridgeReport, DriftReport } from "./bridge/client-types";
import type { PushPinned } from "./deploy-build";
import {
  DEPLOY_PHASES, EMPTY_QA, isDeployFinal,
  type DeployConfirm, type DeployKind, type DeployPhase, type DeployReport, type DeployStatus, type QaState,
} from "./deploy-types";

/* ------------------------------------------------------------------ phases */

/** The phases of one kind, in the order they run. */
export function phasesFor(kind: string): DeployPhase[] {
  if (kind === "ROLLBACK") return ["rollback"];
  return DEPLOY_PHASES.filter((p) => p !== "rollback");
}

export function firstPhase(kind: string): DeployPhase {
  return phasesFor(kind)[0];
}

/** The phase after `phase`, or null after the last one. */
export function nextPhase(kind: string, phase: string): DeployPhase | null {
  const list = phasesFor(kind);
  const i = list.indexOf(phase as DeployPhase);
  return i >= 0 && i + 1 < list.length ? list[i + 1] : null;
}

export function isPhase(v: unknown): v is DeployPhase {
  return typeof v === "string" && (DEPLOY_PHASES as readonly string[]).indexOf(v) !== -1;
}

/** True once the commit call succeeded: from here on the bridge job is no longer cancelled automatically. */
export function commitSucceeded(kind: string, phase: string): boolean {
  if (kind === "ROLLBACK") return false;
  return phase === "stepping" || phase === "finalize";
}

/* ------------------------------------------------------------------ stored state */

export interface PendingKey {
  op: string;
  key: string;
}

export interface DeployProgress {
  done: number;
  total: number;
  unit: string;
}

export interface DeployState {
  phase: DeployPhase;
  /** Failures in a row in the current phase. */
  attempts: number;
  pinned: PushPinned | null;
  caps: BridgeCapabilities | null;
  assetCursor: number;
  partCursor: number;
  pendingKey: PendingKey | null;
  force: boolean;
  confirm: DeployConfirm | null;
  remote: { state: string; progress: DeployProgress | null } | null;
  report: DeployReport | null;
  error: { code: string; message: string } | null;
  revertedById: string | null;
  retryAt: number | null;
  /** Extras of the machine itself. */
  progress: DeployProgress | null;
  recompiled: boolean;
  resentOnce: boolean;
  resend: string[] | null;
  step: number;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const finiteNum = (v: unknown, d: number): number => (typeof v === "number" && Number.isFinite(v) ? v : d);
const strOrNull = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

function parseProgress(v: unknown): DeployProgress | null {
  if (!isObj(v)) return null;
  return { done: finiteNum(v.done, 0), total: finiteNum(v.total, 0), unit: typeof v.unit === "string" ? v.unit : "" };
}

export function defaultState(kind: string): DeployState {
  return {
    phase: firstPhase(kind), attempts: 0, pinned: null, caps: null, assetCursor: 0, partCursor: 0, pendingKey: null,
    force: false, confirm: null, remote: null, report: null, error: null, revertedById: null, retryAt: null,
    progress: null, recompiled: false, resentOnce: false, resend: null, step: 0,
  };
}

/** Reads the `result` column. Anything missing or broken falls back to the default. */
export function readState(raw: string | null | undefined, kind: string): DeployState {
  const d = defaultState(kind);
  let o: unknown = null;
  try {
    o = raw ? JSON.parse(raw) : null;
  } catch {
    o = null;
  }
  if (!isObj(o)) return d;
  const phase = isPhase(o.phase) && phasesFor(kind).indexOf(o.phase) !== -1 ? o.phase : d.phase;
  const pk = isObj(o.pendingKey) && typeof o.pendingKey.op === "string" && typeof o.pendingKey.key === "string"
    ? { op: o.pendingKey.op, key: o.pendingKey.key } : null;
  const remote = isObj(o.remote) ? { state: typeof o.remote.state === "string" ? o.remote.state : "", progress: parseProgress(o.remote.progress) } : null;
  const err = isObj(o.error) && typeof o.error.code === "string" ? { code: o.error.code, message: typeof o.error.message === "string" ? o.error.message : "" } : null;
  return {
    phase,
    attempts: Math.max(0, Math.floor(finiteNum(o.attempts, 0))),
    pinned: isObj(o.pinned) && Array.isArray(o.pinned.pages) ? (o.pinned as unknown as PushPinned) : null,
    caps: isObj(o.caps) ? (o.caps as unknown as BridgeCapabilities) : null,
    assetCursor: Math.max(0, Math.floor(finiteNum(o.assetCursor, 0))),
    partCursor: Math.max(0, Math.floor(finiteNum(o.partCursor, 0))),
    pendingKey: pk,
    force: o.force === true,
    confirm: isObj(o.confirm) && o.confirm.kind === "force-drift" && Array.isArray(o.confirm.pages) ? (o.confirm as unknown as DeployConfirm) : null,
    remote,
    report: isObj(o.report) && Array.isArray(o.report.pages) ? (o.report as unknown as DeployReport) : null,
    error: err,
    revertedById: strOrNull(o.revertedById),
    retryAt: typeof o.retryAt === "number" && Number.isFinite(o.retryAt) ? o.retryAt : null,
    progress: parseProgress(o.progress),
    recompiled: o.recompiled === true,
    resentOnce: o.resentOnce === true,
    resend: Array.isArray(o.resend) ? o.resend.filter((x): x is string => typeof x === "string") : null,
    step: Math.max(0, Math.floor(finiteNum(o.step, 0))),
  };
}

export function writeState(s: DeployState): string {
  return JSON.stringify(s);
}

/** Moves to a phase and resets what belongs to the one that just ended. */
export function gotoPhase(s: DeployState, phase: DeployPhase): void {
  s.phase = phase;
  s.attempts = 0;
  s.retryAt = null;
}

/* ------------------------------------------------------------------ log */

export const LOG_MAX_LINES = 500;
export const LOG_DTO_LINES = 40;
const LOG_LINE_MAX = 300;

/**
 * Hides what must never reach the log: Authorization values, passwords, user names, tokens, UUIDs (idempotency
 * keys, job ids) and WordPress Application Passwords (six groups of four letters).
 */
export function maskLogText(text: string): string {
  return text
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, "$1 ***")
    .replace(/\b(authorization|password|passwd|pwd|app[_-]?password|username|user|idempotency[_-]?key|key|token|secret|job[_-]?id)\s*["']?\s*[:=]\s*["']?[^\s,;"'}]+/gi, "$1=***")
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "***")
    .replace(/\b(?:[A-Za-z0-9]{4}\s){5}[A-Za-z0-9]{4}\b/g, "***")
    .replace(/\b[A-Za-z0-9+/_-]{40,}={0,2}/g, "***");
}

export function logLines(log: string | null | undefined): string[] {
  return (log || "").split("\n").filter((l) => l.length > 0);
}

/** Adds one "ISO-time message" line (masked, one line, cut) and keeps the last 500 lines. */
export function appendLog(log: string | null | undefined, message: string, at: Date): string {
  const clean = maskLogText(message.replace(/[\r\n]+/g, " ")).slice(0, LOG_LINE_MAX);
  const lines = logLines(log);
  lines.push(`${at.toISOString()} ${clean}`);
  return lines.slice(-LOG_MAX_LINES).join("\n");
}

export function lastLogLines(log: string | null | undefined, n = LOG_DTO_LINES): string[] {
  return logLines(log).slice(-n);
}

/* ------------------------------------------------------------------ errors */

export const MAX_PHASE_ATTEMPTS = 5;
const DEFAULT_RATE_WAIT_MS = 60_000;

export interface ErrorLike {
  code?: unknown;
  status?: unknown;
  retryAfterMs?: unknown;
  network?: unknown;
}

export interface ErrorDecision {
  /** What the deployment becomes. */
  status: "WAITING" | "NEEDS_CONFIRMATION" | "FAILED";
  code: string;
  /** Wait before the next attempt (WAITING only). */
  retryAfterMs: number;
  /** Failures in a row in this phase after this one. */
  attempts: number;
  kind: "rate_limit" | "retry" | "drift" | "fail";
}

/** Backoff of a transient failure: 2 s, 4 s, 6 s ... up to 30 s. */
export function backoffMs(attempts: number): number {
  return Math.min(30_000, 2_000 * Math.max(1, attempts));
}

/** BridgeError-like input to what the machine does next. `attempts` = failures in a row before this one. */
export function classifyError(e: ErrorLike, attempts: number): ErrorDecision {
  const code = typeof e.code === "string" && /^[A-Za-z0-9_]{1,64}$/.test(e.code) ? e.code : "E_UNKNOWN";
  const status = typeof e.status === "number" ? e.status : 0;
  if (code === "E_RATE_LIMIT" || status === 429) {
    const wait = typeof e.retryAfterMs === "number" && Number.isFinite(e.retryAfterMs) && e.retryAfterMs >= 0 ? Math.round(e.retryAfterMs) : DEFAULT_RATE_WAIT_MS;
    return { status: "WAITING", code: "E_RATE_LIMIT", retryAfterMs: wait, attempts, kind: "rate_limit" };
  }
  if (code === "E_DRIFT" || code === "E_ROLLBACK_DRIFT") {
    return { status: "NEEDS_CONFIRMATION", code, retryAfterMs: 0, attempts, kind: "drift" };
  }
  if (e.network === true || status >= 500 || code === "E_NETWORK" || code === "E_TIMEOUT") {
    const n = attempts + 1;
    if (n >= MAX_PHASE_ATTEMPTS) return { status: "FAILED", code: code === "E_UNKNOWN" ? "E_NETWORK" : code, retryAfterMs: 0, attempts: n, kind: "fail" };
    return { status: "WAITING", code: code === "E_UNKNOWN" ? "E_NETWORK" : code, retryAfterMs: backoffMs(n), attempts: n, kind: "retry" };
  }
  return { status: "FAILED", code, retryAfterMs: 0, attempts, kind: "fail" };
}

/** Thai text of a refused rollback, by the bridge's code. */
export function rollbackRefusalMessage(code: string): string {
  switch (code) {
    case "E_ROLLBACK_SUPERSEDED": return "ย้อนกลับไม่ได้ เพราะมี push ที่ใหม่กว่าทับอยู่ ต้องย้อนกลับอันใหม่กว่าก่อน";
    case "E_SNAPSHOT_EXPIRED": return "ย้อนกลับไม่ได้ เพราะข้อมูลสำรองก่อน push หมดอายุแล้ว (เกิน 30 วัน)";
    case "E_SNAPSHOT_MISSING": return "ย้อนกลับไม่ได้ เพราะไม่พบข้อมูลสำรองก่อน push ในเว็บ";
    case "E_JOB_STATE": return "ย้อนกลับไม่ได้ เพราะงาน push นั้นไม่อยู่ในสถานะที่ย้อนกลับได้";
    case "E_JOB_NOT_FOUND": return "ย้อนกลับไม่ได้ เพราะเว็บไม่พบงาน push นั้นแล้ว";
    default: return "ย้อนกลับไม่สำเร็จ";
  }
}

/**
 * Thai text for a write the site undid by itself, when the bridge says exactly why and the reason is one the
 * user can fix. Today that is one case: the page's slug is already used by another post on the site, so
 * WordPress stored it under a different slug (E_VERIFY_FAILED with pointer "/slug"). Null for everything else.
 * The page title and slug come from MarsOS's own pinned index, never from the site's answer.
 */
export function rolledBackReason(error: { code?: unknown; details?: unknown } | null | undefined, index: PageIndex): string | null {
  if (!error || error.code !== "E_VERIFY_FAILED") return null;
  const d = error.details;
  if (typeof d !== "object" || d === null) return null;
  const pointer = (d as Record<string, unknown>).pointer;
  const pageId = (d as Record<string, unknown>).marsosPageId;
  if (pointer !== "/slug" || typeof pageId !== "string") return null;
  const page = Object.prototype.hasOwnProperty.call(index, pageId) ? index[pageId] : undefined;
  if (!page) return "เว็บนี้มีหน้าหรือโพสต์อื่นใช้ slug เดียวกับหน้าที่ push อยู่แล้ว WordPress จึงย้อนกลับให้อัตโนมัติ กรุณาเปลี่ยน slug ของหน้า หรือลบ/เปลี่ยน slug ของหน้าเดิมในเว็บ แล้ว push ใหม่";
  return `หน้า “${page.title}” ใช้ slug “${page.slug}” ไม่ได้ เพราะเว็บนี้มีหน้าหรือโพสต์อื่นใช้ slug นี้อยู่แล้ว WordPress จึงย้อนกลับให้อัตโนมัติ กรุณาเปลี่ยน slug ของหน้านี้ หรือลบ/เปลี่ยน slug ของหน้าเดิมในเว็บ แล้ว push ใหม่`;
}

/** Message of a failure that scrubBridgeError has no better text for. */
export const GENERIC_FAIL_MESSAGE = "การ push ไม่สำเร็จ";

/* ------------------------------------------------------------------ caps */

export type CapsCheck = { ok: true } | { ok: false; code: string; message: string };

/** What the site must offer before anything is sent. `requireHttps` is false in local development only. */
export function checkCaps(caps: BridgeCapabilities, kind: string, requireHttps: boolean): CapsCheck {
  if (!caps.bridge.supported || caps.bridge.api !== 1) {
    return { ok: false, code: "E_CAP_BRIDGE", message: "เวอร์ชันของปลั๊กอิน MarsOS Bridge บนเว็บนี้ไม่รองรับ กรุณาอัปเดตปลั๊กอิน" };
  }
  if (!caps.user.manageOptions) {
    return { ok: false, code: "E_CAP_USER", message: "บัญชี WordPress ที่เชื่อมต่อไม่มีสิทธิ์ผู้ดูแล (manage_options)" };
  }
  if (!caps.elementor.active) {
    return { ok: false, code: "E_CAP_ELEMENTOR", message: "เว็บยังไม่ได้เปิดใช้ Elementor" };
  }
  if (requireHttps && !caps.wp.https) {
    return { ok: false, code: "E_CAP_HTTPS", message: "เว็บต้องใช้ https จึงจะ push ได้" };
  }
  if (kind === "PREVIEW" && caps.wp.blogPublic !== false) {
    return {
      ok: false,
      code: "E_PREVIEW_PUBLIC",
      message: "เว็บพรีวิวยังเปิดให้ search engine จัดทำดัชนี กรุณาไปที่ Settings > Reading ในเว็บพรีวิว แล้วติ๊ก \"Discourage search engines from indexing this site\" ก่อน",
    };
  }
  return { ok: true };
}

/* ------------------------------------------------------------------ buttons / next */

export function nextOf(status: string): "poll" | "confirm" | "done" {
  if (isDeployFinal(status)) return "done";
  if (status === "NEEDS_CONFIRMATION") return "confirm";
  return "poll";
}

export interface CanInput {
  status: string;
  kind: string;
  phase: string;
  /** This row is the newest DONE import (PREVIEW or FINAL) of its connection. */
  isNewestDoneImport: boolean;
  revertedById: string | null;
  hasRemoteJob: boolean;
  /** A rollback call may already be on its way. */
  hasPendingKey: boolean;
  isAdmin: boolean;
}

export function canOf(i: CanInput): { advance: boolean; cancel: boolean; rollback: boolean; abandon: boolean } {
  const final = isDeployFinal(i.status);
  const isImport = i.kind === "PREVIEW" || i.kind === "FINAL";
  return {
    advance: !final && i.status !== "NEEDS_CONFIRMATION",
    cancel: !final && !commitSucceeded(i.kind, i.phase) && !(i.kind === "ROLLBACK" && i.hasPendingKey),
    rollback: i.status === "DONE" && isImport && i.hasRemoteJob && i.isNewestDoneImport && !i.revertedById,
    abandon: !final && i.isAdmin,
  };
}

/* ------------------------------------------------------------------ mappers */

export type PageIndex = Record<string, { title: string; slug: string; versionId?: string }>;

const capText = (v: unknown, max: number): string => (typeof v === "string" ? v.slice(0, max) : "");

/** The bridge job report reduced to what may be shown. Never copies raw `details`. */
export function mapReport(report: BridgeReport | null | undefined, index: PageIndex): DeployReport {
  const r: BridgeReport = report && typeof report === "object" ? report : {};
  const pages = (Array.isArray(r.pages) ? r.pages : []).map((p) => {
    const known = index[p.marsosPageId];
    return {
      pageId: capText(p.marsosPageId, 100),
      title: known ? known.title : capText(p.marsosPageId, 100),
      slug: known ? known.slug : "",
      wpId: typeof p.wpId === "number" ? p.wpId : 0,
      url: capText(p.url, 2000),
      action: capText(p.action, 40),
    };
  });
  const kit = r.kit;
  const kitChanged = !!kit && (!Array.isArray(kit.changedKeys) || kit.changedKeys.length > 0);
  const seo = r.seo && typeof r.seo.written === "number" && typeof r.seo.skipped === "number" ? { written: r.seo.written, skipped: r.seo.skipped } : null;
  const warnings = (Array.isArray(r.warnings) ? r.warnings : []).slice(0, 50).map((w) => ({ code: capText(w && w.code, 64), message: capText(w && w.message, 300) }));
  return { pages, kitChanged, seo, unpublished: Array.isArray(r.unpublished) ? r.unpublished.length : 0, warnings };
}

/**
 * The pages that were edited or deleted in WordPress: the `drift` list of the validate answer plus the status
 * based drift report, joined by MarsOS page id.
 *
 * The status report covers every page the Bridge ever managed on the site, so it is narrowed to this push:
 * a page that was deleted in WordPress and is not part of this push has nothing to overwrite and is left out
 * (otherwise it would ask for a confirmation on every push, forever). A page that was edited in WordPress stays
 * in the list even when it is not part of this push, because the push may unpublish it.
 */
export function mapConfirm(
  validateDrift: Array<{ marsosPageId: string; wpId: number }> | undefined,
  report: DriftReport | null | undefined,
  index: PageIndex,
): DeployConfirm {
  const byId: Record<string, { pageId: string; title: string; wpId: number; state: "changed" | "deleted" }> = {};
  const order: string[] = [];
  const known = (id: string): boolean => Object.prototype.hasOwnProperty.call(index, id);
  const add = (id: string, wpId: number, state: "changed" | "deleted") => {
    if (!id) return;
    if (state === "deleted" && !known(id)) return;
    const prev = Object.prototype.hasOwnProperty.call(byId, id) ? byId[id] : null;
    if (!prev) order.push(id);
    const title = known(id) ? index[id].title : `หน้าที่ไม่อยู่ในโปรเจกต์นี้แล้ว (WordPress ID ${wpId})`;
    byId[id] = { pageId: id, title, wpId, state: prev && prev.state === "deleted" ? "deleted" : state };
  };
  for (const d of validateDrift || []) add(d.marsosPageId, d.wpId, "changed");
  if (report) {
    for (const p of report.pages) {
      if (p.state === "changed" || p.state === "deleted") add(p.marsosPageId, p.wpId, p.state);
    }
  }
  return { kind: "force-drift", pages: order.map((id) => byId[id]), kit: !!report && !!report.kit && report.kit.state === "changed" };
}

/** True when the list holds something the user has to decide about. */
export function confirmNeeded(c: DeployConfirm): boolean {
  return c.pages.length > 0 || c.kit;
}

/** Empty drift list for a rollback that the bridge refused (the bridge's details are not copied). */
export function emptyConfirm(): DeployConfirm {
  return { kind: "force-drift", pages: [], kit: false };
}

/* ------------------------------------------------------------------ qa */

/** The `qa` column, leniently: whatever part is missing or not an object is null. */
export function parseQa(raw: string | null | undefined): QaState {
  let o: unknown = null;
  try {
    o = raw ? JSON.parse(raw) : null;
  } catch {
    o = null;
  }
  if (!isObj(o)) return { structural: EMPTY_QA.structural, visual: EMPTY_QA.visual, approval: EMPTY_QA.approval };
  const part = <T>(v: unknown): T | null => (isObj(v) ? (v as unknown as T) : null);
  return {
    structural: part<NonNullable<QaState["structural"]>>(o.structural),
    visual: part<NonNullable<QaState["visual"]>>(o.visual),
    approval: part<NonNullable<QaState["approval"]>>(o.approval),
  };
}

export type { DeployKind, DeployStatus };
