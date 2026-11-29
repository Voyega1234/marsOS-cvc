/**
 * Handover & Disconnect: after the final push MarsOS removes its own access to the customer's WordPress in a
 * checked, resumable sequence (see HANDOVER_STEPS). Every query filters by organizationId. No import from
 * @/lib/auth. Nothing secret reaches a DTO, a log or an error message: the Application Password UUID lives only in
 * the `report` column.
 */
import { prisma } from "@/lib/prisma";
import type { BridgeClient } from "./bridge/client";
import { BridgeError } from "./bridge/client";
import { scrubBridgeError, withBridgeClient, wpCoreFetch, wpDeleteBridgePlugin, type CoreFetchInit } from "./bridge-server";
import { revokeConnection } from "./connections-server";
import { syncProjectStage } from "./project-stage";
import { customerNames } from "./projects-server";
import type { WbCtx } from "./server";
import { WbError, str, strOrNull } from "./util";
import type { AdvanceHandoverInput, CreateHandoverInput, HandoverDto, HandoverStepKey, HandoverStepView } from "./deploy-types";
import {
  ACTIVE_JOB_MESSAGE, DRIFT_MESSAGE, PASSWORD_MANUAL_MESSAGE, PLUGIN_MANUAL_MESSAGE, REVOKED_CONNECTION_MESSAGE,
  VERIFY_STILL_WORKS_MESSAGE, applyStepResult, checkDeploymentForHandover, deriveStatus, initialChecklist, isUuidLike,
  leaseActive, nextStepIndex, parseChecklist, parseReport, toHandoverDto, confirmWordFor,
  type HandoverReport, type StepState,
} from "./handover-logic";

/** Everything that touches WordPress, replaceable in tests. */
export interface HandoverDeps {
  withClient?: <T>(orgId: string, connectionId: string, fn: (client: BridgeClient) => Promise<T>) => Promise<T>;
  coreFetch?: (orgId: string, connectionId: string, path: string, init?: CoreFetchInit) => Promise<{ status: number; body: unknown }>;
  deletePlugin?: (orgId: string, connectionId: string) => Promise<{ status: number }>;
  revoke?: (orgId: string, connectionId: string) => Promise<unknown>;
  now?: () => number;
}

/** A run stops starting new steps after this long (the route allows 60 s). */
const RUN_BUDGET_MS = 40_000;
/** A lease left behind by a dead request expires after this long. */
const LEASE_MS = 90_000;

type HandoverRow = Awaited<ReturnType<typeof prisma.wbHandover.findFirstOrThrow>>;

/* ------------------------------------------------------------------ read */

interface Extras { projectName: string; customerName: string; siteUrl: string | null }

async function extrasFor(orgId: string, rows: HandoverRow[]): Promise<Map<string, Extras>> {
  const projectIds = Array.from(new Set(rows.map((r) => r.projectId)));
  const depIds = Array.from(new Set(rows.map((r) => r.deploymentId).filter((x): x is string => !!x)));
  const projects = projectIds.length
    ? await prisma.wbProject.findMany({ where: { organizationId: orgId, id: { in: projectIds } }, select: { id: true, name: true, customerId: true } })
    : [];
  const deps = depIds.length
    ? await prisma.wbDeployment.findMany({ where: { organizationId: orgId, id: { in: depIds } }, select: { id: true, connectionId: true } })
    : [];
  const connIds = Array.from(new Set(deps.map((d) => d.connectionId)));
  const conns = connIds.length
    ? await prisma.wbWpConnection.findMany({ where: { organizationId: orgId, id: { in: connIds } }, select: { id: true, siteUrl: true } })
    : [];
  const names = await customerNames(orgId, projects.map((p) => p.customerId));
  const out = new Map<string, Extras>();
  for (const r of rows) {
    const p = projects.find((x) => x.id === r.projectId);
    const d = r.deploymentId ? deps.find((x) => x.id === r.deploymentId) : undefined;
    const c = d ? conns.find((x) => x.id === d.connectionId) : undefined;
    out.set(r.id, { projectName: p ? p.name : "", customerName: p ? names.get(p.customerId) ?? "" : "", siteUrl: c ? c.siteUrl : null });
  }
  return out;
}

async function dtosFor(orgId: string, rows: HandoverRow[]): Promise<HandoverDto[]> {
  const extras = await extrasFor(orgId, rows);
  return rows.map((r) => toHandoverDto(r, extras.get(r.id) ?? { projectName: "", customerName: "", siteUrl: null }));
}

async function loadRow(orgId: string, id: string): Promise<HandoverRow> {
  const r = await prisma.wbHandover.findFirst({ where: { id, organizationId: orgId } });
  if (!r) throw new WbError("ไม่พบรายการส่งมอบ", 404);
  return r;
}

