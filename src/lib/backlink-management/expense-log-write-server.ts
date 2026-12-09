/**
 * แถวของคำขอในแท็บ Expense Log ของชีท Backlink Budget Tracker (ฝั่งเซิร์ฟเวอร์)
 * กติกาการเขียนอยู่ใน expense-log-write.ts — ไฟล์นี้แค่ อ่านชีท → วางแผน → เขียน → จำว่าลงชีทแล้ว
 *
 * - ทำแบบ best effort: ทุกความผิดพลาดกลับไปเป็น warning ไม่ throw (สถานะคำขอใน MarsOS ต้องไม่ล้มเพราะชีท)
 * - เขียนทีละคำขอ: ใช้ advisory lock ต่อชีท กัน 2 คำขอปิดงานพร้อมกันแล้วลงแถวเดียวกัน
 *   (กันได้เฉพาะ MarsOS ด้วยกัน — คนที่พิมพ์ในแถวเดียวกันระหว่างอ่านกับเขียนยังชนได้ จึงอ่านชีทซ้ำก่อนเขียนแถวใหม่)
 *   รอ lock แบบมีเพดานเวลา (pg_try_advisory_xact_lock) — ไม่ได้ lock = เตือนว่าชีทกำลังถูกเขียน ไม่ค้างรอ
 * - หมดเวลา: ยังไม่เริ่มเขียน = เลิกและจะไม่เขียนอีก · เริ่มเขียนแล้ว = ถือ lock รอจนเขียนจบ แล้วรายงานผลจริง
 * - ใน transaction ที่ถือ lock ใช้ tx เท่านั้น ห้ามเรียก prisma ตัวหลัก (pool อาจมี connection เดียว)
 * - จำว่าลงชีทแล้วด้วย BlmSheetImportRow (lastStatus "") — แถวที่คนลบออกจากชีทภายหลังจึงไม่ถูกเขียนซ้ำ ชีทคือของจริง
 */
import type { Prisma } from "@prisma/client";
import { getServiceIdentity } from "@/lib/google-auth";
import { prisma } from "@/lib/prisma";
import { BUDGET_TRACKER_SHEET_ID, linkTrackerProjects } from "./budget-tracker";
import { loadTrackerProjectMap } from "./budget-tracker-server";
import {
  planExpenseAppend, planExpenseClear, planExpenseCostUpdate,
  type ExpenseCellOptions, type ExpenseCellWrite, type ExpenseListOptions, type ExpenseRequestRef,
} from "./expense-log-write";
import { isMissingTable, listAllProjects, type BlmProjectRef } from "./projects";
import { googleSheetsPort, type SheetsPort } from "./quota-sheets-port";
import { expenseKeyBase, pickExpenseTab, type Grid } from "./sheet-import";
import { sheetErrorMessage } from "./sheet-sync";

/** เขียนชีทจริงเฉพาะ production — เครื่องนักพัฒนาและ preview ใช้ฐานข้อมูลคนละชุด ห้ามเขียนชีทของทีม */
export function sheetWriteEnabled(): boolean {
  if (process.env.BLM_BUDGET_SHEET_WRITE === "0") return false;
  return process.env.NODE_ENV === "production" && process.env.VERCEL_ENV !== "preview";
}

export interface ExpenseLogResult {
  /** skipped = เครื่องนี้ไม่เขียนชีท (ไม่ใช่ production) */
  action: "append" | "exists" | "clear" | "update" | "none" | "skipped";
  /** แถวในชีทที่เขียน / ที่เกี่ยวข้อง (นับจาก 1) — 0 = ไม่มี */
  row: number;
  tabTitle: string;
  /** "" = ไม่มีอะไรต้องบอกผู้ใช้ */
  warning: string;
}

export interface ExpenseLogDeps {
  /** ส่งมา = ใช้ตัวนี้เสมอ (เทส) · ไม่ส่ง = ชีทจริง และเขียนเฉพาะเมื่อ sheetWriteEnabled() */
  port?: SheetsPort;
  spreadsheetId?: string;
  /** เวลารวมสูงสุดของงานฝั่งชีทก่อนเริ่มเขียน (มิลลิวินาที) */
  timeoutMs?: number;
  /** เวลารอ lock ของชีทสูงสุด (มิลลิวินาที) */
  lockWaitMs?: number;
}

