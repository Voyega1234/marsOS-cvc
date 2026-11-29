/**
 * Push of a project to WordPress through the MarsOS Website Bridge: the resumable state machine over WbDeployment.
 *
 * One `advance` call claims a lease on the row, does a bounded amount of work (45 s budget, a new unit of work
 * only while 32 s are left), saves after every unit with a compare-and-set on `updatedAt` and returns. All
 * bridge calls that change something carry an idempotency key that is stored BEFORE the call and reused until
 * the call succeeded. Nothing here puts a password, user name, Authorization value, idempotency key or bridge
 * job id into a DTO, a log line or an error message.
 */
import { randomUUID } from "crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { BridgeError, packageParts, type BridgeClient } from "./bridge/client";
import type { PackageForPush, ImportStepResult } from "./bridge/client-types";
import { scrubBridgeError, withBridgeClient, type BridgeConnInfo } from "./bridge-server";
import * as realBuild from "./deploy-build";
import type { PushAsset } from "./deploy-build";
import {
  appendLog, canOf, checkCaps, classifyError, commitSucceeded, confirmNeeded, emptyConfirm, gotoPhase, lastLogLines, mapConfirm, mapReport,
  nextOf, parseQa, readState, rollbackRefusalMessage, rolledBackReason, writeState, GENERIC_FAIL_MESSAGE,
  type DeployState, type PageIndex,
} from "./deploy-logic";
import {
  isDeployFinal,
  type AdvanceOutput, type CreateDeploymentInput, type DeployKind, type DeploymentDto, type DeploymentListResponse,
  type DeployPhase, type DeployStatus, type DeployTarget, type DeployTargetOption, type DeployTargets, type SetDeployTargetInput,
} from "./deploy-types";
import { isLocalDevWpAllowed } from "./net";
import { syncProjectStage } from "./project-stage";
import type { WbCtx } from "./server";
import { WbError } from "./util";

/* ------------------------------------------------------------------ public errors */

/** Thrown with status 409 and `code`, e.g. E_PUSH_ACTIVE (with `activeDeploymentId`), E_NOT_APPROVED, E_STATE. */
export class DeployError extends WbError {
  code: string;
  extra: Record<string, unknown>;
  constructor(message: string, status: number, code: string, extra: Record<string, unknown> = {}) {
    super(message, status);
    this.code = code;
    this.extra = extra;
  }
}

/** `{ status, body }` for a DeployError, else null (the route then falls back to serverError). */
export function deployErrorBody(e: unknown): { status: number; body: Record<string, unknown> } | null {
  if (!(e instanceof DeployError)) return null;
  return { status: e.status, body: { error: e.message, code: e.code, ...e.extra } };
}

/* ------------------------------------------------------------------ deps (tests inject fakes) */

export type DeployBuildApi = typeof realBuild;

export interface DeployDeps {
  /** Default: the real deploy-build module. */
  build?: DeployBuildApi;
  /** Default: withBridgeClient. */
  withClient?: <T>(
    orgId: string,
    connectionId: string,
    fn: (client: BridgeClient, conn: BridgeConnInfo) => Promise<T>,
    opts?: { maxRateLimitRetries?: number; maxRetries?: number; timeoutMs?: number },
  ) => Promise<T>;
  /** Default: Date.now. */
  now?: () => number;
  /** Idempotency key factory. Default: crypto.randomUUID. */
  newKey?: () => string;
  /** Default: https is required unless local development is allowed (net.ts). */
  requireHttps?: boolean;
}

interface ResolvedDeps {
  build: DeployBuildApi;
  withClient: NonNullable<DeployDeps["withClient"]>;
  now: () => number;
  newKey: () => string;
  requireHttps: boolean;
}

function resolveDeps(d?: DeployDeps): ResolvedDeps {
  return {
    build: d?.build ?? realBuild,
    withClient: d?.withClient ?? withBridgeClient,
    now: d?.now ?? Date.now,
    newKey: d?.newKey ?? randomUUID,
    requireHttps: d?.requireHttps ?? !isLocalDevWpAllowed(),
  };
}

/* ------------------------------------------------------------------ constants */

const LEASE_STALE_MS = 90_000;
const BUDGET_MS = 45_000;
const NEED_LEFT_MS = 32_000;
const MAX_UPLOADS_PER_CALL = 4;
const BUSY_RETRY_MS = 2_000;
const BRIDGE_OPTS = { maxRateLimitRetries: 0, maxRetries: 1 };
const FINALS = ["DONE", "FAILED", "ROLLED_BACK", "CANCELLED"];
const IMPORT_KINDS = ["PREVIEW", "FINAL"];

type Row = NonNullable<Awaited<ReturnType<typeof prisma.wbDeployment.findFirst>>>;
type Tx = Prisma.TransactionClient;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/* ------------------------------------------------------------------ internal control flow */

/** A compare-and-set lost: someone else changed the row (cancel, abandon, a newer lease). The call stops quietly. */
class LeaseLost extends Error {}

/** A failure that already has its final code and Thai message (also: errors of the build side). */
class PhaseFailure extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

/** Calls the build side; a WbError there becomes a PhaseFailure (its message is already safe and Thai). */
async function B<T>(p: Promise<T>): Promise<T> {
  try {
    return await p;
  } catch (e) {
    if (e instanceof WbError) throw new PhaseFailure("E_BUILD", e.message);
    throw e;
  }
}

interface Work {
  row: Row;
  s: DeployState;
  status: string;
  remoteJobId: string | null;
  packageAssetId: string | null;
  packageHash: string | null;
  manifest: string;
  log: string;
  startedAt: Date | null;
  finishedAt: Date | null;
  stamp: Date;
  /** Extra writes that must be in the same transaction as the next save (rollback marks the reverted row). */
  also: ((tx: Tx) => Promise<void>) | null;
}

interface Cache {
  pkg: PackageForPush | null;
  assets: PushAsset[] | null;
  index: PageIndex | null;
  uploads: number;
}

interface Run {
  d: ResolvedDeps;
  ctx: WbCtx;
  w: Work;
  client: BridgeClient | null;
  conn: BridgeConnInfo | null;
  cache: Cache;
}

const mkLog = (r: Run, msg: string) => {
  r.w.log = appendLog(r.w.log, msg, new Date(r.d.now()));
};

/** Compare-and-set save of the working copy. */
async function save(r: Run, status: string): Promise<void> {
  const w = r.w;
  const next = new Date(Math.max(r.d.now(), w.stamp.getTime() + 1));
  const data = {
    status,
    result: writeState(w.s),
    log: w.log,
    remoteJobId: w.remoteJobId,
    packageAssetId: w.packageAssetId,
    packageHash: w.packageHash,
    manifest: w.manifest,
    startedAt: w.startedAt,
    finishedAt: w.finishedAt,
    updatedAt: next,
  };
  const where = { id: w.row.id, organizationId: w.row.organizationId, updatedAt: w.stamp };
  let count: number;
  if (w.also) {
    const also = w.also;
    count = await prisma.$transaction(async (tx) => {
      const res = await tx.wbDeployment.updateMany({ where, data });
      if (res.count === 1) await also(tx);
      return res.count;
    });
  } else {
    count = (await prisma.wbDeployment.updateMany({ where, data })).count;
  }
  if (count !== 1) throw new LeaseLost();
  w.stamp = next;
  w.status = status;
  w.also = null;
}

