/**
 * Run: npx tsx src/lib/backlink-management/budget-merge.test.ts
 */
import assert from "node:assert/strict";
import {
  approveBudgetCheck, mergeBudget, trackerSheetProblem, type MergeBudget, type MergeInput, type MergeProject, type MergeRequest, type MergeSheet,
} from "./budget-merge";
import { expenseMarker, normName, type Grid } from "./sheet-import";

let n = 0;
function t(name: string, fn: () => void) { fn(); n++; console.log("ok -", name); }

// ───────── ตัวช่วยสร้างข้อมูล ─────────
const P1: MergeProject = { id: "p1", name: "Alpha", clientName: "Alpha Co" };
const P2: MergeProject = { id: "p2", name: "Beta", clientName: "Beta Co" };

function budget(projectId: string, period: string, approvedAmount: number, over: Partial<MergeBudget> = {}): MergeBudget {
  return { id: `b-${projectId}-${period}`, projectId, period, approvedAmount, note: "", ...over };
}
function req(id: string, projectId: string, status: string, quotedPrice: number, over: Partial<MergeRequest> = {}): MergeRequest {
  return { id, projectId, status, quotedPrice, actualPrice: null, liveUrl: "", publishedPeriod: "", budgetPeriod: "", ...over };
}
type SRow = MergeSheet["rows"][number];
type SItem = MergeSheet["items"][number];
const key = (name: string) => normName(name);
function srow(project: string, initial: number | null, used: number, client = project): SRow {
  return { key: key(project), client, project, initial, used };
}
function sitem(project: string, over: Partial<SItem> = {}): SItem {
  return { key: key(project), date: null, url: "", cost: null, status: "published", note: "", ...over };
}
/** ชีทที่ชื่อ Alpha → p1, Beta → p2 */
function sheet(rows: SRow[], items: SItem[] = [], links?: MergeSheet["links"]): MergeSheet {
  return { rows, items, links: links ?? { [key("Alpha")]: { projectId: "p1" }, [key("Beta")]: { projectId: "p2" } } };
}
function input(over: Partial<MergeInput> = {}): MergeInput {
  return { projects: [P1, P2], budgets: [], requests: [], sheet: null, inSheetIds: new Set<string>(), period: "all", ...over };
}
function one(over: Partial<MergeInput> = {}, id = "p1") {
  const row = mergeBudget(input(over)).rows.find((r) => r.projectId === id);
  assert.ok(row, `row ${id} should exist`);
  return row!;
}

const RID = "req-aaaa1111";

// ───────── อ่านชีทไม่ได้ (sheet = null) ─────────
t("sheet = null: อนุมัติ = งบ MarsOS ทุกเดือน, ใช้จริง = คำขอที่ปิดงาน, notInSheet ไม่นับ", () => {
  const r = one({
    budgets: [budget("p1", "2026-11", 10000), budget("p1", "2026-12", 5000)],
    requests: [
      req("r-req-0001", "p1", "REQUESTED", 1000),
      req("r-app-0001", "p1", "APPROVED", 2000),
      req("r-prg-0001", "p1", "IN_PROGRESS", 500),
      req("r-pub-0001", "p1", "PUBLISHED", 3000, { actualPrice: 2800 }),
      req("r-ver-0001", "p1", "VERIFIED", 700),
      req("r-lost-001", "p1", "LOST", 300),
      req("r-canc-001", "p1", "CANCELLED", 9999),
    ],
  });
  assert.equal(r.approved, 15000);
  assert.equal(r.approvedSource, "marsos");
  assert.equal(r.sheetApproved, null);
  assert.equal(r.marsosApproved, 15000);
  assert.equal(r.inSheet, false);
  assert.equal(r.pending, 1000);
  assert.equal(r.reserved, 2500);
  assert.equal(r.actual, 3800); // 2800 (actualPrice) + 700 (quotedPrice) + 300
  assert.equal(r.remaining, 11200);
  assert.equal(r.available, 8700);
  assert.equal(r.overBudget, false);
  assert.deepEqual(r.notInSheet, { count: 0, cost: 0, requestIds: [] });
  assert.equal(r.counts.PUBLISHED, 1);
  assert.equal(r.counts.CANCELLED, 1);
});

