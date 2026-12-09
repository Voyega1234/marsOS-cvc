/**
 * Run: npx tsx src/lib/backlink-management/expense-log-write.test.ts
 */
import assert from "node:assert/strict";
import {
  expenseFingerprint, planExpenseAppend, planExpenseClear, planExpenseCostUpdate,
  type ExpenseCellOptions, type ExpenseRequestRef,
} from "./expense-log-write";
import { expenseMarker, markerFingerprint, markerRequestId, normName, urlKey, type Grid } from "./sheet-import";

let n = 0;
function t(name: string, fn: () => void) { fn(); n++; console.log("ok -", name); }

const TAB = "Expense Log";
const HEADER = ["Date", "Client", "Project", "Website / Media", "Type", "Cost (THB)", "Anchor Text", "Status", "Note"];
// คอลัมน์: A Date, B Client, C Project, D Website, E Type, F Cost, G Anchor, H Status, I Note
const COL = { date: "A", client: "B", project: "C", site: "D", type: "E", cost: "F", anchor: "G", status: "H", note: "I" };

const RID = "req-abcdef12";
const URL1 = "https://news.example.com/a/1";

const request = (over: Partial<ExpenseRequestRef> = {}): ExpenseRequestRef => ({
  id: RID, liveUrl: URL1, cost: 2500, anchorText: "จัดฟัน", publishedDay: "2026-12-09", ...over,
});
const project = { name: "Acme", clientName: "Acme Co" };
const isAcme = (key: string) => key === normName("Acme");

/** แท็บแบบของจริง: หัวตารางแถว 4, ข้อมูลเริ่มแถว 5 */
function tab(data: unknown[][]): { values: Grid; formulas: Grid } {
  const values: unknown[][] = [["Expense Log"], [], [], HEADER, ...data];
  // formulas เติมแถวว่างต่อท้าย เพื่อให้เทสแก้สูตรของแถวเป้าหมาย (แถวที่ยังไม่มีข้อมูล) ได้
  const formulas = values.map((r) => r.slice());
  for (let i = 0; i < 5; i++) formulas.push([]);
  return { values: values as Grid, formulas: formulas as Grid };
}
const ROW_OTHER = [46058, "Beta", "Beta", "https://b.example/1", "General", 1500, "", "Published", ""];
const ROW_ACME = [46100, "Acme Co", "Acme", "https://old.example/x", "General", 2000, "a", "Published", ""];

function append(data: unknown[][], over: Record<string, unknown> = {}, edit?: (g: { values: Grid; formulas: Grid }) => void) {
  const g = tab(data);
  edit?.(g);
  return planExpenseAppend({
    tabTitle: TAB, ...g, rowCount: 1000, request: request(), project, isProjectKey: isAcme,
    ...over,
  } as Parameters<typeof planExpenseAppend>[0]);
}
const cellOf = (plan: { updates: { range: string; values: (string | number)[][] }[] }, col: string) =>
  plan.updates.find((u) => new RegExp(`!${col}\\d+$`).test(u.range));
const valueOf = (plan: { updates: { range: string; values: (string | number)[][] }[] }, col: string) => cellOf(plan, col)?.values[0][0];

/** แถวที่ระบบเขียน (ตรงกับ request()) ตามแถวที่ planExpenseAppend ลง */
const WRITTEN = ["2026-12-09", "Acme Co", "Acme", URL1, "General", 2500, "จัดฟัน", "Published", expenseMarker(RID)];

// ───────── Append: ตำแหน่งและเครื่องหมาย ─────────
t("append: ลงแถวใต้แถวสุดท้ายที่มีข้อมูล ทุกช่องอยู่ในแถวใหม่เท่านั้น", () => {
  const plan = append([ROW_OTHER, ROW_ACME]);
  assert.equal(plan.action, "append");
  assert.equal(plan.row, 7);
  assert.equal(plan.warning, "");
  assert.ok(plan.updates.length > 0);
  for (const u of plan.updates) {
    assert.ok(u.range.startsWith("'Expense Log'!"), u.range);
    assert.ok(/!\w+7$/.test(u.range), `${u.range} must be in row 7`);
    assert.equal(u.mode, "RAW");
  }
  assert.ok(plan.dateUpdate && /!A7$/.test(plan.dateUpdate.range));
  assert.equal(new Set(plan.updates.map((u) => u.range)).size, plan.updates.length);
});

t("append: ช่องว่างกลางตารางไม่ถูกใช้ซ้ำ (ลงใต้แถวสุดท้ายที่มีข้อมูล)", () => {
  const plan = append([ROW_OTHER, [], ROW_ACME]);
  assert.equal(plan.row, 8);
});