/** คำขอที่ปิดงานแล้ว = นับเป็นใช้จริง */
export const EXPENSE_DONE_STATUSES: readonly string[] = ["PUBLISHED", "VERIFIED", "LOST"];

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_LOCK_WAIT_MS = 6_000;
const LOCK_POLL_MS = 250;
/** เวลาที่เผื่อให้การเขียนที่เริ่มไปแล้วเขียนจนจบ ก่อน transaction ที่ถือ lock หมดอายุ */
const WRITE_GRACE_MS = 30_000;
const SKIPPED: ExpenseLogResult = { action: "skipped", row: 0, tabTitle: "", warning: "" };
const none = (warning: string, row = 0, tabTitle = ""): ExpenseLogResult => ({ action: "none", row, tabTitle, warning });
const BUSY = "ชีท Budget Tracker กำลังถูกเขียนโดยงานอื่นของ MarsOS";

async function serviceEmail(): Promise<string> {
  try { return (await getServiceIdentity()).email || ""; } catch { return ""; }
}

/** วันตามเวลาไทย YYYY-MM-DD */
export function bangkokDay(d: Date | null | undefined): string {
  return d ? d.toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok" }) : "";
}

interface Work {
  tx: Prisma.TransactionClient;
  port: SheetsPort;
  spreadsheetId: string;
  cancelled: () => boolean;
  /** ทางเดียวที่เขียนชีท — หมดเวลาไปแล้วและยังไม่เคยเขียน = ไม่เขียน (throw WriteCancelled) */
  write: (updates: ExpenseCellWrite[]) => Promise<void>;
}

class WriteCancelled extends Error {}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * ทำงานฝั่งชีทภายใต้ lock ของชีท + เพดานเวลา
 * - รอ lock ได้ไม่เกิน lockWaitMs — ไม่ได้ = ตอบ warnings.busy (ไม่ได้แตะชีท)
 * - หมดเวลาก่อนเริ่มเขียน = ตอบ warnings.timeout และงานที่ยังวิ่งอยู่จะเขียนไม่ได้อีก (write ปฏิเสธ)
 * - หมดเวลาหลังเริ่มเขียนแล้ว = รอจนงานจบ: lock คลุมการเขียนทั้งหมด และผลที่ตอบคือผลจริง
 * lock แบบ transaction (xact) อยู่บน connection เดียวตลอด transaction จึงใช้กับ pooler โหมด transaction ได้
 */