// ───────── อ่านชีทได้ ─────────
t("sheet read: อนุมัติ = Initial, ใช้จริง = used, remaining/available/overBudget", () => {
  const r = one({
    sheet: sheet([srow("Alpha", 20000, 6000)]),
    budgets: [budget("p1", "2026-12", 12345)],
    requests: [req("r-app-0001", "p1", "APPROVED", 2000), req("r-req-0001", "p1", "REQUESTED", 700)],
  });
  assert.equal(r.approved, 20000);
  assert.equal(r.approvedSource, "sheet");
  assert.equal(r.sheetApproved, 20000);
  assert.equal(r.marsosApproved, 12345);
  assert.equal(r.inSheet, true);
  assert.equal(r.actual, 6000);
  assert.equal(r.remaining, 14000);
  assert.equal(r.reserved, 2000);
  assert.equal(r.pending, 700);
  assert.equal(r.available, 12000); // pending ไม่หักจาก available
  assert.equal(r.overBudget, false);
});

t("overBudget เฉพาะเมื่อ available < 0 (เท่ากับ 0 ไม่ใช่เกิน, remaining บวกแต่กันงบเกิน = เกิน)", () => {
  const exact = one({ sheet: sheet([srow("Alpha", 5000, 3000)]), requests: [req("r-app-0001", "p1", "APPROVED", 2000)] });
  assert.equal(exact.available, 0);
  assert.equal(exact.overBudget, false);
  const over = one({ sheet: sheet([srow("Alpha", 5000, 4000)]), requests: [req("r-app-0001", "p1", "APPROVED", 2000)] });
  assert.equal(over.remaining, 1000);
  assert.equal(over.available, -1000);
  assert.equal(over.overBudget, true);
});

t("แถวชีท initial = null: กลับไปใช้งบ MarsOS, approvedSource marsos, inSheet true", () => {
  const r = one({ sheet: sheet([srow("Alpha", null, 4500)]), budgets: [budget("p1", "2026-12", 9000)] });
  assert.equal(r.approved, 9000);
  assert.equal(r.approvedSource, "marsos");
  assert.equal(r.sheetApproved, null);
  assert.equal(r.inSheet, true);
  assert.equal(r.actual, 4500);
  assert.equal(r.remaining, 4500);
});

t("สองแถวชีทชี้โปรเจกต์เดียวกัน: initial และ used รวมกัน", () => {
  const links = { [key("Alpha")]: { projectId: "p1" }, [key("Alpha Old")]: { projectId: "p1" } };
  const r = one({ sheet: sheet([srow("Alpha", 10000, 1000), srow("Alpha Old", 5000, 2000)], [], links) });
  assert.equal(r.sheetApproved, 15000);
  assert.equal(r.approved, 15000);
  assert.equal(r.actual, 3000);
  // แถวหนึ่ง initial ว่าง อีกแถวมีค่า = ใช้ค่าที่มี
  const mixed = one({ sheet: sheet([srow("Alpha", null, 1000), srow("Alpha Old", 5000, 2000)], [], links) });
  assert.equal(mixed.sheetApproved, 5000);
  assert.equal(mixed.actual, 3000);
});

// ───────── คำขอที่ปิดงานแล้วอยู่ในชีทหรือยัง ─────────
const DONE_URL = "https://www.example.com/post/1/";

function doneReq(over: Partial<MergeRequest> = {}): MergeRequest {
  return req(RID, "p1", "PUBLISHED", 2500, { liveUrl: DONE_URL, ...over });
}

t("ปิดงานแล้วและ id อยู่ใน inSheetIds = อยู่ในชีท ไม่บวก actual ไม่ขึ้น notInSheet", () => {
  const r = one({ sheet: sheet([srow("Alpha", 10000, 4000)]), requests: [doneReq()], inSheetIds: new Set([RID]) });
  assert.equal(r.actual, 4000);
  assert.deepEqual(r.notInSheet, { count: 0, cost: 0, requestIds: [] });
});

