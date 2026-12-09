/**
 * ทดสอบการเขียนงบลงชีท Budget Tracker กับฐานข้อมูล LOCAL เท่านั้น (ชีทเป็นของจำลองในหน่วยความจำ ไม่ยิง Google)
 * Run: LOCAL='postgresql://postgres:localdev@127.0.0.1:15432/plans_seo_local?schema=plans_seo_pipeline' \
 *      DATABASE_URL="$LOCAL" DIRECT_URL="$LOCAL" npx tsx src/lib/backlink-management/budget-sheet-write.itest.ts
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { FakeSheetsPort } from "./quota-fake-port";

// react.cache ไม่มีนอก Next — projects.ts ดึง auth.ts มาด้วย จึงต้องใส่ของแทนก่อน import
const react = createRequire(`${process.cwd()}/`)("react") as { cache?: unknown };
if (typeof react.cache !== "function") react.cache = <T,>(fn: T): T => fn;

const TAB = "Project Budget";
const HEADER = ["Client", "Project", "Initial Budget (THB)", "Used Budget (THB)", "Remaining Budget (THB)", "% Budget Used", "Budget Status", "Note"];
let n = 0;
function ok(name: string) { n++; console.log("ok -", name); }

function newPort(): FakeSheetsPort {
  const port = new FakeSheetsPort();
  port.addTab("Dashboard", [["PROJECT SUMMARY"]]);
  port.addTab(TAB, [
    ["Project Budget"], ["กรอกงบในคอลัมน์ C"], [], HEADER,
    ["Acme", "Acme", 20000, 100, 19900, 0.005, "OK", "หมายเหตุของทีม"],
    ["Old Sheet Name", "Old Sheet Name", "", 0, 0, 0, ""],
    ["", "", "", 0, 0, 0, ""],
    ["", "", "", 0, 0, 0, ""],
  ], 8);
  for (let row1 = 5; row1 <= 8; row1++) {
    port.setFormula(TAB, row1, 3, `=SUMIF(X:X,B${row1},Y:Y)`, port.cell(TAB, row1, 3));
    port.setFormula(TAB, row1, 4, `=C${row1}-D${row1}`, port.cell(TAB, row1, 4));
    port.setFormula(TAB, row1, 5, `=IFERROR(D${row1}/C${row1},0)`, port.cell(TAB, row1, 5));
  }
  return port;
}

async function main() {
  const url = process.env.DATABASE_URL ?? "";
  if (!url.includes("127.0.0.1")) {
    console.error("ปฏิเสธ: DATABASE_URL ไม่ใช่ฐานข้อมูล local (127.0.0.1) — ไม่รันเพื่อกันแตะข้อมูลจริง");
    process.exit(1);
  }
  const { prisma } = await import("@/lib/prisma");
  const { writeBudgetToTrackerSheet } = await import("./budget-sheet-write-server");
  const { trackerKey } = await import("./budget-tracker");

  const stamp = Date.now();
  const orgId = `itest-budget-sheet-${stamp}`;
  const sheetId = "B".repeat(30);

  try {
    await prisma.organization.create({ data: { id: orgId, name: "itest budget sheet", slug: orgId } });
    const fresh = await prisma.blmProject.create({ data: { organizationId: orgId, name: "New Co", clientName: "", note: "", createdById: "itest" } });
    const mapped = await prisma.blmProject.create({ data: { organizationId: orgId, name: "Renamed In MarsOS", clientName: "", note: "", createdById: "itest" } });
    await prisma.blmSheetImportConfig.create({
      data: { organizationId: orgId, spreadsheetId: sheetId, spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${sheetId}/edit`, projectMap: { [trackerKey("Old Sheet Name", "Old Sheet Name")]: mapped.id } },
    });
    const ref = (p: { id: string; name: string; clientName: string }) => ({ id: p.id, name: p.name, clientName: p.clientName });

    // 1) โปรเจกต์ใหม่ → เพิ่มในแถวว่างแถวแรกใต้ข้อมูล (แถว 7) เขียน 3 เซลล์ ไม่แตะคอลัมน์สูตร
    let port = newPort();
    let res = await writeBudgetToTrackerSheet({ orgId, project: ref(fresh), oldTotal: 0, newTotal: 5000 }, { port, spreadsheetId: sheetId });
    assert.deepEqual(res, { action: "append", row: 7, tabTitle: TAB, warning: "" });
    assert.deepEqual([port.cell(TAB, 7, 0), port.cell(TAB, 7, 1), port.cell(TAB, 7, 2)], ["New Co", "New Co", 5000]);
    assert.equal(port.formula(TAB, 7, 3), "=SUMIF(X:X,B7,Y:Y)");
    assert.equal(port.writes.length, 3);
    assert.deepEqual([port.cell(TAB, 5, 2), port.cell(TAB, 5, 7)], [20000, "หมายเหตุของทีม"]);
    ok("new project is appended into row 7; formulas and other rows untouched");

    // 2) บันทึกซ้ำ → แถวมีแล้วและงบตรง ไม่เขียนอะไร
    port.writes.length = 0;
    res = await writeBudgetToTrackerSheet({ orgId, project: ref(fresh), oldTotal: 5000, newTotal: 5000 }, { port, spreadsheetId: sheetId });
    assert.deepEqual([res.action, res.row, res.warning, port.writes.length], ["none", 7, "", 0]);
    ok("saving again writes nothing");

    // 3) แก้งบใน MarsOS ขณะชีทยังเป็นยอดเดิม → แก้ช่องงบช่องเดียว
    res = await writeBudgetToTrackerSheet({ orgId, project: ref(fresh), oldTotal: 5000, newTotal: 8000 }, { port, spreadsheetId: sheetId });
    assert.deepEqual([res.action, res.row, port.cell(TAB, 7, 2), port.writes.length], ["update", 7, 8000, 1]);
    ok("budget changed in MarsOS updates the cell that still held the old total");

    // 4) คนแก้เลขในชีทเอง → ไม่ทับ เตือน
    port.tab(TAB).grid[6][2] = 9999;
    port.writes.length = 0;
    res = await writeBudgetToTrackerSheet({ orgId, project: ref(fresh), oldTotal: 8000, newTotal: 12000 }, { port, spreadsheetId: sheetId });
    assert.equal(res.action, "none");
    assert.equal(port.cell(TAB, 7, 2), 9999);
    assert.equal(port.writes.length, 0);
    assert.ok(res.warning.includes("9,999.00"));
    ok("a number edited in the sheet is not overwritten");

    // 5) โปรเจกต์ที่จับคู่ไว้ใน projectMap (ชื่อในชีทต่างจากชื่อใน MarsOS) → เติมงบในแถวเดิม ไม่เพิ่มแถวใหม่
    port = newPort();
    res = await writeBudgetToTrackerSheet({ orgId, project: ref(mapped), oldTotal: 0, newTotal: 30000 }, { port, spreadsheetId: sheetId });
    assert.deepEqual(res, { action: "fill", row: 6, tabTitle: TAB, warning: "" });
    assert.deepEqual([port.cell(TAB, 6, 1), port.cell(TAB, 6, 2), port.cell(TAB, 7, 1)], ["Old Sheet Name", 30000, ""]);
    ok("a project linked through the remembered map fills its own row");

    // 6) ชีทไม่ได้แชร์เป็น Editor → เตือน ไม่ throw
    port = newPort();
    port.failWrites = Object.assign(new Error("The caller does not have permission"), { code: 403 });
    res = await writeBudgetToTrackerSheet({ orgId, project: ref(fresh), oldTotal: 0, newTotal: 5000 }, { port, spreadsheetId: sheetId });
    assert.equal(res.action, "none");
    assert.ok(res.warning.includes("เขียนงบลงชีท Budget Tracker ไม่สำเร็จ") && res.warning.includes("Editor"), res.warning);
    assert.equal(port.cell(TAB, 7, 1), "");
    ok("permission error becomes a warning naming the Editor share");

    // 7) อ่านชีทล้ม → เตือน ไม่ throw
    port = newPort();
    port.failReads = new Error("socket hang up");
    res = await writeBudgetToTrackerSheet({ orgId, project: ref(fresh), oldTotal: 0, newTotal: 5000 }, { port, spreadsheetId: sheetId });
    assert.ok(res.action === "none" && res.warning.includes("socket hang up"));
    ok("read error becomes a warning");

    // 8) ไม่มีแท็บงบ
    port = new FakeSheetsPort();
    port.addTab("Dashboard", [["x"]]);
    res = await writeBudgetToTrackerSheet({ orgId, project: ref(fresh), oldTotal: 0, newTotal: 5000 }, { port, spreadsheetId: sheetId });
    assert.ok(res.action === "none" && res.warning.includes("ไม่พบแท็บ Project Budget"));
    ok("no budget tab: warning");

    // 9) แท็บเต็ม (ข้อมูลถึงแถวสุดท้าย) → ไม่เขียน
    port = newPort();
    port.tab(TAB).grid[7] = ["Last", "Last", 1];
    res = await writeBudgetToTrackerSheet({ orgId, project: ref(fresh), oldTotal: 0, newTotal: 5000 }, { port, spreadsheetId: sheetId });
    assert.ok(res.action === "none" && res.warning.includes("ไม่มีแถวว่างเหลือ"));
    assert.equal(port.writes.length, 0);
    ok("full tab: warning, nothing written");

    // 10) ชีทช้าเกินเวลา → เตือน ไม่ค้าง
    port = newPort();
    const realGet = port.getSpreadsheet.bind(port);
    port.getSpreadsheet = async () => { await new Promise((r) => setTimeout(r, 300)); return realGet(); };
    const started = Date.now();
    res = await writeBudgetToTrackerSheet({ orgId, project: ref(fresh), oldTotal: 0, newTotal: 5000 }, { port, spreadsheetId: sheetId, timeoutMs: 50 });
    assert.ok(Date.now() - started < 250);
    assert.ok(res.action === "none" && res.warning.includes("ไม่ทันเวลา"));
    await new Promise((r) => setTimeout(r, 400)); // ปล่อยให้งานที่แพ้ race จบก่อนปิดฐานข้อมูล
    ok("slow sheet: time limit returns a warning");

    console.log(`\n${n} passed`);
  } finally {
    await prisma.blmSheetImportConfig.deleteMany({ where: { organizationId: orgId } }).catch(() => {});
    await prisma.blmProject.deleteMany({ where: { organizationId: orgId } }).catch(() => {});
    await prisma.organization.deleteMany({ where: { id: orgId } }).catch(() => {});
    await prisma.$disconnect();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