/** Stores the pending idempotency key before the call (same key again while it is still pending). */
async function ensureKey(r: Run, op: string): Promise<string> {
  const pk = r.w.s.pendingKey;
  if (pk && pk.op === op) return pk.key;
  const key = r.d.newKey();
  r.w.s.pendingKey = { op, key };
  await save(r, "RUNNING");
  return key;
}

function failRun(r: Run, code: string, message: string, status: "FAILED" | "ROLLED_BACK" = "FAILED"): "stop" {
  const w = r.w;
  w.s.error = { code, message };
  w.s.confirm = null;
  w.status = status;
  w.finishedAt = new Date(r.d.now());
  mkLog(r, `${status === "FAILED" ? "ไม่สำเร็จ" : "ย้อนกลับแล้ว"} [${code}] ${message}`);
  return "stop";
}

const detailsJobId = (e: BridgeError): string | null => (isObj(e.details) && typeof e.details.jobId === "string" ? e.details.jobId : null);

/* ------------------------------------------------------------------ phases */

type UnitResult = "continue" | "yield" | "stop";

function goto(r: Run, phase: DeployPhase): UnitResult {
  gotoPhase(r.w.s, phase);
  mkLog(r, `ขั้นต่อไป: ${phase}`);
  return "continue";
}

async function getPkg(r: Run): Promise<PackageForPush> {
  if (r.cache.pkg) return r.cache.pkg;
  const pkg = await B(r.d.build.loadPackage(r.w.row.organizationId, r.w.row.id));
  if (!pkg) throw new PhaseFailure("E_PACKAGE_MISSING", "ไม่พบแพ็กเกจที่สร้างไว้ กรุณาเริ่ม push ใหม่");
  r.cache.pkg = pkg;
  return pkg;
}

async function getIndex(r: Run): Promise<PageIndex> {
  if (r.cache.index) return r.cache.index;
  if (!r.w.s.pinned) return {};
  const idx = await B(r.d.build.pinnedPageIndex(r.w.row.organizationId, r.w.s.pinned));
  r.cache.index = idx;
  return idx;
}

const needClient = (r: Run): BridgeClient => {
  if (!r.client) throw new PhaseFailure("E_STATE", "ไม่มีการเชื่อมต่อกับเว็บ");
  return r.client;
};

async function unitFreeze(r: Run): Promise<UnitResult> {
  const w = r.w;
  if (!w.s.pinned) {
    w.s.pinned = await B(r.d.build.freezeForPush(r.ctx, w.row.projectId, w.row.kind === "FINAL" ? "FINAL" : "PREVIEW"));
    mkLog(r, `ล็อกเวอร์ชัน ${w.s.pinned.pages.length} หน้า`);
  }
  return goto(r, "caps");
}

async function unitCaps(r: Run): Promise<UnitResult> {
  const caps = await needClient(r).capabilities();
  r.w.s.caps = caps;
  const check = checkCaps(caps, r.w.row.kind, r.d.requireHttps);
  if (!check.ok) return failRun(r, check.code, check.message);
  return goto(r, "status");
}

async function unitStatus(r: Run): Promise<UnitResult> {
  const st = await needClient(r).status();
  const active = st.activeJob;
  if (active) {
    const jobId = isObj(active) && typeof active.jobId === "string" ? active.jobId : null;
    if (!jobId || jobId !== r.w.remoteJobId) return failRun(r, "E_JOB_ACTIVE", "มีงาน import หรือ rollback อื่นกำลังทำงานอยู่ในเว็บนี้ รอให้เสร็จแล้วลองใหม่");
  }
  return goto(r, "assets");
}

async function unitAssets(r: Run): Promise<UnitResult> {
  const w = r.w;
  if (!w.s.pinned) return failRun(r, "E_STATE", GENERIC_FAIL_MESSAGE);
  if (!r.cache.assets) r.cache.assets = await B(r.d.build.listPushAssets(w.row.organizationId, w.row.projectId, w.s.pinned, w.row.connectionId));
  const list = r.cache.assets;
  const todo = list.filter((a) => !a.remote);
  w.s.progress = { done: list.length - todo.length, total: list.length, unit: "asset" };
  w.s.assetCursor = list.length - todo.length;
  if (todo.length === 0) return goto(r, "compile");
  if (r.cache.uploads >= MAX_UPLOADS_PER_CALL) return "yield";
  const a = todo[0];
  const file = await B(r.d.build.readPushAssetBytes(w.row.organizationId, a.assetId));
  if (!file) return failRun(r, "E_ASSET_UNREADABLE", "อ่านไฟล์รูปภาพที่ต้องอัปโหลดไม่ได้ (ไฟล์หายหรือไม่ตรงกับที่บันทึกไว้)");
  const up = await needClient(r).uploadAsset({ bytes: file.bytes, filename: file.name || a.name, mime: file.mimeType || a.mimeType, alt: file.alt });
  await B(r.d.build.saveRemoteAsset(w.row.organizationId, a.assetId, w.row.connectionId, { attachmentId: up.attachmentId, url: up.url, sha256: up.sha256 }));
  a.remote = { attachmentId: up.attachmentId, url: up.url };
  r.cache.uploads += 1;
  w.s.progress = { done: list.length - todo.length + 1, total: list.length, unit: "asset" };
  return "continue";
}

async function unitCompile(r: Run): Promise<UnitResult> {
  const w = r.w;
  // Never compile twice for the same deployment, except after the bridge reported missing media (validate clears this).
  if (w.packageAssetId) return goto(r, "validate");
  if (!w.s.pinned || !w.s.caps || !r.conn) return failRun(r, "E_STATE", GENERIC_FAIL_MESSAGE);
  const built = await B(
    r.d.build.buildPushPackage(w.row.organizationId, {
      projectId: w.row.projectId,
      deploymentId: w.row.id,
      connectionId: w.row.connectionId,
      siteUrl: r.conn.siteUrl,
      mode: w.row.kind === "FINAL" ? "final" : "preview",
      pinned: w.s.pinned,
      caps: w.s.caps,
    }),
  );
  if (!built.ok) {
    const first = built.issues[0];
    return failRun(r, first && /^[A-Za-z0-9_]{1,64}$/.test(first.code) ? first.code : "E_COMPILE", first ? first.message.slice(0, 300) : "สร้างแพ็กเกจไม่สำเร็จ");
  }
  const id = await B(r.d.build.storePackage(w.row.organizationId, w.row.id, built.pkg));
  w.packageAssetId = id;
  w.packageHash = built.packageHash;
  w.manifest = JSON.stringify(built.pkg.manifest);
  r.cache.pkg = built.pkg;
  mkLog(r, `สร้างแพ็กเกจแล้ว (คำเตือน ${built.warnings.length})`);
  return goto(r, "validate");
}

