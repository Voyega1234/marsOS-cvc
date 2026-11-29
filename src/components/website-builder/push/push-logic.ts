/** Pure decisions of the push screen: which deployment to show, how the polling loop waits and stops. No React here. */
import { DEPLOY_PHASES, isDeployFinal, type DeployPhase, type DeploymentDto } from "@/lib/website-builder/deploy-types";

export const MIN_POLL_MS = 800;
export const BUSY_POLL_MS = 2000;
export const MAX_POLL_FAILURES = 5;

/** The newest non-final deployment, else the newest one (the list is newest first). Null for an empty list. */
export function pickCurrent(list: DeploymentDto[]): DeploymentDto | null {
  for (let i = 0; i < list.length; i++) if (!isDeployFinal(list[i].status)) return list[i];
  return list.length > 0 ? list[0] : null;
}

/** True while the screen must keep calling advance: not final and not waiting for the user. */
export function shouldPoll(status: string): boolean {
  return !isDeployFinal(status) && status !== "NEEDS_CONFIRMATION";
}

/** Milliseconds to wait before the next advance call. */
export function nextDelayMs(out: { retryAfterMs: number; busy: boolean }): number {
  const asked = Number.isFinite(out.retryAfterMs) ? out.retryAfterMs : 0;
  const base = out.busy ? Math.max(BUSY_POLL_MS, asked) : asked;
  return Math.max(MIN_POLL_MS, Math.round(base));
}

/** Delay after a failed request: back off a little more with each failure. */
export function failureDelayMs(failures: number): number {
  return Math.min(8000, BUSY_POLL_MS * Math.max(1, failures));
}

export function shouldGiveUp(consecutiveFailures: number): boolean {
  return consecutiveFailures >= MAX_POLL_FAILURES;
}

export type PhaseState = "done" | "current" | "waiting";

/** Phases to list for a deployment: a ROLLBACK shows only "rollback", the rest hide it. */
export function phasesFor(kind: string): DeployPhase[] {
  if (kind === "ROLLBACK") return ["rollback"];
  return DEPLOY_PHASES.filter((p) => p !== "rollback");
}

export function phaseStates(d: Pick<DeploymentDto, "kind" | "status" | "phase">): Array<{ phase: DeployPhase; state: PhaseState }> {
  const list = phasesFor(d.kind);
  const idx = d.phase ? list.indexOf(d.phase) : -1;
  return list.map((phase, i) => {
    if (d.status === "DONE") return { phase, state: "done" as PhaseState };
    if (idx === -1) return { phase, state: "waiting" as PhaseState };
    if (i < idx) return { phase, state: "done" as PhaseState };
    if (i === idx) return { phase, state: "current" as PhaseState };
    return { phase, state: "waiting" as PhaseState };
  });
}

/** Percentage 0..100 for the progress bar, or null when there is nothing to show. */
export function progressPercent(p: { done: number; total: number } | null): number | null {
  if (!p || !(p.total > 0)) return null;
  return Math.max(0, Math.min(100, Math.round((p.done / p.total) * 100)));
}

/** Thai word for the bridge action of a page. */
export function actionLabel(action: string): string {
  if (action === "created") return "สร้างใหม่";
  if (action === "updated") return "อัปเดต";
  if (action === "unchanged") return "ไม่เปลี่ยน";
  return action;
}

/**
 * Thai text for a warning of the push report. Known codes get a fixed sentence; the only part taken from the
 * bridge's message is a leading file or plugin name made of plain name characters. An unknown code keeps the
 * bridge's own message so nothing is hidden.
 */
export function warningText(code: string, message: string): string {
  const m = /^([A-Za-z0-9._\/-]{1,80}) is /.exec(message);
  const name = m ? m[1] : "";
  if (code === "W_P1_SKIPPED") {
    if (name === "navigation.json") return "เมนูของเว็บ (navigation.json) ยังไม่ถูกส่งขึ้น WordPress ใน Bridge เวอร์ชันนี้ ต้องตั้งเมนูใน WordPress เอง";
    return `${name || "บางส่วนของแพ็กเกจ"} ยังไม่ถูกนำไปใช้ใน Bridge เวอร์ชันนี้`;
  }
  if (code === "W_CAP_YOAST") return "เว็บนี้ยังไม่ได้เปิดใช้ Yoast SEO ค่า SEO ถูกเก็บไว้แล้ว และจะมีผลเมื่อเปิดใช้ Yoast";
  if (code === "W_CACHE_PLUGIN") return `เว็บนี้มีปลั๊กอิน cache${name ? ` (${name})` : ""} ทำงานอยู่ ถ้าหน้าเว็บยังไม่เปลี่ยน ให้ล้าง cache ใน WordPress`;
  return message;
}

/** The typed words must match exactly (after trimming). */
export function typedMatches(typed: string, word: string): boolean {
  return word.length > 0 && typed.trim() === word;
}

/** Only http(s) links are rendered as links. */
export function safeHref(url: string): string | null {
  return /^https?:\/\//i.test(url) ? url : null;
}