export async function getHandover(orgId: string, id: string): Promise<HandoverDto> {
  const r = await loadRow(orgId, id);
  return (await dtosFor(orgId, [r]))[0];
}

/** Newest first, at most 50. */
export async function listHandovers(orgId: string, opts: { projectId?: string } = {}): Promise<HandoverDto[]> {
  const rows = await prisma.wbHandover.findMany({
    where: { organizationId: orgId, ...(opts.projectId ? { projectId: opts.projectId } : {}) },
    orderBy: [{ createdAt: "desc" }],
    take: 50,
  });
  return dtosFor(orgId, rows);
}

/* ------------------------------------------------------------------ create */

export async function createHandover(ctx: WbCtx, projectId: string, input: CreateHandoverInput): Promise<HandoverDto> {
  const project = await prisma.wbProject.findFirst({ where: { id: projectId, organizationId: ctx.orgId }, select: { id: true } });
  if (!project) throw new WbError("ไม่พบโปรเจกต์", 404);
  const deploymentId = str(input?.deploymentId, 100);
  if (!deploymentId) throw new WbError("ต้องระบุการ push จริงที่จะส่งมอบ", 400);
  const dep = await prisma.wbDeployment.findFirst({ where: { id: deploymentId, organizationId: ctx.orgId, projectId } });
  if (!dep) throw new WbError("ไม่พบการ push ของโปรเจกต์นี้", 404);
  if (dep.kind !== "FINAL") throw new WbError("ส่งมอบได้เฉพาะการ push จริง (FINAL) เท่านั้น", 400);
  const open = await prisma.wbHandover.findFirst({
    where: { organizationId: ctx.orgId, projectId, deploymentId, status: { not: "DONE" } },
    select: { id: true },
  });
  if (open) throw new WbError("มีรายการส่งมอบของการ push นี้ที่ยังไม่เสร็จอยู่แล้ว", 409);
  const row = await prisma.wbHandover.create({
    data: {
      organizationId: ctx.orgId, projectId, deploymentId, status: "OPEN",
      checklist: JSON.stringify(initialChecklist()), notes: strOrNull(input?.notes, 1000), report: "{}", createdById: ctx.userId,
    },
  });
  return (await dtosFor(ctx.orgId, [row]))[0];
}

/* ------------------------------------------------------------------ advance */

interface StepOutcome {
  state: StepState;
  message: string | null;
  /** Facts the step learned, applied to the row by the caller. */
  uuid?: string;
  bridgeRemoved?: boolean;
  verified?: boolean;
}

interface RunEnv {
  orgId: string;
  connectionId: string;
  projectId: string;
  deploymentId: string;
  report: HandoverReport;
  deps: Required<Pick<HandoverDeps, "withClient" | "coreFetch" | "deletePlugin" | "revoke">>;
}

const defaultWithClient: NonNullable<HandoverDeps["withClient"]> = (orgId, connectionId, fn) =>
  withBridgeClient(orgId, connectionId, (client) => fn(client));

function failed(e: unknown): StepOutcome {
  return { state: "failed", message: scrubBridgeError(e).message };
}

function bridgeStatusOf(e: unknown): number | null {
  return e instanceof BridgeError && e.status > 0 ? e.status : null;
}

async function stepPrecheck(env: RunEnv): Promise<StepOutcome> {
  const dep = await prisma.wbDeployment.findFirst({ where: { id: env.deploymentId, organizationId: env.orgId, projectId: env.projectId } });
  if (!dep) return { state: "failed", message: "ไม่พบการ push ที่ผูกกับรายการส่งมอบนี้" };
  const newest = await prisma.wbDeployment.findFirst({
    where: { organizationId: env.orgId, projectId: env.projectId, kind: "FINAL", status: "DONE" },
    orderBy: [{ createdAt: "desc" }],
    select: { id: true },
  });
  const rule = checkDeploymentForHandover(dep, env.projectId, newest ? newest.id : null);
  if (rule) return { state: "failed", message: rule };
  const conn = await prisma.wbWpConnection.findFirst({ where: { id: dep.connectionId, organizationId: env.orgId }, select: { status: true, appPasswordEnc: true } });
  if (!conn) return { state: "failed", message: "ไม่พบการเชื่อมต่อของเว็บนี้" };
  if (conn.status === "REVOKED" || !conn.appPasswordEnc) return { state: "failed", message: REVOKED_CONNECTION_MESSAGE };
  try {
    const out = await env.deps.withClient(env.orgId, env.connectionId, async (client) => {
      const status = await client.status();
      const drift = await client.drift();
      return { active: status.activeJob !== null && status.activeJob !== undefined && status.activeJob !== false, drift: drift.anyDrift };
    });
    if (out.active) return { state: "failed", message: ACTIVE_JOB_MESSAGE };
    if (out.drift) return { state: "failed", message: DRIFT_MESSAGE };
  } catch (e) {
    return failed(e);
  }
  return { state: "done", message: null };
}