t("append: ช่อง Note มีเครื่องหมาย [MarsOS id #ลายนิ้วมือ] และอ่านกลับได้", () => {
  const plan = append([ROW_OTHER]);
  const note = String(valueOf(plan, COL.note));
  assert.match(note, /^\[MarsOS req-abcdef12 #[0-9a-z]{7}\]$/);
  assert.equal(markerRequestId(note), RID);
  const fp = markerFingerprint(note);
  assert.equal(fp.length, 7);
  assert.equal(note, expenseMarker(RID, fp));
  // ลายนิ้วมือ = ค่าที่เขียนจริงในแถว (วันที่ไม่รวม)
  assert.equal(fp, expenseFingerprint({
    client: "Acme Co", project: "Acme", site: URL1, type: "General", cost: "2500", anchor: "จัดฟัน", status: "Published",
  }));
  assert.equal(String(valueOf(append([ROW_OTHER], { request: request({ publishedDay: "2026-01-01" }) }), COL.note)), note);
  // ค่าที่เขียนต่างกัน = ลายนิ้วมือต่างกัน
  assert.notEqual(String(valueOf(append([ROW_OTHER], { request: request({ cost: 2600 }) }), COL.note)), note);
  assert.notEqual(String(valueOf(append([ROW_OTHER], { request: request({ anchorText: "" }) }), COL.note)), note);
});

t("append: ค่าที่เขียนครบ (Website, Cost, Status) และวันที่แยกเป็น dateUpdate ไม่อยู่ใน updates", () => {
  const plan = append([ROW_OTHER, ROW_ACME]);
  assert.equal(valueOf(plan, COL.site), URL1);
  assert.equal(valueOf(plan, COL.cost), 2500);
  assert.equal(valueOf(plan, COL.status), "Published");
  assert.equal(valueOf(plan, COL.anchor), "จัดฟัน");
  assert.equal(valueOf(plan, COL.date), undefined);
  assert.deepEqual(plan.dateUpdate, { range: "'Expense Log'!A7", values: [["2026-12-09"]], mode: "USER_ENTERED" });
  assert.equal(append([ROW_OTHER], { request: request({ publishedDay: "" }) }).dateUpdate, null);
  assert.equal(append([ROW_OTHER], { request: request({ publishedDay: "9/12/2026" }) }).dateUpdate, null);
});

// ───────── Append: มีแถวอยู่แล้ว ─────────
t("exists by marker: เจอเครื่องหมายของคำขอนี้ = exists, ไม่เขียนอะไร", () => {
  const plan = append([ROW_OTHER, ROW_ACME, [...WRITTEN]]);
  assert.equal(plan.action, "exists");
  assert.equal(plan.existsBy, "marker");
  assert.equal(plan.row, 7);
  assert.deepEqual(plan.updates, []);
  assert.equal(plan.dateUpdate, null);
  // เครื่องหมายของคำขออื่นไม่นับ
  const other = [...WRITTEN]; other[8] = expenseMarker("req-zzzz9999"); other[3] = "https://different.example/z";
  assert.equal(append([ROW_OTHER, other]).action, "append");
});

t("exists by url: แถว Published ของโปรเจกต์เดียวกันที่ URL ตรง (ต่าง http/www//) = exists, ไม่เขียนอะไร", () => {
  for (const site of ["http://www.news.example.com/a/1/", "https://NEWS.example.com/a/1", "https://news.example.com/a/1#x"]) {
    assert.equal(urlKey(site), urlKey(URL1), site);
    const plan = append([ROW_OTHER, [46100, "Acme Co", "Acme", site, "General", 2000, "", "Published", ""]]);
    assert.equal(plan.action, "exists", site);
    assert.equal(plan.existsBy, "url");
    assert.equal(plan.row, 6);
    assert.deepEqual(plan.updates, []);
  }
});

t("exists by url ไม่ใช้เมื่อแถวเป็น Planned หรือเป็นโปรเจกต์อื่น", () => {
  const planned = append([[46100, "Acme Co", "Acme", URL1, "General", 2000, "", "Planned", ""]]);
  assert.equal(planned.action, "append");
  const other = append([[46100, "Beta", "Beta", URL1, "General", 2000, "", "Published", ""]]);
  assert.equal(other.action, "append");
});

// ───────── Append: สูตร ─────────
t("สูตรในช่องสำคัญของแถวเป้าหมาย (Website / Cost / Status / Note / Project) = none + warning, ไม่เขียนอะไร", () => {
  for (const col of ["site", "cost", "status", "note", "project"] as const) {
    const idx = "ABCDEFGHI".indexOf(COL[col]);
    const plan = append([ROW_OTHER, ROW_ACME], {}, (g) => { g.formulas[6][idx] = "=ARRAY_CONSTRAIN(X1,1,1)"; });
    assert.equal(plan.action, "none", col);
    assert.ok(plan.warning.length > 0, col);
    assert.deepEqual(plan.updates, [], col);
    assert.equal(plan.dateUpdate, null, col);
  }
});

t("ARRAYFORMULA ที่ไหนสักช่องของคอลัมน์สำคัญ = ไม่ลงแถว (ไม่เขียนทับสูตรทั้งคอลัมน์)", () => {
  const plan = append([ROW_OTHER], {}, (g) => { g.formulas[4][5] = "=ARRAYFORMULA(IF(D5:D<>\"\",1,))"; });
  assert.equal(plan.action, "none");
  assert.ok(plan.warning.includes("Cost"));
  assert.deepEqual(plan.updates, []);
});

t("สูตรในช่องที่ไม่สำคัญ (Date / Client / Type / Anchor) = ข้ามช่องนั้น ที่เหลือยังเขียน", () => {
  const plan = append([ROW_OTHER, ROW_ACME], {}, (g) => {
    for (const col of ["date", "client", "type", "anchor"] as const) g.formulas[6][ "ABCDEFGHI".indexOf(COL[col])] = "=B6";
  });
  assert.equal(plan.action, "append");
  assert.equal(plan.row, 7);
  for (const col of ["client", "type", "anchor", "date"] as const) assert.equal(cellOf(plan, COL[col]), undefined, col);
  assert.equal(plan.dateUpdate, null);
  assert.equal(plan.typeValue, "");
  assert.deepEqual(plan.updates.map((u) => u.range.split("!")[1]).sort(), ["C7", "D7", "F7", "H7", "I7"]);
});

// ───────── Append: ปฏิเสธ ─────────
t("แถวสุดท้ายเป็นแถวรวม (Total / รวม) = none + warning", () => {
  for (const label of ["Total", "รวม"]) {
    const plan = append([ROW_OTHER, ROW_ACME, ["", label, "", "", "", 3500, "", "", ""]]);
    assert.equal(plan.action, "none", label);
    assert.ok(plan.warning.length > 0);
    assert.deepEqual(plan.updates, []);
  }
});

t("แถวเป้าหมายเกินจำนวนแถวของแท็บ = none + warning", () => {
  const plan = append([ROW_OTHER, ROW_ACME], { rowCount: 6 });
  assert.equal(plan.action, "none");
  assert.ok(plan.warning.includes("6"));
  assert.deepEqual(plan.updates, []);
  assert.equal(append([ROW_OTHER, ROW_ACME], { rowCount: 7 }).action, "append");
});

t("ปฏิเสธเมื่อ: ไม่มีหัวตาราง, URL ไม่ใช่ http(s), ราคาติดลบ, จับคู่ชื่อกับโปรเจกต์ไม่ได้", () => {
  const noHeader = planExpenseAppend({
    tabTitle: TAB, values: [["a", "b"]], formulas: [["a", "b"]], rowCount: 100, request: request(), project, isProjectKey: isAcme,
  });
  assert.equal(noHeader.action, "none");
  assert.ok(noHeader.warning.length > 0);
  for (const over of [{ liveUrl: "ftp://x.example/a" }, { liveUrl: "javascript:alert(1)" }, { liveUrl: "" }, { cost: -1 }, { cost: Number.NaN }]) {
    const plan = append([ROW_OTHER], { request: request(over) });
    assert.equal(plan.action, "none", JSON.stringify(over));
    assert.deepEqual(plan.updates, []);
  }
  const unmatched = append([ROW_OTHER], { isProjectKey: () => false });
  assert.equal(unmatched.action, "none");
  assert.deepEqual(unmatched.updates, []);
});

// ───────── Append: Client / Project / dropdown ─────────
t("Client / Project = คู่ที่พบบ่อยที่สุดของโปรเจกต์ในชีท", () => {
  const plan = append([
    [46100, "Acme Co", "Acme", "https://o.example/1", "General", 1, "", "Published", ""],
    [46101, "Acme Co", "Acme", "https://o.example/2", "General", 1, "", "Published", ""],
    [46102, "ACME", "ACME.", "https://o.example/3", "General", 1, "", "Published", ""],
    ROW_OTHER,
  ]);
  assert.equal(plan.action, "append");
  assert.equal(valueOf(plan, COL.client), "Acme Co");
  assert.equal(valueOf(plan, COL.project), "Acme");
});

t("ไม่มีแถวของโปรเจกต์ในชีท: Client = clientName || name, Project = name", () => {
  const withClient = append([ROW_OTHER]);
  assert.equal(valueOf(withClient, COL.client), "Acme Co");
  assert.equal(valueOf(withClient, COL.project), "Acme");
  const noClient = append([ROW_OTHER], { project: { name: "Acme", clientName: "" } });
  assert.equal(valueOf(noClient, COL.client), "Acme");
  assert.equal(valueOf(noClient, COL.project), "Acme");
});

t("ค่าที่ไม่อยู่ใน dropdown ยังเขียน แต่คืน warning; ค่าที่ตรงแบบไม่สนตัวพิมพ์ใช้ตัวสะกดของ dropdown", () => {
  const options: ExpenseCellOptions = {
    client: { options: ["Someone Else"], strict: true },
    project: { options: ["ACME"], strict: true },
  };
  const plan = append([ROW_OTHER], { options });
  assert.equal(plan.action, "append");
  assert.equal(valueOf(plan, COL.client), "Acme Co");
  assert.ok(plan.warning.includes("Acme Co"));
  assert.ok(plan.warning.includes("Client"));
  assert.equal(valueOf(plan, COL.project), "ACME");
  assert.ok(!plan.warning.includes("Project"));
});

// ───────── Append: Type / Status / Anchor ─────────
t("Type = ตัวสะกดของชีทที่ระดับตรงกับราคา (General < 8,000 ≤ High Authority)", () => {
  const rows = [
    [46100, "Acme Co", "Acme", "https://o.example/1", "General", 1, "", "Published", ""],
    [46101, "Acme Co", "Acme", "https://o.example/2", "gen", 1, "", "Published", ""],
    [46102, "Acme Co", "Acme", "https://o.example/3", "gen", 1, "", "Published", ""],
    [46103, "Acme Co", "Acme", "https://o.example/4", "High Authority", 1, "", "Published", ""],
    [46104, "Acme Co", "Acme", "https://o.example/5", "Directory", 1, "", "Published", ""],
  ];
  const general = append(rows);
  assert.equal(general.typeValue, "gen");
  assert.equal(valueOf(general, COL.type), "gen");
  const high = append(rows, { request: request({ cost: 9000 }) });
  assert.equal(high.typeValue, "High Authority");
  assert.equal(valueOf(high, COL.type), "High Authority");
  // ไม่มีตัวสะกดที่ตรงระดับ = ไม่เขียน Type
  const none = append([ROW_OTHER].map((r) => [...r.slice(0, 4), "Directory", ...r.slice(5)]), { request: request() });
  assert.equal(none.typeValue, "");
  assert.equal(cellOf(none, COL.type), undefined);
  // ไม่มีรายการใน dropdown ที่ตรงกับระดับ = ใช้ตัวเลือกของ dropdown
  const fromList = append([ROW_OTHER], { options: { type: { options: ["Directory", "High Authority", "General"], strict: true } } });
  assert.equal(fromList.typeValue, "General");
});

t("Status = ตัวสะกด Published ที่พบมากที่สุดในชีท, ไม่มี = Published; dropdown ไม่มีตัวเลือก published = none", () => {
  assert.equal(valueOf(append([]), COL.status), "Published");
  const live = append([
    [46100, "Beta", "Beta", "https://o.example/1", "General", 1, "", "Published", ""],
    [46101, "Beta", "Beta", "https://o.example/2", "General", 1, "", "Live", ""],
    [46102, "Beta", "Beta", "https://o.example/3", "General", 1, "", "Live", ""],
    [46103, "Beta", "Beta", "https://o.example/4", "General", 1, "", "Planned", ""],
  ]);
  assert.equal(valueOf(live, COL.status), "Live");
  const noPublished = append([ROW_OTHER], { options: { status: { options: ["Planned", "Cancelled"], strict: true } } });
  assert.equal(noPublished.action, "none");
  assert.deepEqual(noPublished.updates, []);
  const spelled = append([ROW_OTHER], { options: { status: { options: ["Planned", "published"], strict: true } } });
  assert.equal(valueOf(spelled, COL.status), "published");
});

t("Anchor ตัดที่ 300 ตัวอักษร, ว่าง = ไม่เขียนช่อง Anchor", () => {
  const long = append([ROW_OTHER], { request: request({ anchorText: "x".repeat(400) }) });
  assert.equal(String(valueOf(long, COL.anchor)).length, 300);
  const empty = append([ROW_OTHER], { request: request({ anchorText: "  " }) });
  assert.equal(cellOf(empty, COL.anchor), undefined);
});

t("optionCells ชี้ช่องของแถวใหม่ (ไม่มีชื่อแท็บ) เพื่ออ่าน dropdown", () => {
  const plan = append([ROW_OTHER, ROW_ACME]);
  assert.deepEqual(plan.optionCells, { type: "E7", status: "H7", client: "B7", project: "C7" });
});

// ───────── Clear ─────────
function clearPlan(data: unknown[][], over: Record<string, unknown> = {}, edit?: (g: { values: Grid; formulas: Grid }) => void) {
  const g = tab(data);
  edit?.(g);
  return planExpenseClear({ tabTitle: TAB, ...g, request: request(), isProjectKey: isAcme, ...over } as Parameters<typeof planExpenseClear>[0]);
}
const WRITTEN_ROW = 6; // แถว WRITTEN เมื่อมี ROW_OTHER ข้างบน

t("clear: แถวเดียวที่มีเครื่องหมาย และทุกช่องยังเป็นค่าที่ระบบเขียน = ล้างเฉพาะช่องของแถวนั้น", () => {
  const plan = clearPlan([ROW_OTHER, [...WRITTEN], ROW_ACME]);
  assert.equal(plan.action, "clear");
  assert.equal(plan.warning, "");
  assert.equal(plan.row, WRITTEN_ROW);
  assert.deepEqual(plan.updates.map((u) => u.range.split("!")[1]).sort(), ["A6", "B6", "C6", "D6", "E6", "F6", "G6", "H6", "I6"]);
  for (const u of plan.updates) {
    assert.deepEqual(u.values, [[""]]);
    assert.equal(u.mode, "RAW");
  }
});

t("clear: ช่องที่ว่างอยู่แล้ว (Anchor ว่าง) ไม่ต้องเขียนซ้ำ และ Date/Type ว่างถือว่ายังเป็นค่าเดิม", () => {
  const row = [...WRITTEN]; row[0] = ""; row[4] = ""; row[6] = "";
  const plan = clearPlan([ROW_OTHER, row], { request: request({ anchorText: "" }) });
  assert.equal(plan.action, "clear");
  assert.deepEqual(plan.updates.map((u) => u.range.split("!")[1]).sort(), ["B6", "C6", "D6", "F6", "H6", "I6"]);
});

t("clear: ช่องใดถูกแก้ = ไม่แตะอะไรเลย + warning", () => {
  const edits: [string, (r: unknown[]) => void][] = [
    ["cost", (r) => { r[5] = 2600; }],
    ["site", (r) => { r[3] = "https://changed.example/z"; }],
    ["status", (r) => { r[7] = "Cancelled"; }],
    ["note", (r) => { r[8] = `${expenseMarker(RID)} แก้ไขแล้ว`; }],
    ["project", (r) => { r[1] = "Beta"; r[2] = "Beta"; }],
    ["anchor", (r) => { r[6] = "คำอื่น"; }],
    ["date", (r) => { r[0] = "2026-11-01"; }],
    ["type", (r) => { r[4] = "High Authority"; }],
  ];
  for (const [name, edit] of edits) {
    const row = [...WRITTEN];
    edit(row);
    const plan = clearPlan([ROW_OTHER, row]);
    assert.equal(plan.action, "none", name);
    assert.deepEqual(plan.updates, [], name);
    assert.ok(plan.warning.length > 0, name);
  }
});

t("clear: ช่องเป็นสูตร = ไม่ล้าง + warning", () => {
  const plan = clearPlan([ROW_OTHER, [...WRITTEN]], {}, (g) => { g.formulas[5][5] = "=SUM(1,2)"; });
  assert.equal(plan.action, "none");
  assert.deepEqual(plan.updates, []);
  assert.ok(plan.warning.length > 0);
});

t("clear: ไม่มีแถวที่มีเครื่องหมาย = ไม่เขียนอะไร; มี 2 แถว = ไม่เขียนอะไร + warning", () => {
  const zero = clearPlan([ROW_OTHER, ROW_ACME]);
  assert.equal(zero.action, "none");
  assert.deepEqual(zero.updates, []);
  // เครื่องหมายของคำขออื่นไม่นับ
  const otherId = [...WRITTEN]; otherId[8] = expenseMarker("req-zzzz9999");
  const different = clearPlan([ROW_OTHER, otherId]);
  assert.equal(different.action, "none");
  assert.deepEqual(different.updates, []);
  const two = clearPlan([ROW_OTHER, [...WRITTEN], [...WRITTEN]]);
  assert.equal(two.action, "none");
  assert.deepEqual(two.updates, []);
  assert.ok(two.warning.length > 0);
  assert.ok(two.warning.includes("6, 7"));
});

// ───────── Cost update ─────────
function costPlan(data: unknown[][], over: Record<string, unknown> = {}, edit?: (g: { values: Grid; formulas: Grid }) => void) {
  const g = tab(data);
  edit?.(g);
  return planExpenseCostUpdate({ tabTitle: TAB, ...g, requestId: RID, oldCost: 2500, newCost: 3000, ...over } as Parameters<typeof planExpenseCostUpdate>[0]);
}

t("cost update: ช่อง Cost ยังเท่าราคาเดิม = เขียนราคาใหม่ช่องเดียว", () => {
  const plan = costPlan([ROW_OTHER, [...WRITTEN]]);
  assert.equal(plan.action, "update");
  assert.equal(plan.row, 6);
  assert.equal(plan.warning, "");
  assert.deepEqual(plan.updates, [{ range: "'Expense Log'!F6", values: [[3000]], mode: "RAW" }]);
  // ราคาในชีทเป็นข้อความที่อ่านเป็นตัวเลขเท่ากัน
  const text = [...WRITTEN]; text[5] = "2,500";
  assert.equal(costPlan([ROW_OTHER, text]).action, "update");
});

t("cost update: ราคาในชีทถูกแก้ไปแล้ว = ไม่เขียน + warning", () => {
  const row = [...WRITTEN]; row[5] = 2700;
  const plan = costPlan([ROW_OTHER, row]);
  assert.equal(plan.action, "none");
  assert.deepEqual(plan.updates, []);
  assert.ok(plan.warning.length > 0);
});

t("cost update: ช่อง Cost เป็นสูตร (หรือ ARRAYFORMULA ในคอลัมน์) = ไม่เขียน + warning", () => {
  const f = costPlan([ROW_OTHER, [...WRITTEN]], {}, (g) => { g.formulas[5][5] = "=2500"; });
  assert.equal(f.action, "none");
  assert.deepEqual(f.updates, []);
  assert.ok(f.warning.length > 0);
  const arr = costPlan([ROW_OTHER, [...WRITTEN]], {}, (g) => { g.formulas[3][5] = "=ARRAYFORMULA(X:X)"; });
  assert.equal(arr.action, "none");
  assert.deepEqual(arr.updates, []);
  assert.ok(arr.warning.length > 0);
});

t("cost update: ไม่มีแถวที่มีเครื่องหมาย / ราคาใหม่เท่าเดิม = ไม่เขียน; เครื่องหมาย 2 แถว = ไม่เขียน + warning", () => {
  const noRow = costPlan([ROW_OTHER, ROW_ACME]);
  assert.equal(noRow.action, "none");
  assert.deepEqual(noRow.updates, []);
  const same = costPlan([ROW_OTHER, [...WRITTEN]], { newCost: 2500 });
  assert.equal(same.action, "none");
  assert.deepEqual(same.updates, []);
  const two = costPlan([ROW_OTHER, [...WRITTEN], [...WRITTEN]]);
  assert.equal(two.action, "none");
  assert.deepEqual(two.updates, []);
  assert.ok(two.warning.length > 0);
  const neg = costPlan([ROW_OTHER, [...WRITTEN]], { newCost: -5 });
  assert.equal(neg.action, "none");
  assert.deepEqual(neg.updates, []);
});

// ───────── สูตรกระจายผล (FILTER / QUERY / ...) ─────────
t("spill: สูตรกระจายผลในคอลัมน์เดียวกัน ใต้หัวตาราง เหนือแถวเป้าหมาย = ไม่ลงแถว", () => {
  const plan = append([ROW_OTHER, ROW_ACME], {}, (g) => { g.formulas[4][5] = "=FILTER(X5:X, X5:X<>\"\")"; });
  assert.equal(plan.action, "none");
  assert.ok(plan.warning.includes("Cost"), plan.warning);
  assert.deepEqual(plan.updates, []);
  assert.equal(plan.dateUpdate, null);
  // สูตรธรรมดา (ให้ผลช่องเดียว) ในคอลัมน์เดียวกัน = ลงได้
  assert.equal(append([ROW_OTHER, ROW_ACME], {}, (g) => { g.formulas[4][5] = "=B5*2"; }).action, "append");
});

t("spill: สูตรกระจายผลหลายคอลัมน์ทางซ้าย = คอลัมน์ทางขวาทั้งหมดเขียนไม่ได้", () => {
  for (const f of ["=QUERY(Data!A:I, \"select *\")", "={Data!A5:I}", "=FILTER(Data!A5:I, Data!A5:A<>\"\")", "=IMPORTRANGE(\"x\", \"A:I\")"]) {
    const plan = append([ROW_OTHER, ROW_ACME], {}, (g) => { g.formulas[4][0] = f; });
    assert.equal(plan.action, "none", f);
    assert.ok(plan.warning.includes("Website") && plan.warning.includes("Cost") && plan.warning.includes("Note"), `${f}: ${plan.warning}`);
    assert.deepEqual(plan.updates, [], f);
  }
  // สูตรแบบเดียวกันในแถวเป้าหมายเอง (คอลัมน์ซ้ายสุด) ก็กระจายมาทับช่องทางขวา
  const onTarget = append([ROW_OTHER, ROW_ACME], {}, (g) => { g.formulas[6][0] = "=QUERY(Data!A:I, \"select *\")"; });
  assert.equal(onTarget.action, "none");
});

t("spill: สูตรเหนือหัวตาราง (ช่องสรุปยอด) และสูตรนอกตารางทางขวา ไม่กันการลงแถว", () => {
  const above = append([ROW_OTHER, ROW_ACME], {}, (g) => {
    g.formulas[1][5] = "=SUM(FILTER(F5:F, C5:C=\"Acme\"))";
    g.formulas[1][0] = "=QUERY(A5:I, \"select count(A)\")";
  });
  assert.equal(above.action, "append");
  assert.equal(above.row, 7);
  const right = append([ROW_OTHER, ROW_ACME], {}, (g) => {
    g.formulas[4][10] = "=FILTER(X5:X, X5:X<>\"\")";
    g.formulas[4][11] = "=QUERY(A5:I, \"select A, B\")";
  });
  assert.equal(right.action, "append");
  assert.equal(right.row, 7);
});

// ───────── ลายนิ้วมือ: ลบคำขอ ─────────
/** แถวที่ระบบเขียนแบบใหม่ (Note มีลายนิ้วมือ) — ค่าตรงกับ request() */
const FP_NOTE = String(valueOf(append([ROW_OTHER]), COL.note));
const WRITTEN_FP = ["2026-12-09", "Acme Co", "Acme", URL1, "General", 2500, "จัดฟัน", "Published", FP_NOTE];

t("clear (ลายนิ้วมือ): แถวยังเป็นค่าที่ระบบเขียนทั้งแถว = ล้างทุกช่องของแถวนั้น", () => {
  const plan = clearPlan([ROW_OTHER, [...WRITTEN_FP], ROW_ACME]);
  assert.equal(plan.action, "clear");
  assert.equal(plan.warning, "");
  assert.equal(plan.row, WRITTEN_ROW);
  assert.deepEqual(plan.updates.map((u) => u.range.split("!")[1]).sort(), ["A6", "B6", "C6", "D6", "E6", "F6", "G6", "H6", "I6"]);
  for (const u of plan.updates) { assert.deepEqual(u.values, [[""]]); assert.equal(u.mode, "RAW"); }
  // วันที่ว่าง (เขียนวันที่ไม่สำเร็จ) และราคาเป็นข้อความที่อ่านเป็นเลขเท่ากัน = ยังล้างได้
  const noDate = [...WRITTEN_FP]; noDate[0] = ""; noDate[5] = "2,500";
  assert.equal(clearPlan([ROW_OTHER, noDate]).action, "clear");
});

t("clear (ลายนิ้วมือ): ช่องใดถูกแก้ หรือช่องที่ระบบเว้นว่างถูกเติม = ไม่แตะอะไรเลย + warning", () => {
  const edits: [string, (r: unknown[]) => void][] = [
    ["cost", (r) => { r[5] = 2600; }],
    ["site", (r) => { r[3] = "https://changed.example/z"; }],
    ["site http", (r) => { r[3] = "http://news.example.com/a/1"; }],
    ["status", (r) => { r[7] = "Cancelled"; }],
    ["note", (r) => { r[8] = `${FP_NOTE} แก้ไขแล้ว`; }],
    ["client", (r) => { r[1] = "Acme Company"; }],
    ["project", (r) => { r[2] = "ACME"; }],
    ["anchor", (r) => { r[6] = "คำอื่น"; }],
    ["anchor cleared", (r) => { r[6] = ""; }],
    ["date", (r) => { r[0] = "2026-11-01"; }],
    ["type", (r) => { r[4] = "High Authority"; }],
    ["type cleared", (r) => { r[4] = ""; }],
  ];
  for (const [name, edit] of edits) {
    const row = [...WRITTEN_FP];
    edit(row);
    const plan = clearPlan([ROW_OTHER, row]);
    assert.equal(plan.action, "none", name);
    assert.deepEqual(plan.updates, [], name);
    assert.ok(plan.warning.includes("แถว 6"), `${name}: ${plan.warning}`);
    assert.equal(plan.row, 6, name);
  }
  // ระบบไม่ได้เขียน Anchor (คำขอไม่มี anchor) แล้วคนเติมเอง = ไม่ล้าง
  const noAnchorNote = String(valueOf(append([ROW_OTHER], { request: request({ anchorText: "" }) }), COL.note));
  const bare = ["2026-12-09", "Acme Co", "Acme", URL1, "General", 2500, "", "Published", noAnchorNote];
  assert.equal(clearPlan([ROW_OTHER, [...bare]], { request: request({ anchorText: "" }) }).action, "clear");
  const filled = [...bare]; filled[6] = "คนเติมเอง";
  const plan = clearPlan([ROW_OTHER, filled], { request: request({ anchorText: "" }) });
  assert.equal(plan.action, "none");
  assert.deepEqual(plan.updates, []);
  assert.ok(plan.warning.length > 0);
});

t("clear (ลายนิ้วมือ): ช่องที่เป็นสูตรไม่ถูกล้าง; สูตรในช่องที่ระบบเคยเขียน = ไม่แตะอะไรเลย", () => {
  // ตอนลงแถว ช่อง Type กับ Date เป็นสูตร ระบบจึงไม่ได้เขียน 2 ช่องนี้ — ลายนิ้วมือนับ Type เป็นค่าว่าง
  const setFormulas = (g: { values: Grid; formulas: Grid }) => { g.formulas[5][4] = "=B6"; g.formulas[5][0] = "=TODAY()"; };
  const written = append([ROW_OTHER], {}, setFormulas);
  assert.equal(written.action, "append");
  assert.equal(written.row, 6);
  assert.equal(cellOf(written, COL.type), undefined);
  assert.equal(written.dateUpdate, null);
  const row = [46365, "Acme Co", "Acme", URL1, "Acme Co", 2500, "จัดฟัน", "Published", String(valueOf(written, COL.note))];
  const plan = clearPlan([ROW_OTHER, row], {}, setFormulas);
  assert.equal(plan.action, "clear", plan.warning);
  assert.deepEqual(plan.updates.map((u) => u.range.split("!")[1]).sort(), ["B6", "C6", "D6", "F6", "G6", "H6", "I6"]);
  // ช่องที่ระบบเคยเขียน (Cost) กลายเป็นสูตร = แถวไม่ใช่ของระบบแล้ว
  const turned = clearPlan([ROW_OTHER, [...WRITTEN_FP]], {}, (g) => { g.formulas[5][5] = "=2500"; });
  assert.equal(turned.action, "none");
  assert.deepEqual(turned.updates, []);
  assert.ok(turned.warning.length > 0);
});

// ───────── ลายนิ้วมือ: แก้ราคา ─────────
t("cost update (ลายนิ้วมือ): แถวยังเป็นของระบบ = เขียนราคาใหม่ + ออกเครื่องหมายใหม่ในคำสั่งเดียว แล้วยังลบได้", () => {
  const plan = costPlan([ROW_OTHER, [...WRITTEN_FP]]);
  assert.equal(plan.action, "update");
  assert.equal(plan.row, 6);
  assert.equal(plan.warning, "");
  assert.equal(plan.updates.length, 2);
  assert.deepEqual(plan.updates[0], { range: "'Expense Log'!F6", values: [[3000]], mode: "RAW" });
  assert.equal(plan.updates[1].range, "'Expense Log'!I6");
  assert.equal(plan.updates[1].mode, "RAW");
  const renewed = String(plan.updates[1].values[0][0]);
  assert.equal(markerRequestId(renewed), RID);
  assert.notEqual(renewed, FP_NOTE);
  // เครื่องหมายใหม่ = เครื่องหมายที่ระบบจะเขียนถ้าลงแถวด้วยราคาใหม่ตั้งแต่แรก
  assert.equal(renewed, String(valueOf(append([ROW_OTHER], { request: request({ cost: 3000 }) }), COL.note)));
  // แถวหลังแก้ราคา: ลบคำขอ (ราคาใหม่) ยังล้างได้
  const after = [...WRITTEN_FP]; after[5] = 3000; after[8] = renewed;
  assert.equal(clearPlan([ROW_OTHER, after], { request: request({ cost: 3000 }) }).action, "clear");
});

t("cost update (ลายนิ้วมือ): ช่องอื่นของแถวถูกแก้ไปแล้ว = แก้เฉพาะช่อง Cost ไม่แตะเครื่องหมาย", () => {
  const edits: [string, (r: unknown[]) => void][] = [
    ["anchor", (r) => { r[6] = "คำอื่น"; }],
    ["type", (r) => { r[4] = "High Authority"; }],
    ["note", (r) => { r[8] = `${FP_NOTE} จ่ายแล้ว`; }],
  ];
  for (const [name, edit] of edits) {
    const row = [...WRITTEN_FP];
    edit(row);
    const plan = costPlan([ROW_OTHER, row]);
    assert.equal(plan.action, "update", name);
    assert.deepEqual(plan.updates, [{ range: "'Expense Log'!F6", values: [[3000]], mode: "RAW" }], name);
  }
  // ช่อง Note เป็นสูตร = ไม่เขียนช่อง Note
  const noteFormula = costPlan([ROW_OTHER, [...WRITTEN_FP]], {}, (g) => { g.formulas[5][8] = "=\"x\""; });
  assert.equal(noteFormula.action, "update");
  assert.equal(noteFormula.updates.length, 1);
});

t("cost update: ไม่มีแถวของคำขอ = row 0 ไม่มี warning (ให้ผู้เรียกตัดสินว่าต้องเตือนไหม); สูตรกระจายผลในคอลัมน์ Cost = ไม่เขียน", () => {
  const noRow = costPlan([ROW_OTHER, ROW_ACME]);
  assert.deepEqual(noRow, { action: "none", row: 0, updates: [], warning: "" });
  const spill = costPlan([ROW_OTHER, [...WRITTEN_FP]], {}, (g) => { g.formulas[4][5] = "=FILTER(X5:X, X5:X<>\"\")"; });
  assert.equal(spill.action, "none");
  assert.equal(spill.row, 6);
  assert.deepEqual(spill.updates, []);
  assert.ok(spill.warning.length > 0);
});

console.log(`\n${n} tests passed`);