async function unitValidate(r: Run): Promise<UnitResult> {
  const w = r.w;
  const client = needClient(r);
  const pkg = await getPkg(r);
  const v = await client.validatePackage(pkg);
  if (!v.ok || (Array.isArray(v.errors) && v.errors.length > 0)) {
    const first = Array.isArray(v.errors) && v.errors[0] ? v.errors[0] : null;
    const code = first && /^[A-Za-z0-9_]{1,64}$/.test(first.code) ? first.code : "E_VALIDATE";
    return failRun(r, code, `Bridge ตรวจแพ็กเกจแล้วไม่ผ่าน (${code})`);
  }
  const missing = v.assets && Array.isArray(v.assets.missing) ? v.assets.missing : [];
  if (missing.length > 0) {
    if (w.s.recompiled) return failRun(r, "E_ASSET_MISSING", "รูปภาพบางไฟล์ยังไม่อยู่ในเว็บหลังอัปโหลดซ้ำ กรุณาตรวจสิทธิ์อัปโหลดของบัญชี WordPress");
    if (!w.s.pinned) return failRun(r, "E_STATE", GENERIC_FAIL_MESSAGE);
    const list = r.cache.assets ?? (await B(r.d.build.listPushAssets(w.row.organizationId, w.row.projectId, w.s.pinned, w.row.connectionId)));
    const norm = (x: string) => x.replace(/^sha256:/, "");
    const wanted = missing.map((m) => norm(String(m)));
    let ids = list.filter((a) => a.remote && wanted.indexOf(norm(a.sha256)) !== -1).map((a) => a.assetId);
    if (ids.length === 0) ids = list.filter((a) => a.remote).map((a) => a.assetId);
    await B(r.d.build.dropRemoteAssets(w.row.organizationId, ids, w.row.connectionId));
    r.cache.assets = null;
    r.cache.pkg = null;
    w.s.recompiled = true;
    w.packageAssetId = null;
    w.packageHash = null;
    w.s.assetCursor = 0;
    mkLog(r, `Bridge ไม่พบรูป ${missing.length} ไฟล์ จะอัปโหลดซ้ำและสร้างแพ็กเกจใหม่ (ครั้งเดียว)`);
    return goto(r, "assets");
  }
  if (!w.s.force) {
    const drift = Array.isArray(v.drift) ? v.drift : [];
    const report = drift.length > 0 ? null : await client.drift();
    if (drift.length > 0 || (report && report.anyDrift)) {
      const full = report ?? (await client.drift().catch(() => null));
      // Narrowed to this push: a page of another project that was deleted on the site does not hold this push.
      const confirm = mapConfirm(drift, full, await getIndex(r));
      if (confirmNeeded(confirm)) {
        w.s.confirm = confirm;
        w.status = "NEEDS_CONFIRMATION";
        mkLog(r, "พบหน้าที่ถูกแก้ในเว็บหลัง push ครั้งก่อน รอการยืนยัน");
        return "stop";
      }
    }
  }
  return goto(r, "begin");
}

async function unitBegin(r: Run): Promise<UnitResult> {
  const w = r.w;
  const client = needClient(r);
  const pkg = await getPkg(r);
  const key = await ensureKey(r, "begin");
  try {
    const res = await client.importBegin({ manifest: pkg.manifest, mode: w.row.kind === "FINAL" ? "final" : "preview", force: w.s.force }, key);
    w.remoteJobId = res.jobId;
  } catch (e) {
    const same = e instanceof BridgeError && e.code === "E_JOB_ACTIVE" && w.remoteJobId !== null && detailsJobId(e) === w.remoteJobId;
    if (!same) throw e;
  }
  w.s.pendingKey = null;
  w.s.partCursor = 0;
  mkLog(r, "เริ่มงาน import ในเว็บแล้ว");
  return goto(r, "parts");
}

async function unitParts(r: Run): Promise<UnitResult> {
  const w = r.w;
  const client = needClient(r);
  if (!w.remoteJobId || !w.s.caps) return failRun(r, "E_STATE", GENERIC_FAIL_MESSAGE);
  const pkg = await getPkg(r);
  const all = packageParts(pkg, w.s.caps.limits.maxPartBytes);
  const resend = w.s.resend;
  const toSend = resend ? all.filter((p) => resend.indexOf(p.path) !== -1) : all;
  if (w.s.partCursor >= toSend.length) {
    w.s.resend = null;
    return goto(r, "commit");
  }
  const idx = w.s.partCursor;
  const key = await ensureKey(r, `part:${resend ? "r" : ""}${idx}`);
  await client.importPart(w.remoteJobId, toSend[idx], key);
  w.s.pendingKey = null;
  w.s.partCursor = idx + 1;
  w.s.progress = { done: idx + 1, total: toSend.length, unit: "part" };
  return "continue";
}

async function unitCommit(r: Run): Promise<UnitResult> {
  const w = r.w;
  const client = needClient(r);
  if (!w.remoteJobId) return failRun(r, "E_STATE", GENERIC_FAIL_MESSAGE);
  const key = await ensureKey(r, "commit");
  try {
    await client.importCommit(w.remoteJobId, key);
  } catch (e) {
    if (e instanceof BridgeError && e.code === "E_PACKAGE_INCOMPLETE" && !w.s.resentOnce) {
      const missing = isObj(e.details) && Array.isArray(e.details.missing) ? e.details.missing.filter((x): x is string => typeof x === "string") : null;
      w.s.resentOnce = true;
      w.s.resend = missing && missing.length > 0 ? missing : null;
      w.s.partCursor = 0;
      w.s.pendingKey = null;
      mkLog(r, "แพ็กเกจในเว็บยังไม่ครบ จะส่งไฟล์ที่ขาดซ้ำ (ครั้งเดียว)");
      return goto(r, "parts");
    }
    throw e;
  }
  w.s.pendingKey = null;
  w.s.step = 0;
  mkLog(r, "ยืนยันแพ็กเกจแล้ว");
  return goto(r, "stepping");
}

