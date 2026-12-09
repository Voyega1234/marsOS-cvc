/**
 * Run: npx tsx src/lib/backlink-management/budget-sheet-write.test.ts
 */
import assert from "node:assert/strict";
import { planBudgetSheetWrite, type BudgetSheetPlanInput } from "./budget-sheet-write";
import { normName, type Grid } from "./sheet-import";

let n = 0;
function t(name: string, fn: () => void) { fn(); n++; console.log("ok -", name); }

const TAB = "Project Budget";
const HEADER = ["Client", "Project", "Initial Budget (THB)", "Used Budget (THB)", "Remaining Budget (THB)", "% Budget Used", "Budget Status", "Note"];

/** แท็บแบบของจริง: หัวตารางแถว 4, ข้อมูลเริ่มแถว 5, คอลัมน์ D–G เป็นสูตรที่ลากรอไว้ถึงแถว 12 */
function sheet(data: unknown[][]): { values: Grid; formulas: Grid } {
  const values: unknown[][] = [["Project Budget"], ["กรอกงบในคอลัมน์ C"], [], HEADER];
  const formulas: unknown[][] = [["Project Budget"], ["กรอกงบในคอลัมน์ C"], [], HEADER];
  for (let i = 0; i < 8; i++) {
    const row1 = 5 + i;
    const d = data[i] ?? [];
    values.push([d[0] ?? "", d[1] ?? "", d[2] ?? "", d[0] ? 100 : "", d[0] ? 900 : "", d[0] ? 0.1 : 0, d[0] ? "OK" : ""]);
    formulas.push([d[0] ?? "", d[1] ?? "", d[3] ?? d[2] ?? "", `=SUMIF(X:X,B${row1},Y:Y)`, `=C${row1}-D${row1}`, `=IFERROR(D${row1}/C${row1},0)`, `=IF(B${row1}="","","OK")`]);
  }
  return { values: values as Grid, formulas: formulas as Grid };
}

function input(data: unknown[][], over: Partial<BudgetSheetPlanInput> = {}): BudgetSheetPlanInput {
  const project = over.project ?? { name: "New Co", clientName: "" };
  return {
    tabTitle: TAB,
    ...sheet(data),
    rowCount: 1000,
    project,
    isProjectKey: (key) => key === normName(project.name),
    oldTotal: 0,
    newTotal: 5000,
    ...over,
  };
}

const TWO = [["Acme", "Acme", 20000], ["Beta", "Beta", 15000]];

t("new project is added in the first row below the last data row, three cells only", () => {
  const plan = planBudgetSheetWrite(input(TWO));
  assert.equal(plan.action, "append");
  assert.equal(plan.row, 7);
  assert.equal(plan.warning, "");
  assert.deepEqual(plan.updates, [
    { range: "'Project Budget'!A7", values: [["New Co"]], mode: "RAW" },
    { range: "'Project Budget'!B7", values: [["New Co"]], mode: "RAW" },
    { range: "'Project Budget'!C7", values: [[5000]], mode: "RAW" },
  ]);
});

t("client name goes into Client when the project has one", () => {
  const plan = planBudgetSheetWrite(input(TWO, { project: { name: "New Co", clientName: "New Client Ltd" } }));
  assert.deepEqual(plan.updates.map((u) => u.values[0][0]), ["New Client Ltd", "New Co", 5000]);
});

t("a gap inside the data does not get reused: the new row goes after the last row with data", () => {
  const plan = planBudgetSheetWrite(input([["Acme", "Acme", 20000], [], ["Beta", "Beta", 15000]]));
  assert.equal(plan.action, "append");
  assert.equal(plan.row, 8);
});

t("a row that only has a typed budget still counts as data", () => {
  const plan = planBudgetSheetWrite(input([["Acme", "Acme", 20000], ["", "", 777]]));
  assert.equal(plan.row, 7);
});

t("zero budget for a project not in the sheet writes nothing and says nothing", () => {
  const plan = planBudgetSheetWrite(input(TWO, { newTotal: 0 }));
  assert.deepEqual([plan.action, plan.updates.length, plan.warning], ["none", 0, ""]);
});

t("existing row with a blank budget gets filled (the budget cell only)", () => {
  const plan = planBudgetSheetWrite(input([["Acme", "Acme", 20000], ["New Co", "New Co", ""]]));
  assert.equal(plan.action, "fill");
  assert.equal(plan.row, 6);
  assert.deepEqual(plan.updates, [{ range: "'Project Budget'!C6", values: [[5000]], mode: "RAW" }]);
});

t("existing row whose budget still equals the old MarsOS total is updated", () => {
  const plan = planBudgetSheetWrite(input([["New Co", "New Co", 3000]], { oldTotal: 3000, newTotal: 5000 }));
  assert.equal(plan.action, "update");
  assert.deepEqual(plan.updates, [{ range: "'Project Budget'!C5", values: [[5000]], mode: "RAW" }]);
});