t("เครื่องหมาย [MarsOS id] ใน Note ของรายการใดก็ได้ (คนละโปรเจกต์ / แม้ Planned) = อยู่ในชีท", () => {
  const items = [sitem("Beta", { status: "planned", note: `จ่ายแล้ว ${expenseMarker(RID)} ขอบคุณ`, url: "https://other.example/x" })];
  const r = one({ sheet: sheet([srow("Alpha", 10000, 4000), srow("Beta", 1000, 0)], items), requests: [doneReq()] });
  assert.equal(r.actual, 4000);
  assert.equal(r.notInSheet.count, 0);
  // เครื่องหมายของ id อื่น ไม่ช่วยคำขอนี้
  const wrong = one({
    sheet: sheet([srow("Alpha", 10000, 4000)], [sitem("Alpha", { note: expenseMarker("req-zzzz9999") })]),
    requests: [doneReq({ liveUrl: "" })],
  });
  assert.equal(wrong.actual, 6500);
  assert.equal(wrong.notInSheet.count, 1);
});

t("liveUrl ตรงกับ URL ของรายการ published ในโปรเจกต์เดียวกัน (ต่างแค่ http/https, www, / ท้าย, #hash, ตัวพิมพ์โดเมน)", () => {
  const variants = ["http://example.com/post/1", "https://WWW.Example.com/post/1/", "https://example.com/post/1/#top", "https://example.com/post/1//"];
  for (const url of variants) {
    const r = one({
      sheet: sheet([srow("Alpha", 10000, 4000)], [sitem("Alpha", { url, cost: 2500 })]),
      requests: [doneReq()],
    });
    assert.equal(r.actual, 4000, url);
    assert.equal(r.notInSheet.count, 0, url);
  }
  // path ต่างกัน / query ต่างกัน = คนละหน้า
  for (const url of ["https://example.com/post/2", "https://example.com/post/1?x=1"]) {
    const r = one({ sheet: sheet([srow("Alpha", 10000, 4000)], [sitem("Alpha", { url })]), requests: [doneReq()] });
    assert.equal(r.notInSheet.count, 1, url);
  }
});

t("URL ไม่ใช้จับคู่เมื่อรายการเป็น planned หรือ published ของอีกโปรเจกต์", () => {
  const planned = one({
    sheet: sheet([srow("Alpha", 10000, 4000)], [sitem("Alpha", { url: DONE_URL, status: "planned" })]),
    requests: [doneReq()],
  });
  assert.equal(planned.notInSheet.count, 1);
  assert.equal(planned.actual, 6500);
  const otherProject = one({
    sheet: sheet([srow("Alpha", 10000, 4000), srow("Beta", 1000, 0)], [sitem("Beta", { url: DONE_URL })]),
    requests: [doneReq()],
  });
  assert.equal(otherProject.notInSheet.count, 1);
  assert.equal(otherProject.actual, 6500);
  // liveUrl ว่าง ไม่จับคู่กับรายการที่ไม่มี URL
  const noUrl = one({ sheet: sheet([srow("Alpha", 10000, 4000)], [sitem("Alpha", { url: "" })]), requests: [doneReq({ liveUrl: "" })] });
  assert.equal(noUrl.notInSheet.count, 1);
});

t("ปิดงานแล้วแต่ไม่อยู่ในชีท: บวก actual (actualPrice ก่อน) และขึ้น notInSheet", () => {
  const r = one({
    sheet: sheet([srow("Alpha", 10000, 4000)]),
    requests: [
      req("r-pub-0001", "p1", "PUBLISHED", 3000, { actualPrice: 2800, liveUrl: "https://a.example/1" }),
      req("r-ver-0001", "p1", "VERIFIED", 700, { liveUrl: "https://a.example/2" }),
      req("r-lost-001", "p1", "LOST", 300),
    ],
  });
  assert.equal(r.actual, 7800);
  assert.equal(r.remaining, 2200);
  assert.deepEqual(r.notInSheet, { count: 3, cost: 3800, requestIds: ["r-pub-0001", "r-ver-0001", "r-lost-001"] });
});

// ───────── ช่วงเวลา ─────────
t("period = all: actualInPeriod และ budgetId เป็น null ทั้งแถวและยอดรวม", () => {
  const out = mergeBudget(input({ budgets: [budget("p1", "2026-12", 5000, { note: "ธค" })], requests: [doneReq()], period: "all" }));
  assert.equal(out.rows[0].actualInPeriod, null);
  assert.equal(out.rows[0].budgetId, null);
  assert.equal(out.totals.actualInPeriod, null);
});