async function stepOutcome(r: Run, res: ImportStepResult): Promise<UnitResult> {
  const raw = res.error && /^[A-Za-z0-9_]{1,64}$/.test(res.error.code) ? res.error.code : "";
  if (res.state === "done") return goto(r, "finalize");
  if (res.state === "rolled_back") {
    // The page index is only read for the one cause that names a page; a failure to read it keeps the general text.
    const reason = res.error && res.error.code === "E_VERIFY_FAILED" ? rolledBackReason(res.error, await getIndex(r).catch((): PageIndex => ({}))) : null;
    return failRun(r, raw || "E_ROLLED_BACK", reason || "WordPress เขียนหน้าเว็บไม่สำเร็จและย้อนกลับให้อัตโนมัติแล้ว หน้าเว็บกลับเป็นเหมือนก่อน push", "ROLLED_BACK");
  }
  if (res.state === "cancelled") return failRun(r, raw || "E_JOB_CANCELLED", "งาน import ถูกยกเลิกในเว็บ");
  const sc = scrubBridgeError(new BridgeError(raw || "E_JOB_FAILED", "", 0));
  return failRun(r, sc.code, "WordPress เขียนหน้าเว็บไม่สำเร็จ");
}

async function unitStepping(r: Run): Promise<UnitResult> {
  const w = r.w;
  const client = needClient(r);
  if (!w.remoteJobId) return failRun(r, "E_STATE", GENERIC_FAIL_MESSAGE);
  const key = await ensureKey(r, `step:${w.s.step}`);
  const res = await client.importStep(w.remoteJobId, key);
  w.s.pendingKey = null;
  w.s.step += 1;
  const progress = { done: res.progress.done, total: res.progress.total, unit: res.unit || "step" };
  w.s.remote = { state: res.state, progress };
  w.s.progress = progress;
  if (res.terminal || ["done", "failed", "rolled_back", "cancelled"].indexOf(res.state) !== -1) return stepOutcome(r, res);
  return "continue";
}

async function unitFinalize(r: Run): Promise<UnitResult> {
  const w = r.w;
  const client = needClient(r);
  if (!w.remoteJobId) return failRun(r, "E_STATE", GENERIC_FAIL_MESSAGE);
  const job = await client.getJob(w.remoteJobId);
  w.s.report = mapReport(job.report, await getIndex(r));
  w.s.error = null;
  w.s.confirm = null;
  w.status = "DONE";
  w.finishedAt = new Date(r.d.now());
  mkLog(r, `สำเร็จ: เขียน ${w.s.report.pages.length} หน้า`);
  return "stop";
}

async function unitRollback(r: Run): Promise<UnitResult> {
  const w = r.w;
  const client = needClient(r);
  const target = w.row.rollbackOfId
    ? await prisma.wbDeployment.findFirst({ where: { id: w.row.rollbackOfId, organizationId: w.row.organizationId } })
    : null;
  if (!target || !target.remoteJobId) return failRun(r, "E_STATE", "ไม่พบงาน push ที่ต้องการย้อนกลับ");
  await ensureKey(r, "rollback");
  // The client's rollback takes no key (the bridge call is idempotent by itself); the stored key marks "a call may be in flight".
  await client.rollback({ importJobId: target.remoteJobId, force: w.s.force });
  w.s.pendingKey = null;
  w.s.error = null;
  w.s.confirm = null;
  w.status = "DONE";
  w.finishedAt = new Date(r.d.now());
  const thisId = w.row.id;
  const orgId = w.row.organizationId;
  w.also = async (tx: Tx) => {
    const t = await tx.wbDeployment.findFirst({ where: { id: target.id, organizationId: orgId }, select: { result: true, kind: true } });
    if (!t) return;
    const ts = readState(t.result, t.kind);
    ts.revertedById = thisId;
    await tx.wbDeployment.updateMany({ where: { id: target.id, organizationId: orgId }, data: { status: "ROLLED_BACK", result: writeState(ts) } });
  };
  mkLog(r, "ย้อนกลับสำเร็จ");
  return "stop";
}

async function runUnit(r: Run): Promise<UnitResult> {
  switch (r.w.s.phase) {
    case "freeze": return unitFreeze(r);
    case "caps": return unitCaps(r);
    case "status": return unitStatus(r);
    case "assets": return unitAssets(r);
    case "compile": return unitCompile(r);
    case "validate": return unitValidate(r);
    case "begin": return unitBegin(r);
    case "parts": return unitParts(r);
    case "commit": return unitCommit(r);
    case "stepping": return unitStepping(r);
    case "finalize": return unitFinalize(r);
    case "rollback": return unitRollback(r);
    default: return failRun(r, "E_STATE", GENERIC_FAIL_MESSAGE);
  }
}

/* ------------------------------------------------------------------ error handling */

const ROLLBACK_REFUSALS = ["E_ROLLBACK_SUPERSEDED", "E_SNAPSHOT_EXPIRED", "E_SNAPSHOT_MISSING", "E_JOB_STATE", "E_JOB_NOT_FOUND"];

/** Turns a thrown error into the next status of the working copy. Never throws except LeaseLost. */
async function handleError(r: Run, e: unknown): Promise<void> {
  const w = r.w;
  if (e instanceof LeaseLost) throw e;
  if (e instanceof PhaseFailure) {
    failRun(r, e.code, e.message);
    return;
  }
  if (e instanceof BridgeError || e instanceof WbError) {
    const sc = scrubBridgeError(e);
    const dec = classifyError({ code: sc.code, status: sc.status ?? 0, retryAfterMs: sc.retryAfterMs ?? undefined, network: sc.network }, w.s.attempts);
    if (dec.kind === "rate_limit") {
      w.s.retryAt = r.d.now() + dec.retryAfterMs;
      w.status = "WAITING";
      mkLog(r, `เว็บจำกัดจำนวนคำขอ รอ ${Math.ceil(dec.retryAfterMs / 1000)} วินาที`);
      return;
    }
    if (dec.kind === "retry") {
      w.s.attempts = dec.attempts;
      w.s.retryAt = r.d.now() + dec.retryAfterMs;
      w.status = "WAITING";
      mkLog(r, `เชื่อมต่อเว็บไม่สำเร็จ (ครั้งที่ ${dec.attempts}) จะลองใหม่`);
      return;
    }
    if (dec.kind === "drift") {
      w.s.pendingKey = null;
      w.status = "NEEDS_CONFIRMATION";
      if (w.row.kind === "ROLLBACK") w.s.confirm = emptyConfirm();
      else {
        const report = r.client ? await r.client.drift().catch(() => null) : null;
        w.s.confirm = mapConfirm([], report, await getIndex(r).catch(() => ({})));
      }
      mkLog(r, "มีการแก้ไขในเว็บหลัง push ครั้งก่อน รอการยืนยัน");
      return;
    }
    if (w.row.kind === "ROLLBACK" && ROLLBACK_REFUSALS.indexOf(dec.code) !== -1) {
      failRun(r, dec.code, rollbackRefusalMessage(dec.code));
      return;
    }
    failRun(r, dec.code, sc.message);
    return;
  }
  console.error("[website-builder] deploy", e instanceof Error ? e.message : "unknown error");
  failRun(r, "E_INTERNAL", "เกิดข้อผิดพลาดภายในระบบ");
}

