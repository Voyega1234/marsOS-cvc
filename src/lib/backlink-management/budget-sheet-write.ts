/**
 * งบที่ตั้งใน MarsOS → แท็บ Project Budget ของชีท Backlink Budget Tracker (หน้า Report อ่านงบจากชีทนี้)
 * ไฟล์บริสุทธิ์: วางแผนว่าจะเขียนเซลล์ไหน ไม่เรียก Google และไม่แตะฐานข้อมูล
 *
 * กติกา (เจ้าของสั่ง: ห้ามลบ/ทับข้อมูลเดิมในชีท)
 * - เขียนเฉพาะ Client / Project / Initial Budget — คอลัมน์อื่น (Used / Remaining / % / Status / Note) ไม่แตะ
 * - โปรเจกต์ยังไม่มีในชีท: เติมลงแถวว่างแถวแรกใต้ข้อมูลแถวสุดท้าย (ไม่แทรกแถว ไม่ใช้ append เพราะคอลัมน์สูตรถูกลากรอไว้)
 * - โปรเจกต์มีแถวอยู่แล้ว: เติมงบเมื่อช่องว่าง หรือแก้เมื่อช่องยังเป็นยอดเดิมที่ MarsOS มีก่อนแก้ — เลขอื่น / สูตร = ไม่แตะ แค่เตือน
 * - งบเป็น 0: ไม่ล้างและไม่เขียน 0 ลงชีท
 */
import { round2 } from "./budget";
import { trackerKey } from "./budget-tracker";
import { a1Range } from "./quota-sheet";
import { budgetTabLayout, cellText, isTotalRow, parseAmount, type Cell, type Grid } from "./sheet-import";

export interface BudgetSheetCellWrite { range: string; values: (string | number)[][]; mode: "RAW" }

export interface BudgetSheetPlan {
  /** append = เพิ่มแถวโปรเจกต์ใหม่ · fill = เติมงบในช่องว่าง · update = แก้งบที่ยังเป็นยอดเดิม · none = ไม่เขียน */
  action: "append" | "fill" | "update" | "none";
  /** แถวในชีทที่เกี่ยวข้อง (นับจาก 1) — 0 = ไม่มี */
  row: number;
  updates: BudgetSheetCellWrite[];
  /** ข้อความเตือนให้ผู้ใช้ไปดูชีทเอง — "" = ไม่มีอะไรต้องบอก */
  warning: string;
}

export interface BudgetSheetPlanInput {
  tabTitle: string;
  /** ค่าของแท็บ (UNFORMATTED_VALUE) */
  values: Grid;
  /** แท็บเดียวกันแบบ FORMULA — เซลล์ที่เป็นสูตรคืนข้อความ "=..." */
  formulas: Grid;
  /** จำนวนแถวของแท็บ (เขียนเกินนี้ไม่ได้) */
  rowCount: number;
  project: { name: string; clientName: string };
  /** key ของแถวในชีท (trackerKey) เป็นของโปรเจกต์นี้หรือไม่ */
  isProjectKey: (key: string) => boolean;
  /** งบอนุมัติรวมทุกเดือนของโปรเจกต์ใน MarsOS ก่อนบันทึก / หลังบันทึก */
  oldTotal: number;
  newTotal: number;
}

const isFormula = (c: Cell) => typeof c === "string" && c.trim().startsWith("=");
const blank = (c: Cell) => cellText(c) === "";
const baht = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const none = (warning: string, row = 0): BudgetSheetPlan => ({ action: "none", row, updates: [], warning });