t("period เดือน: actualInPeriod = รายการ published ของเดือน + คำขอที่ยังไม่อยู่ในชีทของเดือนนั้น", () => {
  const items = [
    sitem("Alpha", { date: "2026-12-05", cost: 1000, url: "https://a.example/1" }),
    sitem("Alpha", { date: "2026-12-20", cost: 500, url: "https://a.example/2" }),
    sitem("Alpha", { date: "2026-11-30", cost: 999, url: "https://a.example/3" }), // เดือนอื่น
    sitem("Alpha", { date: "2026-12-10", cost: 777, status: "planned" }),          // planned ไม่นับ
    sitem("Alpha", { date: "2026-12-11", cost: null }),                            // ไม่มีราคา
    sitem("Alpha", { date: null, cost: 123 }),                                     // ไม่มีวันที่
    sitem("Beta", { date: "2026-12-12", cost: 4000 }),                             // โปรเจกต์อื่น
  ];
  const requests = [
    req("r-pub-0001", "p1", "PUBLISHED", 400, { publishedPeriod: "2026-12", budgetPeriod: "2026-10" }),
    req("r-pub-0002", "p1", "PUBLISHED", 100, { publishedPeriod: "", budgetPeriod: "2026-12" }),
    req("r-pub-0003", "p1", "PUBLISHED", 60, { publishedPeriod: "2026-11", budgetPeriod: "2026-12" }), // publishedPeriod ชนะ
    req("r-pub-0004", "p1", "PUBLISHED", 50, { publishedPeriod: "2026-12", liveUrl: "https://a.example/1" }), // อยู่ในชีทแล้ว
  ];
  const out = mergeBudget(input({
    sheet: sheet([srow("Alpha", 10000, 3300), srow("Beta", 8000, 4000)], items),
    budgets: [budget("p1", "2026-12", 6000, { note: "โน้ตธันวา" }), budget("p1", "2026-11", 4000)],
    requests, period: "2026-12",
  }));
  const a = out.rows.find((r) => r.projectId === "p1")!;
  assert.equal(a.actualInPeriod, 1000 + 500 + 400 + 100);
  assert.equal(a.budgetId, "b-p1-2026-12");
  assert.equal(a.note, "โน้ตธันวา");
  const b = out.rows.find((r) => r.projectId === "p2")!;
  assert.equal(b.actualInPeriod, 4000);
  assert.equal(b.budgetId, null);
  assert.equal(b.note, "");
  assert.equal(out.totals.actualInPeriod, 1000 + 500 + 400 + 100 + 4000);
  // เดือนที่ไม่มีแถวงบ
  const none = one({ budgets: [budget("p1", "2026-12", 6000)], period: "2026-10" });
  assert.equal(none.budgetId, null);
  assert.equal(none.actualInPeriod, 0);
});

t("period เดือน และ sheet = null: คำขอปิดงานของเดือนนั้นนับใน actualInPeriod", () => {
  const r = one({
    requests: [
      req("r-pub-0001", "p1", "PUBLISHED", 400, { publishedPeriod: "2026-12" }),
      req("r-pub-0002", "p1", "PUBLISHED", 100, { publishedPeriod: "2026-11" }),
    ],
    period: "2026-12",
  });
  assert.equal(r.actualInPeriod, 400);
  assert.equal(r.actual, 500);
});

// ───────── แถวชีทที่จับคู่ไม่ได้ / โปรเจกต์ที่ไม่รู้จัก ─────────
t("แถวชีทไม่มีลิงก์ หรือลิงก์ไป id ที่ไม่มี = อยู่ใน unlinked (ชื่อ = project, ไม่มีใช้ client, ไม่ซ้ำ) และไม่อยู่ใน rows", () => {
  const links = { [key("Alpha")]: { projectId: "p1" }, [key("Ghost")]: { projectId: "p-missing" } };
  const out = mergeBudget(input({
    sheet: sheet([
      srow("Alpha", 1000, 0),
      srow("Ghost", 500, 0),
      srow("Nolink", 500, 0),
      { key: "nolink2", client: "Client Only", project: "", initial: 1, used: 0 },
      { key: "nolink-dup", client: "x", project: "Nolink", initial: 2, used: 0 },
      { key: "blank", client: " ", project: "", initial: 3, used: 0 },
    ], [], links),
  }));
  assert.deepEqual(out.unlinked, ["Ghost", "Nolink", "Client Only"]);
  assert.deepEqual(out.rows.map((r) => r.projectId), ["p1"]);
});