/* ------------------------------------------------------------------ advance */

async function bestEffortCancel(d: ResolvedDeps, orgId: string, connectionId: string, jobId: string, client: BridgeClient | null): Promise<void> {
  try {
    if (client) await client.cancel(jobId);
    else await d.withClient(orgId, connectionId, (c) => c.cancel(jobId), BRIDGE_OPTS);
  } catch {
    /* best effort */
  }
}

async function deletePackageQuiet(d: ResolvedDeps, orgId: string, deploymentId: string): Promise<void> {
  try {
    await d.build.deletePackage(orgId, deploymentId);
  } catch {
    /* never blocks */
  }
}

/** Saves the status the working copy ended in, then cleans up after a final status. */
async function finish(r: Run): Promise<void> {
  const w = r.w;
  const status = w.status;
  await save(r, status);
  if (status === "FAILED" && w.remoteJobId && w.row.kind !== "ROLLBACK" && !commitSucceeded(w.row.kind, w.s.phase)) {
    await bestEffortCancel(r.d, w.row.organizationId, w.row.connectionId, w.remoteJobId, r.client);
  }
  if (status === "DONE" || status === "FAILED" || status === "ROLLED_BACK") await deletePackageQuiet(r.d, w.row.organizationId, w.row.id);
  // A live FINAL push moves the project to DEPLOYED; rolling it back moves it to APPROVED again. Never throws.
  if (status === "DONE" && (w.row.kind === "FINAL" || w.row.kind === "ROLLBACK")) await syncProjectStage(w.row.organizationId, w.row.projectId);
}

async function loop(r: Run): Promise<void> {
  const start = r.d.now();
  for (;;) {
    let res: UnitResult;
    try {
      res = await runUnit(r);
      if (res !== "stop") {
        r.w.s.attempts = 0;
        r.w.s.retryAt = null;
      }
    } catch (e) {
      await handleError(r, e);
      res = "stop";
    }
    if (res === "stop") {
      await finish(r);
      return;
    }
    if (res === "yield" || r.d.now() - start > BUDGET_MS - NEED_LEFT_MS) {
      await save(r, "WAITING");
      return;
    }
    await save(r, "RUNNING");
  }
}

export async function advanceDeployment(ctx: WbCtx, deploymentId: string, deps?: DeployDeps): Promise<AdvanceOutput> {
  const d = resolveDeps(deps);
  const pre = await prisma.wbDeployment.findFirst({ where: { id: deploymentId, organizationId: ctx.orgId } });
  if (!pre) throw new WbError("ไม่พบงาน push", 404);
  const out = async (busy: boolean, retryAfterMs = 0): Promise<AdvanceOutput> => {
    const row = await prisma.wbDeployment.findFirst({ where: { id: deploymentId, organizationId: ctx.orgId } });
    if (!row) throw new WbError("ไม่พบงาน push", 404);
    const dto = (await buildDtos(ctx.orgId, [row], ctx.isAdmin))[0];
    return { deployment: dto, next: nextOf(row.status), retryAfterMs: busy ? BUSY_RETRY_MS : retryAfterMs, busy };
  };
  if (isDeployFinal(pre.status) || pre.status === "NEEDS_CONFIRMATION") return out(false);
  if (pre.status === "WAITING") {
    const st = readState(pre.result, pre.kind);
    if (st.retryAt !== null && st.retryAt > d.now()) return out(false, st.retryAt - d.now());
  }

  const stamp = new Date(d.now());
  const claim = await prisma.wbDeployment.updateMany({
    where: {
      id: deploymentId,
      organizationId: ctx.orgId,
      OR: [{ status: { in: ["QUEUED", "WAITING"] } }, { status: "RUNNING", updatedAt: { lt: new Date(d.now() - LEASE_STALE_MS) } }],
    },
    data: { status: "RUNNING", updatedAt: stamp },
  });
  if (claim.count === 0) {
    const cur = await prisma.wbDeployment.findFirst({ where: { id: deploymentId, organizationId: ctx.orgId }, select: { status: true } });
    return out(!!cur && !isDeployFinal(cur.status) && cur.status !== "NEEDS_CONFIRMATION");
  }
  const row = await prisma.wbDeployment.findFirst({ where: { id: deploymentId, organizationId: ctx.orgId } });
  if (!row || row.updatedAt.getTime() !== stamp.getTime()) return out(true);

  const w: Work = {
    row,
    s: readState(row.result, row.kind),
    status: "RUNNING",
    remoteJobId: row.remoteJobId,
    packageAssetId: row.packageAssetId,
    packageHash: row.packageHash,
    manifest: row.manifest,
    log: row.log,
    startedAt: row.startedAt ?? new Date(d.now()),
    finishedAt: row.finishedAt,
    stamp,
    also: null,
  };
  const run: Run = { d, ctx, w, client: null, conn: null, cache: { pkg: null, assets: null, index: null, uploads: 0 } };
  try {
    await d.withClient(
      ctx.orgId,
      row.connectionId,
      async (client, conn) => {
        run.client = client;
        run.conn = conn;
        await loop(run);
      },
      BRIDGE_OPTS,
    );
  } catch (e) {
    if (e instanceof LeaseLost) return out(false);
    // The connection itself could not be used (before the loop ran, or the loop's own save failed).
    try {
      await handleError(run, e);
      await finish(run);
    } catch (e2) {
      if (!(e2 instanceof LeaseLost)) throw e2;
    }
  }
  const after = await prisma.wbDeployment.findFirst({ where: { id: deploymentId, organizationId: ctx.orgId } });
  const st = after ? readState(after.result, after.kind) : null;
  const wait = after && after.status === "WAITING" && st && st.retryAt !== null ? Math.max(0, st.retryAt - d.now()) : 0;
  return out(false, wait);
}

/* ------------------------------------------------------------------ DTOs */