async function stepPasswordId(env: RunEnv): Promise<StepOutcome> {
  try {
    const r = await env.deps.coreFetch(env.orgId, env.connectionId, "/wp-json/wp/v2/users/me/application-passwords/introspect");
    const uuid = r.status === 200 && r.body && typeof r.body === "object" ? (r.body as { uuid?: unknown }).uuid : undefined;
    if (isUuidLike(uuid)) return { state: "done", message: null, uuid };
  } catch {
    // Falls through to "skipped": the disconnect answer may still carry the id.
  }
  return { state: "skipped", message: "อ่านรหัส Application Password ไม่ได้ในขั้นนี้ ระบบจะลองใช้ค่าที่ Bridge ส่งกลับตอนตัดการเชื่อมต่อ" };
}

async function stepDisconnect(env: RunEnv): Promise<StepOutcome> {
  try {
    const res = await env.deps.withClient(env.orgId, env.connectionId, (client) => client.disconnect());
    return { state: "done", message: null, ...(isUuidLike(res.appPasswordUuid) ? { uuid: res.appPasswordUuid } : {}) };
  } catch (e) {
    // 404: the bridge is already off (the answer of an earlier try was lost).
    if (bridgeStatusOf(e) === 404) return { state: "done", message: "Bridge ปิดตัวเองไปแล้วจากครั้งก่อน" };
    return failed(e);
  }
}

async function stepRemovePlugin(env: RunEnv): Promise<StepOutcome> {
  try {
    const r = await env.deps.deletePlugin(env.orgId, env.connectionId);
    if (r.status === 200) return { state: "done", message: null };
    if (r.status === 404) return { state: "done", message: "ไม่พบไฟล์ปลั๊กอินแล้ว (ถูกลบไปก่อนหน้า)" };
  } catch {
    // Never blocks the sequence.
  }
  return { state: "skipped", message: PLUGIN_MANUAL_MESSAGE };
}

async function stepBridgeGone(env: RunEnv): Promise<StepOutcome> {
  try {
    await env.deps.withClient(env.orgId, env.connectionId, (client) => client.status());
    return { state: "failed", message: "Bridge ยังตอบกลับอยู่ ต้องปิดหรือลบปลั๊กอิน MarsOS Website Bridge ในเว็บก่อน แล้วกดตรวจอีกครั้ง" };
  } catch (e) {
    if (bridgeStatusOf(e) === 404) return { state: "done", message: null, bridgeRemoved: true };
    return failed(e);
  }
}

async function stepRevoke(env: RunEnv): Promise<StepOutcome> {
  const uuid = env.report.appPasswordUuid;
  if (!isUuidLike(uuid)) return { state: "skipped", message: PASSWORD_MANUAL_MESSAGE };
  try {
    const r = await env.deps.coreFetch(env.orgId, env.connectionId, `/wp-json/wp/v2/users/me/application-passwords/${uuid}`, { method: "DELETE" });
    if (r.status === 200) return { state: "done", message: null };
  } catch {
    // Falls through to the manual instruction.
  }
  return { state: "skipped", message: PASSWORD_MANUAL_MESSAGE };
}

async function stepVerify(env: RunEnv): Promise<StepOutcome> {
  let status: number;
  try {
    status = (await env.deps.coreFetch(env.orgId, env.connectionId, "/wp-json/wp/v2/users/me")).status;
  } catch (e) {
    return failed(e);
  }
  if (status === 401 || status === 403) {
    try {
      await env.deps.revoke(env.orgId, env.connectionId);
    } catch (e) {
      return { state: "failed", message: `ลบรหัสออกจาก MarsOS ไม่สำเร็จ: ${e instanceof WbError ? e.message : "เกิดข้อผิดพลาด"} (กดตรวจอีกครั้ง)` };
    }
    return { state: "done", message: null, verified: true };
  }
  if (status === 200) return { state: "failed", message: VERIFY_STILL_WORKS_MESSAGE };
  return { state: "failed", message: `ตรวจรหัสเดิมไม่ได้ (เว็บตอบ HTTP ${status}) ลองอีกครั้ง` };
}

async function runStep(key: HandoverStepKey, env: RunEnv): Promise<StepOutcome> {
  switch (key) {
    case "precheck": return stepPrecheck(env);
    case "password-id": return stepPasswordId(env);
    case "disconnect": return stepDisconnect(env);
    case "remove-plugin": return stepRemovePlugin(env);
    case "bridge-gone": return stepBridgeGone(env);
    case "revoke": return stepRevoke(env);
    default: return stepVerify(env);
  }
}