t("project id ที่มีในงบ/คำขอแต่ไม่มีใน projects ถูกข้าม", () => {
  const out = mergeBudget(input({
    budgets: [budget("ghost", "2026-12", 5000), budget("p1", "2026-12", 100)],
    requests: [req("r-app-0001", "ghost", "APPROVED", 900)],
  }));
  assert.deepEqual(out.rows.map((r) => r.projectId), ["p1"]);
  assert.equal(out.totals.approved, 100);
  assert.equal(out.totals.reserved, 0);
});

// ───────── เรียง / ยอดรวม / periods ─────────
t("rows เรียงตาม projectName, totals = ผลรวมของ rows, periods เฉพาะเดือนที่ approvedAmount > 0 และเรียงแล้ว", () => {
  const projects: MergeProject[] = [{ id: "p3", name: "Zeta", clientName: "" }, P2, P1];
  const out = mergeBudget(input({
    projects,
    budgets: [
      budget("p3", "2026-12", 3000), budget("p1", "2026-12", 1000), budget("p1", "2026-10", 2000), budget("p1", "2026-11", 0),
      budget("p2", "2026-12", 500),
    ],
    requests: [
      req("r-req-0001", "p3", "REQUESTED", 100),
      req("r-app-0001", "p1", "APPROVED", 250),
      req("r-pub-0001", "p2", "PUBLISHED", 800),
      req("r-pub-0002", "p3", "PUBLISHED", 200, { actualPrice: 150 }),
    ],
  }));
  assert.deepEqual(out.rows.map((r) => r.projectName), ["Alpha", "Beta", "Zeta"]);
  const sum = (f: (r: (typeof out.rows)[number]) => number) => out.rows.reduce((a, r) => a + f(r), 0);
  assert.equal(out.totals.approved, sum((r) => r.approved));
  assert.equal(out.totals.pending, sum((r) => r.pending));
  assert.equal(out.totals.reserved, sum((r) => r.reserved));
  assert.equal(out.totals.actual, sum((r) => r.actual));
  assert.deepEqual([out.totals.approved, out.totals.pending, out.totals.reserved, out.totals.actual], [6500, 100, 250, 950]);
  assert.equal(out.totals.remaining, out.totals.approved - out.totals.actual);
  assert.equal(out.totals.available, out.totals.remaining - out.totals.reserved);
  assert.equal(out.totals.overBudget, false);
  assert.deepEqual(out.rows[0].periods, ["2026-10", "2026-12"]); // 2026-11 (0) ถูกตัด
  assert.equal(out.rows[0].clientName, "Alpha Co");
});

t("totals: overBudget ดูจาก available รวม และ notInSheet รวมทุกแถว", () => {
  const out = mergeBudget(input({
    sheet: sheet([srow("Alpha", 1000, 900), srow("Beta", 1000, 0)]),
    requests: [
      req("r-app-0001", "p1", "APPROVED", 500),
      req("r-pub-0001", "p1", "PUBLISHED", 120),
      req("r-pub-0002", "p2", "PUBLISHED", 30),
    ],
  }));
  assert.equal(out.totals.notInSheetCount, 2);
  assert.equal(out.totals.notInSheetCost, 150);
  assert.equal(out.totals.approved, 2000);
  assert.equal(out.totals.actual, 1050);
  assert.equal(out.totals.remaining, 950);
  assert.equal(out.totals.available, 450);
  assert.equal(out.totals.overBudget, false);
  const over = mergeBudget(input({ sheet: sheet([srow("Alpha", 1000, 900)]), requests: [req("r-app-0001", "p1", "APPROVED", 500)] }));
  assert.equal(over.rows[0].overBudget, true);
  assert.equal(over.totals.overBudget, true);
});

// ───────── trackerSheetProblem: ชีทอ่านไม่ครบ = ไม่ใช้ตัวเลขจากชีท ─────────
const X_HEAD = ["Date", "Client", "Project", "Website / Media", "Type", "Cost (THB)", "Anchor Text", "Status", "Note"];
const B_HEAD = ["Client", "Project", "Initial Budget (THB)", "Used Budget (THB)", "Remaining Budget (THB)", "% Budget Used", "Budget Status", "Note"];
const xGrid = (rows: number): Grid => [
  ["Expense Log"], [], [], X_HEAD,
  ...Array.from({ length: rows }, (_, i) => [46058 + i, "Alpha Co", "Alpha", `https://a.example/${i}`, "General", 1000, "", "Published", ""]),
];
const bGrid = (rows: number): Grid => [
  ["Project Budget"], [], [], B_HEAD,
  ...Array.from({ length: rows }, (_, i) => [`Client ${i}`, `Project ${i}`, 1000, 0, 1000, 0, "OK", ""]),
];
const problem = (over: Partial<Parameters<typeof trackerSheetProblem>[0]> = {}) =>
  trackerSheetProblem({ hasExpenseTab: true, budgetGrid: bGrid(3), expenseGrid: xGrid(3), readRows: 6000, ...over });