async function buildDtos(orgId: string, rows: Row[], isAdmin: boolean): Promise<DeploymentDto[]> {
  const connIds = Array.from(new Set(rows.map((r) => r.connectionId)));
  const conns = connIds.length > 0 ? await prisma.wbWpConnection.findMany({ where: { organizationId: orgId, id: { in: connIds } }, select: { id: true, siteUrl: true } }) : [];
  const siteOf: Record<string, string> = {};
  for (const c of conns) siteOf[c.id] = c.siteUrl;
  // Newest DONE import per connection, only for connections that have a DONE import in this list.
  const newest: Record<string, string | null> = {};
  const doneConns = Array.from(new Set(rows.filter((r) => r.status === "DONE" && IMPORT_KINDS.indexOf(r.kind) !== -1).map((r) => r.connectionId)));
  for (const cid of doneConns) {
    const n = await prisma.wbDeployment.findFirst({
      where: { organizationId: orgId, connectionId: cid, status: "DONE", kind: { in: IMPORT_KINDS } },
      orderBy: { createdAt: "desc" },
      select: { id: true },
    });
    newest[cid] = n ? n.id : null;
  }
  return rows.map((row) => {
    const s = readState(row.result, row.kind);
    return {
      id: row.id,
      projectId: row.projectId,
      connectionId: row.connectionId,
      siteUrl: siteOf[row.connectionId] ?? "",
      kind: row.kind as DeployKind,
      status: row.status as DeployStatus,
      phase: s.phase,
      progress: s.progress ?? (s.remote ? s.remote.progress : null),
      packageHash: row.packageHash,
      hasRemoteJob: !!row.remoteJobId,
      rollbackOfId: row.rollbackOfId,
      revertedById: s.revertedById,
      error: s.error,
      confirm: row.status === "NEEDS_CONFIRMATION" ? s.confirm : null,
      report: s.report,
      log: lastLogLines(row.log),
      qa: parseQa(row.qa),
      can: canOf({
        status: row.status,
        kind: row.kind,
        phase: s.phase,
        isNewestDoneImport: newest[row.connectionId] === row.id,
        revertedById: s.revertedById,
        hasRemoteJob: !!row.remoteJobId,
        hasPendingKey: !!s.pendingKey,
        isAdmin,
      }),
      createdById: row.createdById,
      createdAt: row.createdAt.toISOString(),
      startedAt: row.startedAt ? row.startedAt.toISOString() : null,
      finishedAt: row.finishedAt ? row.finishedAt.toISOString() : null,
      updatedAt: row.updatedAt.toISOString(),
    };
  });
}

async function dtoOf(orgId: string, id: string, isAdmin: boolean): Promise<DeploymentDto> {
  const row = await prisma.wbDeployment.findFirst({ where: { id, organizationId: orgId } });
  if (!row) throw new WbError("ไม่พบงาน push", 404);
  return (await buildDtos(orgId, [row], isAdmin))[0];
}

export async function getDeployment(orgId: string, deploymentId: string, isAdmin = false): Promise<DeploymentDto | null> {
  const row = await prisma.wbDeployment.findFirst({ where: { id: deploymentId, organizationId: orgId } });
  if (!row) return null;
  return (await buildDtos(orgId, [row], isAdmin))[0];
}

const approvedOf = (p: { lockedAt: Date | null; approvedApprovalId: string | null }) => !!p.lockedAt && !!p.approvedApprovalId;

/** Same reading as connections-server: anything that is not "PREVIEW" is a real-site connection. */
const roleOf = (role: string): "PREVIEW" | "DESTINATION" => (role === "PREVIEW" ? "PREVIEW" : "DESTINATION");

export async function listDeployments(orgId: string, projectId: string, isAdmin = false): Promise<DeploymentListResponse> {
  const project = await prisma.wbProject.findFirst({
    where: { id: projectId, organizationId: orgId },
    select: { id: true, customerId: true, previewConnectionId: true, destinationConnectionId: true, lockedAt: true, approvedApprovalId: true },
  });
  if (!project) throw new WbError("ไม่พบโปรเจกต์", 404);
  const rows = await prisma.wbDeployment.findMany({ where: { organizationId: orgId, projectId }, orderBy: { createdAt: "desc" }, take: 30 });
  const usable = await prisma.wbWpConnection.findMany({
    where: { organizationId: orgId, revokedAt: null, OR: [{ customerId: null }, { customerId: project.customerId }] },
    select: { id: true, name: true, siteUrl: true, status: true, role: true },
    orderBy: { name: "asc" },
  });
  const optionsOf = (role: "PREVIEW" | "DESTINATION"): DeployTargetOption[] =>
    usable.filter((c) => roleOf(c.role) === role).map((c) => ({ connectionId: c.id, name: c.name, siteUrl: c.siteUrl, status: c.status }));
  const deployments = await buildDtos(orgId, rows, isAdmin);
  const approved = approvedOf(project);
  const pageCount = await prisma.wbPage.count({ where: { organizationId: orgId, projectId } });
  const target = async (connectionId: string | null, needsApproval: boolean): Promise<DeployTarget | null> => {
    if (!connectionId) return null;
    const c = await prisma.wbWpConnection.findFirst({ where: { id: connectionId, organizationId: orgId }, select: { id: true, name: true, siteUrl: true, status: true, revokedAt: true } });
    if (!c) return null;
    let blocked: string | null = null;
    if (c.revokedAt || c.status !== "CONNECTED") blocked = "การเชื่อมต่อกับเว็บนี้ยังไม่พร้อมใช้งาน กรุณาตรวจสอบการเชื่อมต่อก่อน";
    else {
      const active = await prisma.wbDeployment.findFirst({ where: { organizationId: orgId, connectionId: c.id, status: { notIn: FINALS } }, select: { id: true } });
      if (active) blocked = "มีการ push อื่นกำลังทำงานอยู่ในเว็บนี้ รอให้เสร็จก่อน";
      else if (needsApproval && !approved) blocked = "ต้องให้ลูกค้าอนุมัติและล็อกโปรเจกต์ก่อน จึงจะ push ขึ้นเว็บจริงได้";
    }
    return { connectionId: c.id, name: c.name, siteUrl: c.siteUrl, status: c.status, blocked };
  };
  const targets: DeployTargets = {
    preview: await target(project.previewConnectionId, false),
    final: await target(project.destinationConnectionId, true),
    previewOptions: optionsOf("PREVIEW"),
    finalOptions: optionsOf("DESTINATION"),
    approved,
    pageCount,
  };
  return { deployments, targets };
}

/**
 * Points the project at a WordPress connection for preview pushes (kind PREVIEW) or for the real site (FINAL).
 * The connection type must match the kind, so a preview can never be pushed onto a connection marked as the real
 * site. The project revision is left alone: this is not a design change, and the project form must still save.
 */