t("a budget typed as text with commas is read as a number", () => {
  const plan = planBudgetSheetWrite(input([["New Co", "New Co", "3,000.00"]], { oldTotal: 3000, newTotal: 5000 }));
  assert.equal(plan.action, "update");
});

t("existing row that already holds the new total: nothing to do", () => {
  const plan = planBudgetSheetWrite(input([["New Co", "New Co", 5000]], { oldTotal: 3000 }));
  assert.deepEqual([plan.action, plan.updates.length, plan.warning], ["none", 0, ""]);
});

t("a number somebody typed (not the old MarsOS total) is never overwritten", () => {
  const plan = planBudgetSheetWrite(input([["New Co", "New Co", 20000]], { oldTotal: 3000, newTotal: 5000 }));
  assert.equal(plan.action, "none");
  assert.equal(plan.updates.length, 0);
  assert.ok(plan.warning.includes("20,000.00") && plan.warning.includes("5,000.00") && plan.warning.includes("แถว 5"));
});

t("old total 0 never matches a typed 0", () => {
  const plan = planBudgetSheetWrite(input([["New Co", "New Co", 0]], { oldTotal: 0, newTotal: 5000 }));
  assert.equal(plan.action, "none");
  assert.ok(plan.warning.includes("ไม่ตรงกับงบรวมใน MarsOS"));
});

t("budget set to 0 in MarsOS never clears or zeroes the sheet", () => {
  const plan = planBudgetSheetWrite(input([["New Co", "New Co", 3000]], { oldTotal: 3000, newTotal: 0 }));
  assert.equal(plan.action, "none");
  assert.equal(plan.updates.length, 0);
  assert.ok(plan.warning.includes("ไม่ล้างค่าในชีท"));
});

t("a formula in Initial Budget is never overwritten", () => {
  const plan = planBudgetSheetWrite(input([["New Co", "New Co", 3000, "=1000*3"]], { oldTotal: 3000, newTotal: 5000 }));
  assert.equal(plan.action, "none");
  assert.equal(plan.updates.length, 0);
  assert.ok(plan.warning.includes("เป็นสูตร"));
});

t("non-numeric text in Initial Budget is never overwritten", () => {
  const plan = planBudgetSheetWrite(input([["New Co", "New Co", "รอสรุป"]]));
  assert.equal(plan.action, "none");
  assert.ok(plan.warning.includes("ไม่ใช่ตัวเลข"));
});

t("two rows for the same project: nothing written", () => {
  const plan = planBudgetSheetWrite(input([["New Co", "New Co", ""], ["Acme", "Acme", 1], ["New Co", "New Co", ""]]));
  assert.equal(plan.action, "none");
  assert.equal(plan.updates.length, 0);
  assert.ok(plan.warning.includes("2 แถว") && plan.warning.includes("5, 7"));
});

t("total rows are not treated as a project", () => {
  const plan = planBudgetSheetWrite(input([["Acme", "Acme", 20000], ["Total", "", 20000]], { isProjectKey: () => true }));
  // แถว Acme เป็นของโปรเจกต์ (isProjectKey ตอบ true ทุกแถว) แต่แถว Total ถูกข้าม → เหลือแถวเดียว
  assert.equal(plan.row, 5);
  assert.ok(!plan.warning.includes("2 แถว"));
});

t("tab with no room left: nothing written", () => {
  const plan = planBudgetSheetWrite(input(TWO, { rowCount: 6 }));
  assert.equal(plan.action, "none");
  assert.ok(plan.warning.includes("ไม่มีแถวว่างเหลือ"));
});

t("header not found: nothing written", () => {
  const plan = planBudgetSheetWrite({ ...input(TWO), values: [["x", "y"], ["1", "2"]], formulas: [["x", "y"], ["1", "2"]] });
  assert.equal(plan.action, "none");
  assert.ok(plan.warning.includes("ไม่พบหัวตาราง"));
});

t("columns are found by header name, not position", () => {
  const values: Grid = [["Note", "Initial Budget (THB)", "Project"], ["", 100, "Acme"]] as Grid;
  const plan = planBudgetSheetWrite({ ...input([]), values, formulas: values });
  assert.equal(plan.action, "append");
  assert.deepEqual(plan.updates, [
    { range: "'Project Budget'!C3", values: [["New Co"]], mode: "RAW" },
    { range: "'Project Budget'!B3", values: [[5000]], mode: "RAW" },
  ]);
});

t("amounts are rounded to 2 decimals", () => {
  const plan = planBudgetSheetWrite(input(TWO, { newTotal: 1234.5678 }));
  assert.equal(plan.updates[2].values[0][0], 1234.57);
});

console.log(`\n${n} passed`);