t("trackerSheetProblem: ชีทปกติ = ไม่มีปัญหา; ไม่มีแท็บงบ (grid ว่าง) ก็ยังใช้ได้", () => {
  assert.equal(problem(), "");
  assert.equal(problem({ budgetGrid: [] }), "");
  assert.equal(problem({ expenseGrid: xGrid(0) }), "");
});

t("trackerSheetProblem: ไม่มีแท็บ Expense Log / แท็บว่าง / หาหัวตารางไม่เจอ = มีปัญหา", () => {
  assert.equal(problem({ hasExpenseTab: false }), "ไม่พบแท็บ Expense Log");
  assert.equal(problem({ expenseGrid: [] }), "แท็บ Expense Log ว่าง ไม่มีหัวตาราง");
  const noHeader = problem({ expenseGrid: [["Expense Log"], ["a", "b", "c"], [1, 2, 3]] });
  assert.ok(noHeader.length > 0);
  assert.notEqual(noHeader, "แท็บ Expense Log ว่าง ไม่มีหัวตาราง");
});

t("trackerSheetProblem: จำนวนแถวที่อ่านได้ชนเพดาน = อ่านไม่ครบ ไม่ใช้ตัวเลขจากชีท", () => {
  // xGrid(n) มี n + 4 แถว
  assert.equal(problem({ expenseGrid: xGrid(5), readRows: 10 }), "");
  assert.equal(problem({ expenseGrid: xGrid(6), readRows: 10 }), "แท็บ Expense Log ยาวเกินที่ระบบอ่านได้ อ่านได้ไม่ครบทุกแถว");
  assert.equal(problem({ expenseGrid: xGrid(20), readRows: 10 }), "แท็บ Expense Log ยาวเกินที่ระบบอ่านได้ อ่านได้ไม่ครบทุกแถว");
  assert.equal(problem({ expenseGrid: xGrid(2), budgetGrid: bGrid(5), readRows: 10 }), "");
  assert.equal(problem({ expenseGrid: xGrid(2), budgetGrid: bGrid(6), readRows: 10 }), "แท็บงบยาวเกินที่ระบบอ่านได้ อ่านได้ไม่ครบทุกแถว");
});

t("trackerSheetProblem: แท็บงบหาหัวตารางไม่เจอ = มีปัญหา (ปัญหาของ Expense Log รายงานก่อน)", () => {
  const bad = problem({ budgetGrid: [["Project Budget"], ["x", "y"], [1, 2]] });
  assert.ok(bad.length > 0);
  assert.ok(!bad.includes("Expense Log"), bad);
  assert.equal(problem({ hasExpenseTab: false, budgetGrid: [["Project Budget"], ["x", "y"]] }), "ไม่พบแท็บ Expense Log");
});

// ───────── ด่านเช็คงบตอนอนุมัติ (ทั้งโปรเจกต์) ─────────
const check = (over: Partial<Parameters<typeof approveBudgetCheck>[0]> = {}) =>
  approveBudgetCheck({ project: P1, budgets: [], requests: [], candidate: { id: "c", quotedPrice: 1000 }, sheet: null, inSheetIds: new Set<string>(), ...over });

t("approve check: sheet Initial Budget minus sheet actual minus reserved minus candidate", () => {
  const r = check({
    sheet: sheet([srow("Alpha", 10000, 6000)]),
    requests: [req("r1", "p1", "APPROVED", 2000), req("r2", "p1", "REQUESTED", 9999), req("x", "p2", "APPROVED", 50000)],
    candidate: { id: "c", quotedPrice: 1500 },
  });
  assert.equal(r.approved, 10000);
  assert.equal(r.approvedSource, "sheet");
  assert.equal(r.actual, 6000);
  assert.equal(r.reserved, 3500);
  assert.equal(r.remaining, 500);
  assert.equal(r.overBudget, false);
  assert.equal(r.hasBudget, true);
  assert.equal(r.sheetRead, true);
});

