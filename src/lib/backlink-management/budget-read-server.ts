/**
 * ตัวอ่านชีท Backlink Budget Tracker ที่แท็บ Budget และด่านเช็คงบตอนอนุมัติคำขอใช้ร่วมกัน (อ่านอย่างเดียว)
 */
import { getServiceIdentity } from "@/lib/google-auth";
import { prisma } from "@/lib/prisma";
import { isMissingTable } from "./projects";
import { trackerSheetProblem, type MergeSheet } from "./budget-merge";
import { BUDGET_TRACKER_SHEET_ID, MAX_TRACKER_ITEMS, linkTrackerProjects, summarizeTracker } from "./budget-tracker";
import { loadTrackerProjectMap } from "./budget-tracker-server";
import { READ_ROWS, readSourceSheet, sheetReadErrorMessage, SheetImportError } from "./sheet-import-server";

const SHEET_READ_TIMEOUT_MS = 20_000;

async function serviceEmail(): Promise<string> {
  try { return (await getServiceIdentity()).email || ""; } catch { return ""; }
}

/**
 * อ่านชีทด้วยตัวอ่านเดียวกับหน้า Report — อ่านไม่ได้ / ไม่ทันเวลา ไม่ทำให้แท็บ Budget เปิดไม่ได้
 * (คืน sheet = null พร้อมข้อความเตือน แล้วแท็บแสดงตัวเลขใน MarsOS แทน)
 * อ่านได้แต่ไม่ครบ / ไม่เข้าใจหัวตาราง ก็ถือว่าใช้ไม่ได้เหมือนกัน (ยอดใช้จริงจะต่ำกว่าจริงแบบเงียบ ๆ)
 * คำเตือนอื่นของตัวอ่าน (เช่น แถวที่อ่านค่า Cost ไม่ได้) ส่งต่อให้หน้าจอแสดง
 * อ่านอย่างเดียว: ไม่สร้างโปรเจกต์และไม่จำการจับคู่ (งานนั้นเป็นของหน้า Report)
 */
export async function readTrackerSheet(orgId: string, projects: { id: string; name: string; clientName: string }[]): Promise<{ sheet: MergeSheet | null; warning: string }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new SheetImportError(504, "อ่านชีท Budget Tracker ไม่ทันเวลา")), SHEET_READ_TIMEOUT_MS);
    });
    const [source, projectMap] = await Promise.race([
      Promise.all([readSourceSheet(BUDGET_TRACKER_SHEET_ID), loadTrackerProjectMap(orgId)]),
      timeout,
    ]);
    const problem = trackerSheetProblem({ hasExpenseTab: !!source.expenseTab, budgetGrid: source.budgetGrid, expenseGrid: source.expenseGrid, readRows: READ_ROWS });
    if (problem) {
      return { sheet: null, warning: `ใช้ตัวเลขจากชีท Budget Tracker ไม่ได้ (${problem}) — ตัวเลขด้านล่างมาจาก MarsOS อย่างเดียว อาจไม่ตรงกับหน้า Report` };
    }
    const summary = summarizeTracker(source.budgetGrid, source.expenseGrid);
    const notes = summary.warnings.filter((w) => !w.startsWith("แสดงรายการได้สูงสุด"));
    if (!source.budgetTab) notes.push("ไม่พบแท็บ Project Budget ตัวเลขอนุมัติมาจาก MarsOS");
    if (summary.items.length >= MAX_TRACKER_ITEMS) {
      notes.push(`Expense Log มีรายการเกิน ${MAX_TRACKER_ITEMS.toLocaleString("en-US")} แถว ยอดรายเดือนและรายการ "ยังไม่ลงชีท" อาจไม่ครบ ตรวจชีทก่อนกด "ลงชีท"`);
    }
    return {
      sheet: { rows: summary.rows, items: summary.items, links: linkTrackerProjects(summary.rows, projects, projectMap) },
      warning: notes.length ? `ชีท Budget Tracker: ${notes.join(" · ")}` : "",
    };
  } catch (e) {
    const reason = e instanceof SheetImportError ? e.message : sheetReadErrorMessage(e, await serviceEmail());
    console.error("[budgets] tracker sheet read failed", e);
    return { sheet: null, warning: `อ่านชีท Budget Tracker ไม่สำเร็จ (${reason}) — ตัวเลขด้านล่างมาจาก MarsOS อย่างเดียว อาจไม่ตรงกับหน้า Report` };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** id คำขอที่ระบบจำไว้ว่ามีแถวใน Expense Log ของชีทนี้แล้ว (นำเข้าจากชีท หรือ MarsOS เขียนแถวเองตอนปิดงาน) */
export async function inSheetRequestIds(orgId: string): Promise<Set<string>> {
  try {
    const rows = await prisma.blmSheetImportRow.findMany({
      where: { organizationId: orgId, spreadsheetId: { in: [BUDGET_TRACKER_SHEET_ID, ""] } },
      select: { requestId: true },
    });
    return new Set(rows.map((r) => r.requestId));
  } catch (e) {
    if (isMissingTable(e)) return new Set();
    throw e;
  }
}