async function underLock(
  deps: ExpenseLogDeps, warnings: { timeout: string; busy: string }, fn: (w: Work) => Promise<ExpenseLogResult>,
): Promise<ExpenseLogResult> {
  const spreadsheetId = deps.spreadsheetId ?? BUDGET_TRACKER_SHEET_ID;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const lockWaitMs = deps.lockWaitMs ?? DEFAULT_LOCK_WAIT_MS;
  const port = deps.port ?? googleSheetsPort();
  return prisma.$transaction(
    async (tx) => {
      const lockKey = `blm-expense-log:${spreadsheetId}`;
      const giveUpAt = Date.now() + lockWaitMs;
      for (;;) {
        const got = await tx.$queryRaw<{ locked: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtext(${lockKey})) AS locked`;
        if (got[0]?.locked === true) break;
        if (Date.now() >= giveUpAt) return none(warnings.busy);
        await sleep(LOCK_POLL_MS);
      }
      let timer: ReturnType<typeof setTimeout> | undefined;
      let cancelled = false;
      let committed = false;
      const write = async (updates: ExpenseCellWrite[]): Promise<void> => {
        // เช็คกับตั้ง committed ในจังหวะเดียวกัน (ไม่มี await คั่น) — ตัวจับเวลาแทรกกลางไม่ได้
        if (cancelled && !committed) throw new WriteCancelled();
        committed = true;
        await port.writeCells(spreadsheetId, updates);
      };
      try {
        const timeout = new Promise<"timeout">((resolve) => {
          timer = setTimeout(() => { cancelled = true; resolve("timeout"); }, timeoutMs);
        });
        const work = fn({ tx, port, spreadsheetId, cancelled: () => cancelled, write }).catch((e) => {
          if (e instanceof WriteCancelled) return none(warnings.timeout);
          throw e;
        });
        // งานที่แพ้ race ยังวิ่งต่อ — ดัก error ไว้ไม่ให้เป็น unhandled rejection
        work.catch(() => undefined);
        const first = await Promise.race([work, timeout]);
        if (first !== "timeout") return first;
        if (!committed) return none(warnings.timeout);
        return await work;
      } finally {
        if (timer) clearTimeout(timer);
      }
    },
    { timeout: lockWaitMs + timeoutMs + WRITE_GRACE_MS, maxWait: 8_000 },
  );
}

type ExpenseTab = { tabTitle: string; rowCount: number; values: Grid; formulas: Grid };

/** อ่านแท็บ Expense Log (ค่า + สูตร) — ส่ง known มา = อ่านซ้ำโดยไม่ถามรายชื่อแท็บอีก */
async function readExpenseTab(w: Work, known?: { tabTitle: string; rowCount: number }): Promise<ExpenseTab | null> {
  let tabTitle = known?.tabTitle ?? "";
  let rowCount = known?.rowCount ?? 0;
  if (!known) {
    const meta = await w.port.getSpreadsheet(w.spreadsheetId);
    tabTitle = pickExpenseTab(meta.tabs.map((t) => t.title)) ?? "";
    if (!tabTitle) return null;
    rowCount = meta.tabs.find((t) => t.title === tabTitle)?.rowCount ?? 0;
  }
  const [values, formulas] = await Promise.all([
    w.port.readTabs(w.spreadsheetId, [tabTitle]),
    w.port.readTabs(w.spreadsheetId, [tabTitle], { render: "FORMULA" }),
  ]);
  return { tabTitle, rowCount, values: (values[tabTitle] ?? []) as Grid, formulas: (formulas[tabTitle] ?? []) as Grid };
}

/** แถวในชีทเป็นของโปรเจกต์ไหน ใช้กติกาเดียวกับหน้า Report (ที่จำไว้ → ชื่อตรง → ชื่อลูกค้าตรง) */
function projectKeyMatcher(projectId: string, projects: BlmProjectRef[], projectMap: Record<string, string>) {
  const cache = new Map<string, boolean>();
  return (key: string) => {
    let hit = cache.get(key);
    if (hit === undefined) {
      hit = linkTrackerProjects([{ key }], projects, projectMap)[key]?.projectId === projectId;
      cache.set(key, hit);
    }
    return hit;
  };
}

async function readOptions(w: Work, tabTitle: string, cells: { type?: string; status?: string; client?: string; project?: string }): Promise<ExpenseCellOptions> {
  const read = async (a1: string | undefined): Promise<ExpenseListOptions | null> => {
    if (!a1 || !w.port.readCellOptions) return null;
    try { return await w.port.readCellOptions(w.spreadsheetId, tabTitle, a1); } catch { return null; }
  };
  const [type, status, client, project] = await Promise.all([read(cells.type), read(cells.status), read(cells.client), read(cells.project)]);
  return { type, status, client, project };
}

/** จำว่าคำขอนี้มีแถวในชีทแล้ว — พลาดไม่เป็นไร เครื่องหมายในช่อง Note ยังบอกได้ */
async function remember(w: Work, orgId: string, requestId: string, liveUrl: string): Promise<void> {
  try {
    const has = await w.tx.blmSheetImportRow.findFirst({
      where: { organizationId: orgId, requestId, spreadsheetId: { in: [w.spreadsheetId, ""] } }, select: { id: true },
    });
    if (has) return;
    const keyBase = expenseKeyBase({ url: liveUrl, site: "", type: "" }, "");
    const taken = await w.tx.blmSheetImportRow.findMany({
      where: { organizationId: orgId, rowKey: { startsWith: `${keyBase}#` } }, select: { rowKey: true },
    });
    const used = new Set(taken.map((t) => t.rowKey));
    let n = 0;
    while (used.has(`${keyBase}#${n}`)) n++;
    await w.tx.blmSheetImportRow.create({
      data: { organizationId: orgId, rowKey: `${keyBase}#${n}`, requestId, lastStatus: "", spreadsheetId: w.spreadsheetId },
    });
  } catch {
    // ตารางยังไม่มี / key ชน — ไม่กระทบแถวที่เขียนแล้ว
  }
}