export async function setProjectTarget(ctx: WbCtx, projectId: string, input: SetDeployTargetInput): Promise<DeployTargets> {
  const kind = input && input.kind;
  if (kind !== "PREVIEW" && kind !== "FINAL") throw new WbError("ชนิดปลายทางไม่ถูกต้อง", 400);
  const next = input.connectionId === null ? null : typeof input.connectionId === "string" ? input.connectionId.trim() : "";
  if (next === "") throw new WbError("กรุณาเลือกเว็บ", 400);
  const orgId = ctx.orgId;
  const project = await prisma.wbProject.findFirst({
    where: { id: projectId, organizationId: orgId },
    select: { id: true, customerId: true, status: true, previewConnectionId: true, destinationConnectionId: true },
  });
  if (!project) throw new WbError("ไม่พบโปรเจกต์", 404);
  const current = kind === "PREVIEW" ? project.previewConnectionId : project.destinationConnectionId;
  if (next !== current) {
    if (project.status === "ARCHIVED" || project.status === "HANDED_OVER") {
      throw new DeployError("โปรเจกต์นี้ปิดงานแล้ว เปลี่ยนเว็บไม่ได้", 409, "E_CONNECTION");
    }
    if (current) {
      const active = await prisma.wbDeployment.findFirst({
        where: { organizationId: orgId, projectId, connectionId: current, status: { notIn: FINALS } },
        select: { id: true },
      });
      if (active) {
        throw new DeployError("มีการ push ของโปรเจกต์นี้กำลังทำงานอยู่ในเว็บเดิม รอให้เสร็จหรือยกเลิกก่อน", 409, "E_PUSH_ACTIVE", { activeDeploymentId: active.id });
      }
    }
    if (kind === "FINAL") {
      const live = await prisma.wbDeployment.count({ where: { organizationId: orgId, projectId, kind: "FINAL", status: "DONE" } });
      if (live > 0) throw new DeployError("เว็บจริงถูก push แล้ว ต้องย้อนกลับการ push ก่อน จึงจะเปลี่ยนเว็บปลายทางได้", 409, "E_CONNECTION");
    }
    if (next !== null) {
      const conn = await prisma.wbWpConnection.findFirst({
        where: { id: next, organizationId: orgId },
        select: { id: true, role: true, customerId: true, revokedAt: true },
      });
      if (!conn || conn.revokedAt) throw new WbError("ไม่พบการเชื่อมต่อ WordPress นี้", 404);
      if (conn.customerId && conn.customerId !== project.customerId) {
        throw new DeployError("การเชื่อมต่อนี้ผูกกับลูกค้ารายอื่น ใช้กับโปรเจกต์นี้ไม่ได้", 409, "E_CONNECTION");
      }
      if (roleOf(conn.role) !== (kind === "PREVIEW" ? "PREVIEW" : "DESTINATION")) {
        throw new DeployError(
          kind === "PREVIEW" ? "การเชื่อมต่อนี้ตั้งประเภทเป็นเว็บจริง ใช้เป็นเว็บ preview ไม่ได้" : "การเชื่อมต่อนี้ตั้งประเภทเป็นเว็บ preview ใช้เป็นเว็บจริงไม่ได้",
          409, "E_CONNECTION",
        );
      }
    }
    await prisma.wbProject.updateMany({
      where: { id: projectId, organizationId: orgId },
      data: kind === "PREVIEW" ? { previewConnectionId: next } : { destinationConnectionId: next },
    });
  }
  return (await listDeployments(orgId, projectId, ctx.isAdmin)).targets;
}

/* ------------------------------------------------------------------ create / confirm / cancel / rollback / abandon */

const asObj = (body: unknown): Record<string, unknown> => (isObj(body) ? body : {});

const ACTIVE_MESSAGE = "มีการ push อื่นกำลังทำงานอยู่ในเว็บนี้ รอให้เสร็จหรือยกเลิกก่อน";

