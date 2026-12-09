/**
 * เขียนงบที่ตั้งใน MarsOS ลงแท็บ Project Budget ของชีท Backlink Budget Tracker (ฝั่งเซิร์ฟเวอร์)
 * กติกาการเขียนอยู่ใน budget-sheet-write.ts — ไฟล์นี้แค่ อ่านชีท → วางแผน → เขียน
 * ทำแบบ best effort: ทุกความผิดพลาดกลับไปเป็น warning ไม่ throw (การบันทึกงบใน MarsOS ต้องไม่ล้มเพราะชีท)
 */
import { getServiceIdentity } from "@/lib/google-auth";
import { BUDGET_TRACKER_SHEET_ID, linkTrackerProjects } from "./budget-tracker";
import { loadTrackerProjectMap } from "./budget-tracker-server";
import { planBudgetSheetWrite, type BudgetSheetPlan } from "./budget-sheet-write";
import { listAllProjects } from "./projects";
import { googleSheetsPort, type SheetsPort } from "./quota-sheets-port";
import { pickBudgetTab, type Grid } from "./sheet-import";
import { sheetErrorMessage } from "./sheet-sync";

export interface BudgetSheetResult {
  action: BudgetSheetPlan["action"];
  /** แถวในชีทที่เขียน / ที่เกี่ยวข้อง (นับจาก 1) — 0 = ไม่มี */
  row: number;
  tabTitle: string;
  /** "" = ไม่มีอะไรต้องบอกผู้ใช้ */
  warning: string;
}

export interface BudgetSheetWriteInput {
  orgId: string;
  project: { id: string; name: string; clientName: string };
  /** งบอนุมัติรวมทุกเดือนของโปรเจกต์ ก่อนบันทึก / หลังบันทึก */
  oldTotal: number;
  newTotal: number;
}

export interface BudgetSheetWriteDeps {
  port?: SheetsPort;
  spreadsheetId?: string;
  /** เวลารวมสูงสุดของงานฝั่งชีท (มิลลิวินาที) */
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 25_000;
const TIMEOUT_WARNING = "เขียนงบลงชีท Budget Tracker ไม่ทันเวลา — เปิดชีทตรวจว่ามีงบของโปรเจกต์นี้หรือยัง ถ้ายังไม่มีให้กดบันทึกงบอีกครั้ง";

async function serviceEmail(): Promise<string> {
  try { return (await getServiceIdentity()).email || ""; } catch { return ""; }
}

async function run(input: BudgetSheetWriteInput, port: SheetsPort, spreadsheetId: string): Promise<BudgetSheetResult> {
  const meta = await port.getSpreadsheet(spreadsheetId);
  const tabTitle = pickBudgetTab(meta.tabs.map((t) => t.title));
  if (!tabTitle) return { action: "none", row: 0, tabTitle: "", warning: "ไม่พบแท็บ Project Budget ในชีท Budget Tracker จึงไม่ได้เขียนงบลงชีท" };
  const rowCount = meta.tabs.find((t) => t.title === tabTitle)?.rowCount ?? 0;
  const [values, formulas, projects, projectMap] = await Promise.all([
    port.readTabs(spreadsheetId, [tabTitle]),
    port.readTabs(spreadsheetId, [tabTitle], { render: "FORMULA" }),
    listAllProjects(input.orgId),
    loadTrackerProjectMap(input.orgId),
  ]);
  // แถวในชีทเป็นของโปรเจกต์ไหน ใช้กติกาเดียวกับหน้า Report (ที่จำไว้ → ชื่อตรง → ชื่อลูกค้าตรง)
  const cache = new Map<string, boolean>();
  const isProjectKey = (key: string) => {
    let hit = cache.get(key);
    if (hit === undefined) {
      hit = linkTrackerProjects([{ key }], projects, projectMap)[key]?.projectId === input.project.id;
      cache.set(key, hit);
    }
    return hit;
  };
  const plan = planBudgetSheetWrite({
    tabTitle,
    values: (values[tabTitle] ?? []) as Grid,
    formulas: (formulas[tabTitle] ?? []) as Grid,
    rowCount,
    project: input.project,
    isProjectKey,
    oldTotal: input.oldTotal,
    newTotal: input.newTotal,
  });
  if (plan.updates.length) await port.writeCells(spreadsheetId, plan.updates);
  return { action: plan.action, row: plan.row, tabTitle, warning: plan.warning };
}

export async function writeBudgetToTrackerSheet(input: BudgetSheetWriteInput, deps: BudgetSheetWriteDeps = {}): Promise<BudgetSheetResult> {
  const spreadsheetId = deps.spreadsheetId ?? BUDGET_TRACKER_SHEET_ID;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const port = deps.port ?? googleSheetsPort();
    const timeout = new Promise<BudgetSheetResult>((resolve) => {
      timer = setTimeout(() => resolve({ action: "none", row: 0, tabTitle: "", warning: TIMEOUT_WARNING }), deps.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    });
    const work = run(input, port, spreadsheetId);
    // งานที่แพ้ race ยังวิ่งต่อ — ดัก error ไว้ไม่ให้เป็น unhandled rejection
    work.catch(() => undefined);
    return await Promise.race([work, timeout]);
  } catch (e) {
    return { action: "none", row: 0, tabTitle: "", warning: `เขียนงบลงชีท Budget Tracker ไม่สำเร็จ: ${sheetErrorMessage(e, await serviceEmail())}` };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