async function hasMemoryRow(orgId: string, requestId: string, spreadsheetId: string): Promise<boolean> {
  try {
    const row = await prisma.blmSheetImportRow.findFirst({
      where: { organizationId: orgId, requestId, spreadsheetId: { in: [spreadsheetId, ""] } }, select: { id: true },
    });
    return !!row;
  } catch (e) {
    if (isMissingTable(e)) return false;
    throw e;
  }
}

/** เหมือน hasMemoryRow แต่ใช้ภายใน transaction ที่ถือ lock (ห้ามเรียก prisma ตัวหลักตรงนั้น) — พลาด = false */
async function hasMemoryRowIn(w: Work, orgId: string, requestId: string): Promise<boolean> {
  try {
    const row = await w.tx.blmSheetImportRow.findFirst({
      where: { organizationId: orgId, requestId, spreadsheetId: { in: [w.spreadsheetId, ""] } }, select: { id: true },
    });
    return !!row;
  } catch {
    return false;
  }
}

const APPEND_TIMEOUT = "ลงแถวใน Expense Log ของชีท Budget Tracker ไม่ทันเวลา — เปิดแท็บ Budget แล้วกด \"ลงชีท\" ของโปรเจกต์นี้อีกครั้ง";
const APPEND_BUSY = `${BUSY} ยังไม่ได้ลงแถวใน Expense Log — เปิดแท็บ Budget แล้วกด "ลงชีท" ของโปรเจกต์นี้อีกครั้ง`;
const NO_TAB = "ไม่พบแท็บ Expense Log ในชีท Budget Tracker";

/**
 * ปิดงานคำขอ → เพิ่มแถวใหม่ใน Expense Log (เรียกซ้ำได้: มีแถวแล้ว = ไม่เขียน)
 * อ่านคำขอจากฐานข้อมูลเองเพื่อใช้ค่าล่าสุดเสมอ
 */