export function planBudgetSheetWrite(input: BudgetSheetPlanInput): BudgetSheetPlan {
  const { tabTitle, values, formulas, project } = input;
  const oldTotal = round2(input.oldTotal);
  const newTotal = round2(input.newTotal);
  const layout = budgetTabLayout(values);
  if (!layout) return none(`ไม่พบหัวตาราง (Project / Initial Budget) ในแท็บ "${tabTitle}" จึงไม่ได้เขียนงบลงชีท`);
  const cols = [layout.client, layout.project, layout.amount].filter((c): c is number => c !== undefined);
  const cell = (grid: Grid, row1: number, col: number | undefined): Cell => (col === undefined ? "" : grid[row1 - 1]?.[col]);
  const text = (row1: number, col: number | undefined) => cellText(cell(values, row1, col));
  const write = (row1: number, col: number, v: string | number): BudgetSheetCellWrite => ({ range: a1Range(tabTitle, col, row1), values: [[v]], mode: "RAW" });

  // แถวของโปรเจกต์นี้ + แถวสุดท้ายที่มีข้อมูลในคอลัมน์ Client / Project / Initial Budget (ค่าหรือสูตร)
  const mine: number[] = [];
  let last = layout.headerRow;
  const end = Math.max(values.length, formulas.length);
  for (let row1 = layout.headerRow + 1; row1 <= end; row1++) {
    if (cols.some((c) => !blank(cell(values, row1, c)) || !blank(cell(formulas, row1, c)))) last = row1;
    const client = text(row1, layout.client);
    const name = text(row1, layout.project);
    if ((!client && !name) || isTotalRow(client, name)) continue;
    if (input.isProjectKey(trackerKey(client, name))) mine.push(row1);
  }

  if (mine.length > 1) {
    return none(`ชีทมีโปรเจกต์นี้ ${mine.length} แถว (แถว ${mine.join(", ")}) จึงไม่ได้เขียนงบลงชีท — แก้ในชีทเอง`, mine[0]);
  }

  if (mine.length === 1) {
    const row1 = mine[0];
    const shown = cell(values, row1, layout.amount);
    if (isFormula(cell(formulas, row1, layout.amount))) {
      return none(`ช่อง Initial Budget ของโปรเจกต์นี้ในชีท (แถว ${row1}) เป็นสูตร จึงไม่ได้เขียนทับ — แก้ในชีทเอง`, row1);
    }
    if (blank(shown)) {
      if (newTotal <= 0) return none("", row1);
      return { action: "fill", row: row1, updates: [write(row1, layout.amount, newTotal)], warning: "" };
    }
    const current = parseAmount(shown);
    if (current === null) return none(`ช่อง Initial Budget ของโปรเจกต์นี้ในชีท (แถว ${row1}) ไม่ใช่ตัวเลข จึงไม่ได้เขียนทับ — แก้ในชีทเอง`, row1);
    if (current === newTotal) return none("", row1);
    if (newTotal <= 0) return none(`งบใน MarsOS เป็น 0 แต่ชีทยังมีงบ ${baht(current)} (แถว ${row1}) — ระบบไม่ล้างค่าในชีท แก้ในชีทเอง`, row1);
    if (oldTotal > 0 && current === oldTotal) {
      return { action: "update", row: row1, updates: [write(row1, layout.amount, newTotal)], warning: "" };
    }
    return none(`ชีทมีงบ ${baht(current)} อยู่แล้ว (แถว ${row1}) ไม่ตรงกับงบรวมใน MarsOS ${baht(newTotal)} จึงไม่ได้เขียนทับ — แก้ในชีทเอง`, row1);
  }

  // ยังไม่มีแถวของโปรเจกต์นี้
  if (newTotal <= 0) return none("");
  const row1 = last + 1;
  if (row1 > input.rowCount) return none(`แท็บ "${tabTitle}" ไม่มีแถวว่างเหลือ จึงไม่ได้เพิ่มโปรเจกต์ลงชีท — เพิ่มแถวในชีทเอง`);
  const name = project.name.trim();
  const client = project.clientName.trim() || name;
  const updates: BudgetSheetCellWrite[] = [];
  if (layout.client !== undefined) updates.push(write(row1, layout.client, layout.project === undefined ? name : client));
  if (layout.project !== undefined) updates.push(write(row1, layout.project, name));
  updates.push(write(row1, layout.amount, newTotal));
  return { action: "append", row: row1, updates, warning: "" };
}