t("approve check: ignores which month the budget sits in (whole project)", () => {
  const r = check({
    budgets: [budget("p1", "2026-10", 3000), budget("p1", "2026-11", 3000), budget("p2", "2026-12", 99999)],
    requests: [req("d1", "p1", "PUBLISHED", 2000, { actualPrice: 1800, budgetPeriod: "2026-10" })],
    candidate: { id: "c", quotedPrice: 4000 },
  });
  assert.equal(r.approved, 6000);
  assert.equal(r.approvedSource, "marsos");
  assert.equal(r.actual, 1800);
  assert.equal(r.reserved, 4000);
  assert.equal(r.remaining, 200);
  assert.equal(r.overBudget, false);
  assert.equal(r.sheetRead, false);
});

t("approve check: over budget when candidate pushes below zero", () => {
  const r = check({ sheet: sheet([srow("Alpha", 5000, 4500)]), candidate: { id: "c", quotedPrice: 600 } });
  assert.equal(r.remaining, -100);
  assert.equal(r.overBudget, true);
});

t("approve check: candidate already in list as REQUESTED is counted once as reserved", () => {
  const r = check({
    sheet: sheet([srow("Alpha", 5000, 0)]),
    requests: [req("c", "p1", "REQUESTED", 700)],
    candidate: { id: "c", quotedPrice: 700 },
  });
  assert.equal(r.reserved, 700);
  assert.equal(r.remaining, 4300);
});

t("approve check: done request already in sheet (marker / memory) not counted twice", () => {
  const r = check({
    sheet: sheet([srow("Alpha", 5000, 1000)], [sitem("Alpha", { cost: 1000, note: expenseMarker("req-done1111") })]),
    requests: [req("req-done1111", "p1", "PUBLISHED", 1000), req("d2", "p1", "PUBLISHED", 300)],
    inSheetIds: new Set(["d2"]),
    candidate: { id: "c", quotedPrice: 100 },
  });
  assert.equal(r.actual, 1000);
  assert.equal(r.remaining, 3900);
});

t("approve check: done request not in sheet counts as actual", () => {
  const r = check({
    sheet: sheet([srow("Alpha", 5000, 1000)]),
    requests: [req("d1", "p1", "VERIFIED", 1200, { actualPrice: 800 })],
    candidate: { id: "c", quotedPrice: 100 },
  });
  assert.equal(r.actual, 1800);
  assert.equal(r.remaining, 3100);
});

t("approve check: no budget anywhere = hasBudget false and over budget", () => {
  const r = check({ candidate: { id: "c", quotedPrice: 10 } });
  assert.equal(r.hasBudget, false);
  assert.equal(r.approved, 0);
  assert.equal(r.overBudget, true);
});

t("approve check: sheet row with empty Initial Budget falls back to MarsOS budget", () => {
  const r = check({
    sheet: sheet([srow("Alpha", null, 2000)]),
    budgets: [budget("p1", "2026-12", 5000)],
    candidate: { id: "c", quotedPrice: 1000 },
  });
  assert.equal(r.approvedSource, "marsos");
  assert.equal(r.approved, 5000);
  assert.equal(r.actual, 2000);
  assert.equal(r.remaining, 2000);
  assert.equal(r.hasBudget, true);
});

t("approve check: equals Budget tab available after counting candidate", () => {
  const base = {
    sheet: sheet([srow("Alpha", 20000, 3000)], [sitem("Alpha", { cost: 3000, url: "https://a.example.com/x", date: "2026-11-02" })]),
    budgets: [budget("p1", "2026-12", 1)],
    requests: [req("r1", "p1", "IN_PROGRESS", 2500), req("d1", "p1", "LOST", 900), req("d2", "p1", "PUBLISHED", 400, { liveUrl: "https://a.example.com/x" })],
  };
  const tab = one({ ...base, requests: [...base.requests, req("c", "p1", "APPROVED", 1234)] });
  const r = check({ ...base, candidate: { id: "c", quotedPrice: 1234 } });
  assert.equal(r.remaining, tab.available);
  assert.equal(r.actual, tab.actual);
  assert.equal(r.reserved, tab.reserved);
});

console.log(`\n${n} tests passed`);