export async function appendRequestToExpenseLog(input: { orgId: string; requestId: string }, deps: ExpenseLogDeps = {}): Promise<ExpenseLogResult> {
  if (!deps.port && !sheetWriteEnabled()) return SKIPPED;
  const spreadsheetId = deps.spreadsheetId ?? BUDGET_TRACKER_SHEET_ID;
  try {
    const req = await prisma.blmRequest.findFirst({
      where: { id: input.requestId, organizationId: input.orgId },
      select: { id: true, projectId: true, status: true, quotedPrice: true, actualPrice: true, liveUrl: true, anchorText: true, publishedAt: true },
    });
    if (!req || !EXPENSE_DONE_STATUSES.includes(req.status)) return none("");
    // เคยลงชีท / นำเข้าจากชีทแล้ว = ไม่เขียนซ้ำ แม้แถวจะถูกลบออกจากชีทไปแล้ว (ชีทคือของจริง)
    if (await hasMemoryRow(input.orgId, req.id, spreadsheetId)) return { action: "exists", row: 0, tabTitle: "", warning: "" };
    const [projects, projectMap] = await Promise.all([listAllProjects(input.orgId), loadTrackerProjectMap(input.orgId)]);
    const project = projects.find((p) => p.id === req.projectId);
    if (!project) return none("ไม่พบโปรเจกต์ของคำขอ — ยังไม่ได้ลงแถวใน Expense Log ของชีท");
    const request: ExpenseRequestRef = {
      id: req.id, liveUrl: req.liveUrl, cost: req.actualPrice ?? req.quotedPrice, anchorText: req.anchorText, publishedDay: bangkokDay(req.publishedAt),
    };
    const isProjectKey = projectKeyMatcher(project.id, projects, projectMap);

    return await underLock(deps, { timeout: APPEND_TIMEOUT, busy: APPEND_BUSY }, async (w) => {
      let tab = await readExpenseTab(w);
      if (!tab) return none(`${NO_TAB} — ยังไม่ได้ลงแถวในชีท`);
      const rest = { request, project: { name: project.name, clientName: project.clientName }, isProjectKey };
      let plan = planExpenseAppend({ ...tab, ...rest });
      if (plan.action === "append") {
        let options = await readOptions(w, tab.tabTitle, plan.optionCells);
        // อ่านชีทซ้ำก่อนเขียน: การอ่าน dropdown ใช้เวลา ระหว่างนั้นคนอาจพิมพ์แถวใหม่ลงแถวเป้าหมายไปแล้ว
        const firstRow = plan.row;
        tab = (await readExpenseTab(w, tab)) ?? tab;
        plan = planExpenseAppend({ ...tab, ...rest, options });
        if (plan.action === "append" && plan.row !== firstRow) {
          options = await readOptions(w, tab.tabTitle, plan.optionCells);
          plan = planExpenseAppend({ ...tab, ...rest, options });
        }
      }
      if (plan.action === "none") return none(plan.warning, plan.row, tab.tabTitle);
      if (plan.action === "exists") {
        // แถวที่คนพิมพ์เอง (เจอด้วย URL) อาจถูกจำไว้กับคำขออื่นแล้ว จึงจำเฉพาะแถวที่มีเครื่องหมายของคำขอนี้
        if (plan.existsBy === "marker") await remember(w, input.orgId, req.id, request.liveUrl);
        return { action: "exists", row: plan.row, tabTitle: tab.tabTitle, warning: "" };
      }
      if (w.cancelled()) return none(APPEND_TIMEOUT);
      await w.write(plan.updates);
      let warning = plan.warning;
      if (plan.dateUpdate) {
        try {
          await w.write([plan.dateUpdate]);
        } catch {
          const note = `ลงแถว ${plan.row} ใน Expense Log แล้ว แต่ใส่วันที่ไม่ได้ — ใส่วันที่ในชีทเอง`;
          warning = warning ? `${warning} · ${note}` : note;
        }
      }
      await remember(w, input.orgId, req.id, request.liveUrl);
      return { action: "append", row: plan.row, tabTitle: tab.tabTitle, warning };
    });
  } catch (e) {
    return none(`ลงแถวใน Expense Log ของชีท Budget Tracker ไม่สำเร็จ: ${sheetErrorMessage(e, await serviceEmail())} — เปิดแท็บ Budget แล้วกด "ลงชีท" อีกครั้ง`);
  }
}

export interface ExpenseLogRequestSnapshot {
  id: string; projectId: string; status: string; quotedPrice: number; actualPrice: number | null;
  liveUrl: string; anchorText: string; publishedAt: Date | null;
}

/**
 * ลบคำขอที่ปิดงานแล้ว → ล้างแถวที่ MarsOS เขียนไว้ (เรียกก่อนลบคำขอ)
 * แถวที่ถูกแก้หลังจากที่ระบบเขียน หรือแถวที่คนพิมพ์เอง = ไม่แตะ
 */