/**
 * Runs the steps in order from the first one that is not done/skipped, until one needs a typed word, one fails,
 * all are done, or about 40 s have passed. Two parallel calls: the second one is refused (lease in `report`,
 * taken with a compare-and-set on updatedAt).
 */
export async function advanceHandover(ctx: WbCtx, id: string, body: AdvanceHandoverInput | null | undefined, deps: HandoverDeps = {}): Promise<HandoverDto> {
  const orgId = ctx.orgId;
  const now = deps.now ?? Date.now;
  const confirm = body?.confirm;
  if (confirm !== undefined && confirm !== "DISCONNECT" && confirm !== "REVOKE") throw new WbError("คำยืนยันไม่ถูกต้อง", 400);

  const row = await loadRow(orgId, id);
  if (row.status === "DONE") return (await dtosFor(orgId, [row]))[0];
  let report = parseReport(row.report);
  if (leaseActive(report, now())) throw new WbError("รายการส่งมอบนี้กำลังทำงานอยู่ รอสักครู่แล้วลองใหม่", 409);

  const dep = row.deploymentId
    ? await prisma.wbDeployment.findFirst({ where: { id: row.deploymentId, organizationId: orgId, projectId: row.projectId }, select: { connectionId: true } })
    : null;

  // Take the lease: only one caller can change the row from the updatedAt it read.
  report = { ...report, leaseUntil: new Date(now() + LEASE_MS).toISOString() };
  const claimed = await prisma.wbHandover.updateMany({
    where: { id, organizationId: orgId, updatedAt: row.updatedAt, status: { not: "DONE" } },
    data: { status: "RUNNING", report: JSON.stringify(report) },
  });
  if (claimed.count === 0) throw new WbError("รายการส่งมอบนี้กำลังทำงานอยู่ รอสักครู่แล้วลองใหม่", 409);

  const env: RunEnv = {
    orgId, connectionId: dep ? dep.connectionId : "", projectId: row.projectId, deploymentId: row.deploymentId ?? "",
    report,
    deps: {
      withClient: deps.withClient ?? defaultWithClient,
      coreFetch: deps.coreFetch ?? wpCoreFetch,
      deletePlugin: deps.deletePlugin ?? wpDeleteBridgePlugin,
      revoke: deps.revoke ?? ((o, c) => revokeConnection(o, c)),
    },
  };

  let steps: HandoverStepView[] = parseChecklist(row.checklist);
  const dates: { bridgeRemovedAt?: Date; credentialsRevokedAt?: Date; verifiedAt?: Date } = {};
  let waiting = false;
  const started = now();
  let ran = 0;

  const save = async (final: boolean) => {
    const rep: HandoverReport = { ...(env.report.appPasswordUuid ? { appPasswordUuid: env.report.appPasswordUuid } : {}) };
    if (!final) rep.leaseUntil = new Date(now() + LEASE_MS).toISOString();
    env.report = rep;
    await prisma.wbHandover.update({
      where: { id },
      data: {
        checklist: JSON.stringify(steps),
        report: JSON.stringify(rep),
        status: final ? deriveStatus(steps, waiting) : "RUNNING",
        ...dates,
      },
    });
  };

  try {
    for (;;) {
      const idx = nextStepIndex(steps);
      if (idx < 0) break;
      const key = steps[idx].key;
      const word = confirmWordFor(key);
      if (word && confirm !== word) { waiting = true; break; }
      if (ran > 0 && now() - started > RUN_BUDGET_MS) break;
      if (!env.connectionId) {
        steps = applyStepResult(steps, key, "failed", "ไม่พบการ push ที่ผูกกับรายการส่งมอบนี้", new Date(now()).toISOString());
        break;
      }
      const out = await runStep(key, env);
      ran++;
      const at = new Date(now());
      steps = applyStepResult(steps, key, out.state, out.message, at.toISOString());
      if (out.uuid && !env.report.appPasswordUuid) env.report = { ...env.report, appPasswordUuid: out.uuid };
      if (out.bridgeRemoved) dates.bridgeRemovedAt = at;
      if (out.verified) { dates.credentialsRevokedAt = at; dates.verifiedAt = at; }
      if (out.state === "failed") break;
      await save(false);
    }
    await save(true);
    // A finished handover moves the project to HANDED_OVER. Never throws.
    if (nextStepIndex(steps) < 0) await syncProjectStage(orgId, row.projectId);
  } catch (e) {
    // Release the lease so the next call can resume; the checklist already holds every finished step.
    try {
      await prisma.wbHandover.update({
        where: { id },
        data: { checklist: JSON.stringify(steps), report: JSON.stringify(env.report.appPasswordUuid ? { appPasswordUuid: env.report.appPasswordUuid } : {}), status: "INCOMPLETE", ...dates },
      });
    } catch {
      // The lease expires on its own.
    }
    throw e;
  }
  return getHandover(orgId, id);
}