/** Creates the QUEUED row after the one-unfinished-per-connection check, under an advisory lock. */
async function createLocked(orgId: string, connectionId: string, data: Omit<Prisma.WbDeploymentUncheckedCreateInput, "organizationId" | "connectionId" | "status">): Promise<string> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"wb-push:" + connectionId}))`;
    const active = await tx.wbDeployment.findFirst({ where: { organizationId: orgId, connectionId, status: { notIn: FINALS } }, select: { id: true } });
    if (active) throw new DeployError(ACTIVE_MESSAGE, 409, "E_PUSH_ACTIVE", { activeDeploymentId: active.id });
    const created = await tx.wbDeployment.create({ data: { ...data, organizationId: orgId, connectionId, status: "QUEUED" }, select: { id: true } });
    return created.id;
  });
}

export async function createDeployment(ctx: WbCtx, projectId: string, input: CreateDeploymentInput, deps?: DeployDeps): Promise<DeploymentDto> {
  const d = resolveDeps(deps);
  const kind = input && input.kind;
  if (kind !== "PREVIEW" && kind !== "FINAL") throw new WbError("ชนิดการ push ไม่ถูกต้อง", 400);
  const connectionId = input && typeof input.connectionId === "string" ? input.connectionId : "";
  if (!connectionId) throw new WbError("กรุณาเลือกเว็บปลายทาง", 400);
  const project = await prisma.wbProject.findFirst({
    where: { id: projectId, organizationId: ctx.orgId },
    select: { id: true, previewConnectionId: true, destinationConnectionId: true, lockedAt: true, approvedApprovalId: true },
  });
  if (!project) throw new WbError("ไม่พบโปรเจกต์", 404);
  const wanted = kind === "PREVIEW" ? project.previewConnectionId : project.destinationConnectionId;
  if (!wanted || wanted !== connectionId) {
    throw new DeployError(kind === "PREVIEW" ? "เว็บที่เลือกไม่ตรงกับเว็บพรีวิวของโปรเจกต์นี้" : "เว็บที่เลือกไม่ตรงกับเว็บปลายทางของโปรเจกต์นี้", 409, "E_CONNECTION");
  }
  const conn = await prisma.wbWpConnection.findFirst({ where: { id: connectionId, organizationId: ctx.orgId }, select: { id: true, status: true, revokedAt: true } });
  if (!conn || conn.revokedAt || conn.status !== "CONNECTED") throw new DeployError("การเชื่อมต่อกับเว็บนี้ยังไม่พร้อมใช้งาน กรุณาตรวจสอบการเชื่อมต่อก่อน", 409, "E_CONNECTION");
  if (kind === "FINAL" && !approvedOf(project)) throw new DeployError("ต้องให้ลูกค้าอนุมัติและล็อกโปรเจกต์ก่อน จึงจะ push ขึ้นเว็บจริงได้", 409, "E_NOT_APPROVED");
  const state = readState("", kind);
  const id = await createLocked(ctx.orgId, connectionId, {
    projectId,
    kind,
    result: writeState(state),
    log: appendLog("", `สร้างงาน push (${kind === "FINAL" ? "เว็บจริง" : "พรีวิว"}) โดย ${ctx.userName || "ผู้ใช้"}`, new Date(d.now())),
    qa: "{}",
    manifest: "{}",
    createdById: ctx.userId,
  });
  return dtoOf(ctx.orgId, id, ctx.isAdmin);
}

export async function confirmDeployment(ctx: WbCtx, deploymentId: string, body: unknown, deps?: DeployDeps): Promise<DeploymentDto> {
  const d = resolveDeps(deps);
  const b = asObj(body);
  if (b.action !== "force-drift" || b.confirm !== "FORCE") throw new WbError("กรุณายืนยันด้วยคำว่า FORCE", 400);
  const row = await prisma.wbDeployment.findFirst({ where: { id: deploymentId, organizationId: ctx.orgId } });
  if (!row) throw new WbError("ไม่พบงาน push", 404);
  if (row.status !== "NEEDS_CONFIRMATION") throw new DeployError("งานนี้ไม่ได้รอการยืนยัน", 409, "E_STATE");
  const s = readState(row.result, row.kind);
  s.force = true;
  s.confirm = null;
  s.error = null;
  s.pendingKey = null;
  s.retryAt = null;
  s.attempts = 0;
  const res = await prisma.wbDeployment.updateMany({
    where: { id: row.id, organizationId: ctx.orgId, status: "NEEDS_CONFIRMATION", updatedAt: row.updatedAt },
    data: { status: "WAITING", result: writeState(s), log: appendLog(row.log, "ยืนยันเขียนทับหน้าที่ถูกแก้ในเว็บ", new Date(d.now())) },
  });
  if (res.count !== 1) throw new DeployError("งานนี้เพิ่งถูกเปลี่ยนสถานะ กรุณารีเฟรช", 409, "E_STATE");
  return dtoOf(ctx.orgId, row.id, ctx.isAdmin);
}

export async function cancelDeployment(ctx: WbCtx, deploymentId: string, body: unknown, deps?: DeployDeps): Promise<DeploymentDto> {
  const d = resolveDeps(deps);
  if (asObj(body).confirm !== "CANCEL") throw new WbError("กรุณายืนยันด้วยคำว่า CANCEL", 400);
  const row = await prisma.wbDeployment.findFirst({ where: { id: deploymentId, organizationId: ctx.orgId } });
  if (!row) throw new WbError("ไม่พบงาน push", 404);
  if (isDeployFinal(row.status)) throw new DeployError("งานนี้จบแล้ว ยกเลิกไม่ได้", 409, "E_STATE");
  const s = readState(row.result, row.kind);
  if (commitSucceeded(row.kind, s.phase) || (row.kind === "ROLLBACK" && s.pendingKey)) {
    throw new DeployError("งานนี้ยืนยันแพ็กเกจในเว็บไปแล้ว ยกเลิกไม่ได้ กรุณารอให้เสร็จ แล้วใช้การย้อนกลับถ้าต้องการ", 409, "E_STATE");
  }
  if (row.remoteJobId && row.kind !== "ROLLBACK") await bestEffortCancel(d, ctx.orgId, row.connectionId, row.remoteJobId, null);
  s.pendingKey = null;
  s.confirm = null;
  const res = await prisma.wbDeployment.updateMany({
    where: { id: row.id, organizationId: ctx.orgId, status: { notIn: FINALS } },
    data: { status: "CANCELLED", finishedAt: new Date(d.now()), result: writeState(s), log: appendLog(row.log, `ยกเลิกโดย ${ctx.userName || "ผู้ใช้"}`, new Date(d.now())) },
  });
  if (res.count !== 1) throw new DeployError("งานนี้เพิ่งจบ ยกเลิกไม่ได้", 409, "E_STATE");
  await deletePackageQuiet(d, ctx.orgId, row.id);
  return dtoOf(ctx.orgId, row.id, ctx.isAdmin);
}

/** Creates and returns a NEW deployment of kind ROLLBACK (QUEUED); `advance` on it does the single bridge call. */
export async function rollbackDeployment(ctx: WbCtx, deploymentId: string, body: unknown, deps?: DeployDeps): Promise<DeploymentDto> {
  const d = resolveDeps(deps);
  const b = asObj(body);
  if (b.confirm !== "ROLLBACK") throw new WbError("กรุณายืนยันด้วยคำว่า ROLLBACK", 400);
  const target = await prisma.wbDeployment.findFirst({ where: { id: deploymentId, organizationId: ctx.orgId } });
  if (!target) throw new WbError("ไม่พบงาน push", 404);
  if (IMPORT_KINDS.indexOf(target.kind) === -1 || target.status !== "DONE" || !target.remoteJobId) {
    throw new DeployError("ย้อนกลับได้เฉพาะงาน push ที่สำเร็จแล้ว", 409, "E_STATE");
  }
  const newest = await prisma.wbDeployment.findFirst({
    where: { organizationId: ctx.orgId, connectionId: target.connectionId, status: "DONE", kind: { in: IMPORT_KINDS } },
    orderBy: { createdAt: "desc" },
    select: { id: true },
  });
  if (!newest || newest.id !== target.id) throw new DeployError("ย้อนกลับได้เฉพาะ push ล่าสุดของเว็บนี้ ต้องย้อนกลับอันที่ใหม่กว่าก่อน", 409, "E_STATE");
  const s = readState("", "ROLLBACK");
  s.force = b.force === true;
  const id = await createLocked(ctx.orgId, target.connectionId, {
    projectId: target.projectId,
    kind: "ROLLBACK",
    rollbackOfId: target.id,
    result: writeState(s),
    log: appendLog("", `สร้างงานย้อนกลับ โดย ${ctx.userName || "ผู้ใช้"}`, new Date(d.now())),
    qa: "{}",
    manifest: "{}",
    createdById: ctx.userId,
  });
  return dtoOf(ctx.orgId, id, ctx.isAdmin);
}

/** Admin only: marks a stuck deployment FAILED without calling WordPress. */
export async function abandonDeployment(ctx: WbCtx, deploymentId: string, body: unknown, deps?: DeployDeps): Promise<DeploymentDto> {
  const d = resolveDeps(deps);
  if (!ctx.isAdmin) throw new WbError("เฉพาะผู้ดูแลระบบเท่านั้น", 403);
  const row = await prisma.wbDeployment.findFirst({ where: { id: deploymentId, organizationId: ctx.orgId } });
  if (!row) throw new WbError("ไม่พบงาน push", 404);
  const project = await prisma.wbProject.findFirst({ where: { id: row.projectId, organizationId: ctx.orgId }, select: { name: true } });
  const typed = asObj(body).confirm;
  if (!project || typeof typed !== "string" || typed.trim() !== project.name.trim()) throw new WbError("กรุณาพิมพ์ชื่อโปรเจกต์ให้ตรงเพื่อยืนยัน", 400);
  if (isDeployFinal(row.status)) throw new DeployError("งานนี้จบแล้ว", 409, "E_STATE");
  const s = readState(row.result, row.kind);
  s.error = { code: "E_ABANDONED", message: "ผู้ดูแลระบบยุติงานนี้เอง (ไม่ได้เรียก WordPress)" };
  s.confirm = null;
  s.pendingKey = null;
  const res = await prisma.wbDeployment.updateMany({
    where: { id: row.id, organizationId: ctx.orgId, status: { notIn: FINALS } },
    data: { status: "FAILED", finishedAt: new Date(d.now()), result: writeState(s), log: appendLog(row.log, `ผู้ดูแลระบบยุติงาน ${ctx.userName || ""}`.trim(), new Date(d.now())) },
  });
  if (res.count !== 1) throw new DeployError("งานนี้เพิ่งจบ", 409, "E_STATE");
  await deletePackageQuiet(d, ctx.orgId, row.id);
  return dtoOf(ctx.orgId, row.id, ctx.isAdmin);
}