export async function clearRequestFromExpenseLog(input: { orgId: string; request: ExpenseLogRequestSnapshot }, deps: ExpenseLogDeps = {}): Promise<ExpenseLogResult> {
  if (!deps.port && !sheetWriteEnabled()) return SKIPPED;
  const req = input.request;
  if (!EXPENSE_DONE_STATUSES.includes(req.status)) return none("");
  const timeoutWarning = "ล้างแถวของคำขอนี้ใน Expense Log ของชีท Budget Tracker ไม่ทันเวลา — เปิดชีทตรวจ ถ้าแถวยังอยู่ให้ลบเอง";
  const busyWarning = `${BUSY} ยังไม่ได้ล้างแถวของคำขอนี้ใน Expense Log — เปิดชีทตรวจ ถ้าแถวยังอยู่ให้ลบเอง`;
  try {
    const [projects, projectMap] = await Promise.all([listAllProjects(input.orgId), loadTrackerProjectMap(input.orgId)]);
    const isProjectKey = projectKeyMatcher(req.projectId, projects, projectMap);
    const request: ExpenseRequestRef = {
      id: req.id, liveUrl: req.liveUrl, cost: req.actualPrice ?? req.quotedPrice, anchorText: req.anchorText, publishedDay: bangkokDay(req.publishedAt),
    };
    return await underLock(deps, { timeout: timeoutWarning, busy: busyWarning }, async (w) => {
      const tab = await readExpenseTab(w);
      if (!tab) return none("");
      const plan = planExpenseClear({ tabTitle: tab.tabTitle, values: tab.values, formulas: tab.formulas, request, isProjectKey });
      if (plan.action !== "clear") return none(plan.warning, plan.row, tab.tabTitle);
      if (w.cancelled()) return none(timeoutWarning);
      if (plan.updates.length) await w.write(plan.updates);
      try {
        await w.tx.blmSheetImportRow.deleteMany({ where: { organizationId: input.orgId, requestId: req.id } });
      } catch {
        // ตารางยังไม่มี — ไม่มีอะไรต้องลบ
      }
      return { action: "clear", row: plan.row, tabTitle: tab.tabTitle, warning: "" };
    });
  } catch (e) {
    return none(`ล้างแถวของคำขอนี้ใน Expense Log ของชีท Budget Tracker ไม่สำเร็จ: ${sheetErrorMessage(e, await serviceEmail())} — เปิดชีทแล้วลบแถวเอง`);
  }
}

/** แก้ราคาของคำขอที่ปิดงานแล้ว → แก้ช่อง Cost ของแถวที่ MarsOS เขียน (เฉพาะเมื่อยังเป็นราคาเดิม) */
export async function updateExpenseLogCost(input: { orgId: string; requestId: string; oldCost: number; newCost: number }, deps: ExpenseLogDeps = {}): Promise<ExpenseLogResult> {
  if (!deps.port && !sheetWriteEnabled()) return SKIPPED;
  const timeoutWarning = "แก้ราคาใน Expense Log ของชีท Budget Tracker ไม่ทันเวลา — เปิดชีทตรวจราคาของรายการนี้";
  const busyWarning = `${BUSY} ยังไม่ได้แก้ราคาใน Expense Log — แก้ราคาของรายการนี้ในชีทเอง`;
  try {
    return await underLock(deps, { timeout: timeoutWarning, busy: busyWarning }, async (w) => {
      const tab = await readExpenseTab(w);
      if (!tab) return none("");
      const plan = planExpenseCostUpdate({
        tabTitle: tab.tabTitle, values: tab.values, formulas: tab.formulas,
        requestId: input.requestId, oldCost: input.oldCost, newCost: input.newCost,
      });
      if (plan.action !== "update") {
        // ไม่มีแถวที่ MarsOS เขียน แต่ระบบจำว่าคำขอนี้มีแถวในชีท (นำเข้าจากชีท / พิมพ์เอง / แถวถูกลบไปแล้ว) = ราคาในชีทไม่ถูกแก้ ต้องบอก
        if (!plan.warning && plan.row === 0 && (await hasMemoryRowIn(w, input.orgId, input.requestId))) {
          return none("ไม่พบแถวที่ MarsOS เขียนให้คำขอนี้ใน Expense Log ของชีท Budget Tracker (แถวของคำขอนี้นำเข้าจากชีท พิมพ์เอง หรือถูกลบไปแล้ว) ระบบไม่ได้แก้ราคาในชีท — ถ้าแถวยังอยู่ แก้ราคาในชีทเอง ไม่งั้นแท็บ Budget กับหน้า Report จะยังเป็นราคาเดิม", 0, tab.tabTitle);
        }
        return none(plan.warning, plan.row, tab.tabTitle);
      }
      if (w.cancelled()) return none(timeoutWarning);
      await w.write(plan.updates);
      return { action: "update", row: plan.row, tabTitle: tab.tabTitle, warning: "" };
    });
  } catch (e) {
    return none(`แก้ราคาใน Expense Log ของชีท Budget Tracker ไม่สำเร็จ: ${sheetErrorMessage(e, await serviceEmail())} — แก้ราคาในชีทเอง`);
  }
}
