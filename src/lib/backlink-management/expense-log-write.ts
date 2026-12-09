/**
 * แถวของคำขอในแท็บ Expense Log ของชีท Backlink Budget Tracker — ตัววางแผน (ไฟล์บริสุทธิ์: ไม่เรียก Google ไม่แตะฐานข้อมูล)
 *
 * ทำไมต้องมี: แท็บ Budget กับหน้า Report อ่าน "ใช้จริง" จาก Expense Log ของชีท
 * คำขอที่ปิดงานใน MarsOS จึงต้องลงแถวในชีทด้วย ไม่งั้นงบไม่ลด
 *
 * กติกา (ชีทเป็นของคน ระบบแตะเฉพาะของที่ระบบเขียนเอง)
 * - ปิดงาน = เพิ่มแถวใหม่ต่อจากแถวสุดท้ายที่มีข้อมูลเท่านั้น ไม่แทรก ไม่ย้าย ไม่แก้แถวเดิม
 * - แถวที่ระบบเขียนมีเครื่องหมาย "[MarsOS <id คำขอ> #<ลายนิ้วมือ>]" ในช่อง Note — ตัวนำเข้าเห็นแล้วไม่สร้างคำขอซ้ำ
 *   ลายนิ้วมือ = ค่าที่ระบบเขียนลงแถวนั้น ใช้ตรวจตอนลบว่าทุกช่องยังเป็นค่าที่ระบบเขียน
 * - ไม่เขียนทับสูตร (รวมคอลัมน์ที่ค่ามาจากสูตรกระจายผล เช่น ARRAYFORMULA / FILTER / QUERY) และไม่แก้ validation rule
 * - ลบคำขอ = ล้างแถวของคำขอได้เฉพาะเมื่อทุกช่องยังเป็นค่าที่ระบบเขียน · ช่องไหนถูกแก้ = ไม่แตะเลยและเตือน · ไม่ลบแถวออกจากชีท
 * - แก้ราคาหลังปิดงาน = แก้ช่อง Cost ได้เฉพาะเมื่อยังเป็นราคาเดิม
 */
import { round2 } from "./budget";
import { trackerKey, trackerRank } from "./budget-tracker";
import { safeHttpUrl } from "./domain";
import { a1Range, columnLetter } from "./quota-sheet";
import {
  cellText, coerceUrl, expenseMarker, expenseStatusKind, expenseTabLayout, isTotalRow, markerFingerprint, markerRequestId, normName, parseAmount, parseSheetDate, urlKey,
  type Cell, type ExpenseTabLayout, type Grid,
} from "./sheet-import";
import { vendorRank } from "./vendor-rank";

export interface ExpenseCellWrite { range: string; values: (string | number)[][]; mode: "RAW" | "USER_ENTERED" }

export interface ExpenseRequestRef {
  id: string;
  liveUrl: string;
  /** ราคาที่นับเป็นใช้จริง (actualPrice ถ้ามี ไม่งั้น quotedPrice) */
  cost: number;
  anchorText: string;
  /** วันปิดงานตามเวลาไทย YYYY-MM-DD — ไม่มี = "" */
  publishedDay: string;
}
export interface ExpenseProjectRef { name: string; clientName: string }
export interface ExpenseListOptions { options: string[]; strict: boolean }
/** dropdown ของช่องในแถวเป้าหมาย (ไม่มี dropdown / อ่านไม่ได้ = null หรือไม่ส่ง) */
export interface ExpenseCellOptions {
  type?: ExpenseListOptions | null;
  status?: ExpenseListOptions | null;
  client?: ExpenseListOptions | null;
  project?: ExpenseListOptions | null;
}

export interface ExpenseAppendPlan {
  /** append = เขียนแถวใหม่ · exists = ชีทมีแถวของคำขอนี้แล้ว ไม่เขียน · none = ไม่เขียน (ดู warning) */
  action: "append" | "exists" | "none";
  row: number;
  /** marker = เจอเครื่องหมายของคำขอ · url = เจอแถว Published ของโปรเจกต์เดียวกันที่ URL ตรง */
  existsBy: "marker" | "url" | "";
  /** ช่องที่เขียนแบบ RAW ทั้งหมดในคำสั่งเดียว */
  updates: ExpenseCellWrite[];
  /** ช่องวันที่ เขียนแยกแบบ USER_ENTERED (พลาด = แถวยังใช้ได้) */
  dateUpdate: ExpenseCellWrite | null;
  /** ตำแหน่ง A1 (ไม่มีชื่อแท็บ) ของช่องที่ควรอ่าน dropdown ก่อนเขียนจริง */
  optionCells: { type?: string; status?: string; client?: string; project?: string };
  /** ค่า Type ที่จะเขียน (ว่าง = ไม่เขียน) */
  typeValue: string;
  warning: string;
}

export interface ExpenseClearPlan { action: "clear" | "none"; row: number; updates: ExpenseCellWrite[]; warning: string }
export interface ExpenseCostPlan { action: "update" | "none"; row: number; updates: ExpenseCellWrite[]; warning: string }

type Col = "date" | "client" | "project" | "site" | "type" | "cost" | "anchor" | "status" | "note";
const COLS: Col[] = ["date", "client", "project", "site", "type", "cost", "anchor", "status", "note"];
const COL_LABEL: Record<Col, string> = {
  date: "Date", client: "Client", project: "Project", site: "Website", type: "Type", cost: "Cost", anchor: "Anchor Text", status: "Status", note: "Note",
};

const isFormula = (c: Cell) => typeof c === "string" && c.trim().startsWith("=");
const cellAt = (grid: Grid, row1: number, col: number | undefined): Cell => (col === undefined ? "" : grid[row1 - 1]?.[col]);

interface DataRow {
  row: number;
  client: string; project: string; site: string; type: string; status: string; note: string; anchor: string;
  cost: Cell; date: Cell;
}

/** แถวใต้หัวตารางที่มีค่าในคอลัมน์ที่รู้จักอย่างน้อย 1 ช่อง (สูตรที่ให้ค่าว่างไม่นับ) */
function dataRows(values: Grid, layout: ExpenseTabLayout): DataRow[] {
  const out: DataRow[] = [];
  for (let i = layout.headerRow; i < values.length; i++) {
    const row1 = i + 1;
    if (!COLS.some((c) => cellText(cellAt(values, row1, layout[c])) !== "")) continue;
    out.push({
      row: row1,
      client: cellText(cellAt(values, row1, layout.client)),
      project: cellText(cellAt(values, row1, layout.project)),
      site: cellText(cellAt(values, row1, layout.site)),
      type: cellText(cellAt(values, row1, layout.type)),
      status: cellText(cellAt(values, row1, layout.status)),
      note: cellText(cellAt(values, row1, layout.note)),
      anchor: cellText(cellAt(values, row1, layout.anchor)),
      cost: cellAt(values, row1, layout.cost),
      date: cellAt(values, row1, layout.date),
    });
  }
  return out;
}

// ฟังก์ชันที่ให้ผลหลายช่อง (กระจายผลลงแถว/คอลัมน์ถัดไป) — เขียนค่าลงในช่วงที่ผลกระจายไปถึง ทำให้สูตรต้นทางขึ้น #REF!
const SPILL_FN = /\b(?:arrayformula|filter|query|sort|sortn|unique|map|byrow|bycol|sequence|import(?:range|data|html|xml|feed)|makearray|scan|flatten|vstack|hstack|tocol|torow|wraprows|wrapcols|choosecols|chooserows|transpose|split|randarray|googlefinance)\s*\(/i;
// ฟังก์ชันที่ให้ผลหลายคอลัมน์ได้เองโดยไม่ต้องอ้างช่วงหลายคอลัมน์
const WIDE_FN = /\b(?:query|import(?:range|data|html|xml|feed)|hstack|transpose|split|wraprows|wrapcols|torow|makearray|sequence|choosecols|googlefinance)\s*\(/i;
const RANGE_RE = /\$?([A-Za-z]{1,3})\$?\d*:\$?([A-Za-z]{1,3})\$?\d*/g;

const spills = (f: string) => SPILL_FN.test(f) || f.includes("{");
/** สูตรอ้างช่วงที่กว้างกว่า 1 คอลัมน์ (เช่น A5:C หรือ B:D) */
function spansColumns(f: string): boolean {
  RANGE_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = RANGE_RE.exec(f))) if (m[1].toUpperCase() !== m[2].toUpperCase()) return true;
  return false;
}
const spillsWide = (f: string) => spills(f) && (f.includes("{") || WIDE_FN.test(f) || spansColumns(f));

/**
 * คอลัมน์ของตารางที่ค่าในแถว boundRow อาจมาจากสูตรกระจายผล (เขียนช่องนั้นจะทำสูตรพัง)
 * ชีทคืนค่าที่กระจายมาเป็นค่าธรรมดา (ไม่ใช่สูตร) จึงแยกจากค่าที่คนพิมพ์ไม่ได้ — ตรวจจากตำแหน่งของสูตรต้นทางแทน (เดาแบบระวังไว้ก่อน)
 * 1) คอลัมน์ที่มี ARRAYFORMULA อยู่ที่ไหนสักช่อง
 * 2) คอลัมน์ที่มีสูตรกระจายผล ตั้งแต่แถวหัวตารางถึงแถวก่อน boundRow
 * 3) คอลัมน์ที่อยู่ทางขวาของสูตรกระจายผลแบบหลายคอลัมน์ ตั้งแต่แถวหัวตารางถึงแถว boundRow
 * สูตรเหนือแถวหัวตาราง (ช่องสรุปยอด) ไม่นับในข้อ 2 และ 3
 */
function spillCols(formulas: Grid, layout: ExpenseTabLayout, boundRow: number): Set<Col> {
  const out = new Set<Col>();
  let wideFrom = -1; // คอลัมน์ซ้ายสุดที่มีสูตรกระจายผลหลายคอลัมน์ (-1 = ไม่มี)
  const sameCol = new Set<number>();
  for (let row1 = layout.headerRow; row1 <= boundRow && row1 <= formulas.length; row1++) {
    const r = formulas[row1 - 1];
    if (!r) continue;
    for (let col = 0; col < r.length; col++) {
      const v = r[col];
      if (typeof v !== "string" || !isFormula(v) || !spills(v)) continue;
      if (row1 < boundRow) sameCol.add(col);
      if (spillsWide(v) && (wideFrom < 0 || col < wideFrom)) wideFrom = col;
    }
  }
  for (const c of COLS) {
    const col = layout[c];
    if (col === undefined) continue;
    if (sameCol.has(col) || (wideFrom >= 0 && col > wideFrom)) { out.add(c); continue; }
    if (formulas.some((r) => { const v = r?.[col]; return typeof v === "string" && isFormula(v) && /arrayformula/i.test(v); })) out.add(c);
  }
  return out;
}

type FingerprintCol = "client" | "project" | "site" | "type" | "cost" | "anchor" | "status";
const FINGERPRINT_COLS: FingerprintCol[] = ["client", "project", "site", "type", "cost", "anchor", "status"];

/**
 * ลายนิ้วมือของค่าที่ระบบเขียนลงแถว (FNV-1a 32 บิต เป็นฐาน 36 ยาว 7 ตัว) — ช่องที่ระบบไม่ได้เขียน = ""
 * วันที่ไม่รวม: เขียนแยกแบบ USER_ENTERED และพลาดได้โดยที่แถวยังใช้ได้
 */
export function expenseFingerprint(parts: Record<FingerprintCol, string>): string {
  const text = FINGERPRINT_COLS.map((c) => cellText(parts[c])).join("\u0001");
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36).padStart(7, "0");
}

/** ลายนิ้วมือของแถวตามค่าที่อยู่ในชีทตอนนี้ — คอลัมน์ที่ไม่มี / มาจากสูตรกระจายผล / ช่องที่เป็นสูตร = "" (ระบบไม่เขียนช่องแบบนั้น) */
function rowFingerprint(
  values: Grid, formulas: Grid, layout: ExpenseTabLayout, spill: Set<Col>, row1: number, override: Partial<Record<FingerprintCol, string>> = {},
): string {
  const parts = {} as Record<FingerprintCol, string>;
  for (const c of FINGERPRINT_COLS) {
    const col = layout[c];
    if (col === undefined || spill.has(c) || isFormula(cellAt(formulas, row1, col))) { parts[c] = ""; continue; }
    const forced = override[c];
    if (forced !== undefined) { parts[c] = forced; continue; }
    const v = cellAt(values, row1, col);
    if (c === "cost") { const n = parseAmount(v); parts[c] = n === null ? cellText(v) : String(n); }
    else parts[c] = cellText(v);
  }
  return expenseFingerprint(parts);
}

function mostCommon(counts: Map<string, number>): string {
  let best = "";
  let n = 0;
  counts.forEach((count, value) => { if (count > n) { best = value; n = count; } });
  return best;
}
const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);

/** ค่าในรายการ dropdown ที่ตรงกับ value (ตรงเป๊ะก่อน แล้วค่อยเทียบแบบไม่สนตัวพิมพ์/ช่องว่าง) — ไม่มี = null */
function listed(value: string, list: ExpenseListOptions | null | undefined): string | null {
  if (!list || !list.options.length) return value;
  if (list.options.includes(value)) return value;
  const key = normName(value);
  return list.options.find((o) => normName(o) === key) ?? null;
}

const projectKeyOf = (layout: ExpenseTabLayout, client: string, project: string) =>
  trackerKey(layout.client === undefined ? "" : client, layout.project === undefined ? "" : project);

function nothing(warning: string): ExpenseAppendPlan {
  return { action: "none", row: 0, existsBy: "", updates: [], dateUpdate: null, optionCells: {}, typeValue: "", warning };
}

export function planExpenseAppend(input: {
  tabTitle: string;
  /** ค่าที่แสดงในแท็บ (UNFORMATTED_VALUE) */
  values: Grid;
  /** สูตรในแท็บ (render FORMULA) */
  formulas: Grid;
  /** จำนวนแถวทั้งหมดของแท็บ */
  rowCount: number;
  request: ExpenseRequestRef;
  project: ExpenseProjectRef;
  /** key ของชื่อในชีท (trackerKey) ชี้มาที่โปรเจกต์นี้หรือไม่ */
  isProjectKey: (key: string) => boolean;
  options?: ExpenseCellOptions;
}): ExpenseAppendPlan {
  const { tabTitle, values, formulas, request, project, options } = input;
  const layout = expenseTabLayout(values);
  if (!layout) return nothing("ไม่พบแถวหัวตารางของแท็บ Expense Log (ต้องมีคอลัมน์ Project, Cost และ Status) — ยังไม่ได้ลงแถวในชีท");
  const missing = (["site", "note"] as Col[]).filter((c) => layout[c] === undefined).map((c) => COL_LABEL[c]);
  if (missing.length) return nothing(`แท็บ Expense Log ไม่มีคอลัมน์ ${missing.join(", ")} — ยังไม่ได้ลงแถวในชีท`);

  const url = safeHttpUrl(request.liveUrl);
  if (!url || /\s/.test(url)) return nothing("ลิงก์ของคำขอไม่ใช่ URL แบบ http/https — ยังไม่ได้ลงแถวในชีท");
  if (!Number.isFinite(request.cost) || request.cost < 0) return nothing("ราคาของคำขอไม่ถูกต้อง — ยังไม่ได้ลงแถวในชีท");
  const cost = round2(request.cost);
  const isMine = (key: string) => !!key && input.isProjectKey(key);

  const rows = dataRows(values, layout);
  const pairCount = new Map<string, number>();
  const pairOf = new Map<string, { client: string; project: string }>();
  const typeCount = new Map<string, number>();
  const statusCount = new Map<string, number>();
  const rank = vendorRank(cost);
  const wantUrl = urlKey(url);
  let byMarker = 0;
  let byUrl = 0;
  for (const r of rows) {
    const marked = markerRequestId(r.note);
    const mine = isMine(projectKeyOf(layout, r.client, r.project));
    const published = expenseStatusKind(r.status) === "published";
    if (marked === request.id && !byMarker) byMarker = r.row;
    if (!marked && mine && published && !byUrl) {
      const rowUrl = coerceUrl(r.site);
      if (rowUrl && urlKey(rowUrl) === wantUrl) byUrl = r.row;
    }
    if (mine) {
      const k = `${r.client}\u0000${r.project}`;
      bump(pairCount, k);
      pairOf.set(k, { client: r.client, project: r.project });
    }
    if (r.type && rank && trackerRank(r.type, null) === rank) bump(typeCount, r.type);
    if (published) bump(statusCount, r.status);
  }
  if (byMarker) return { ...nothing(""), action: "exists", row: byMarker, existsBy: "marker" };
  if (byUrl) return { ...nothing(""), action: "exists", row: byUrl, existsBy: "url" };

  const last = rows.length ? rows[rows.length - 1] : null;
  if (last && !last.site && !last.status && isTotalRow(last.client, last.project)) {
    return nothing(`แท็บ Expense Log มีแถวรวมอยู่ท้ายตาราง (แถว ${last.row}) ระบบไม่แทรกแถวให้ — เพิ่มรายการนี้ในชีทเอง`);
  }
  const target = (last?.row ?? layout.headerRow) + 1;
  if (target > input.rowCount) {
    return nothing(`แท็บ Expense Log เต็มแล้ว (มี ${input.rowCount} แถว) — เพิ่มแถวในชีทก่อน แล้วกด "ลงชีท" อีกครั้ง`);
  }

  // สูตรในแถวเป้าหมาย: ไม่เขียนทับ — ช่องสำคัญเป็นสูตร = ไม่ลงแถว, ช่องอื่น = ข้ามช่องนั้น
  const arrays = spillCols(formulas, layout, target);
  const hasFormula = (c: Col) => layout[c] !== undefined && (arrays.has(c) || isFormula(cellAt(formulas, target, layout[c])));
  const nameCol: Col = layout.project !== undefined ? "project" : "client";
  const blocked = (["site", "cost", "status", "note", nameCol] as Col[]).filter(hasFormula);
  if (blocked.length) {
    return nothing(`แถว ${target} ของแท็บ Expense Log มีสูตรในคอลัมน์ ${blocked.map((c) => COL_LABEL[c]).join(", ")} ระบบไม่เขียนทับสูตร — เพิ่มรายการนี้ในชีทเอง`);
  }
  const writable = (c: Col) => layout[c] !== undefined && !hasFormula(c);

  // Client / Project: ใช้ตัวสะกดที่ชีทใช้กับโปรเจกต์นี้อยู่แล้ว ไม่มี = ชื่อใน MarsOS
  const known = pairOf.get(mostCommon(pairCount));
  let clientValue = known ? known.client : layout.project === undefined ? project.name : project.clientName || project.name;
  let projectValue = known ? known.project : project.name;
  const warnings: string[] = [];
  for (const c of ["client", "project"] as const) {
    if (!writable(c)) continue;
    const value = c === "client" ? clientValue : projectValue;
    if (!value) continue;
    const hit = listed(value, options?.[c]);
    if (hit === null) warnings.push(`"${value}" ไม่อยู่ใน dropdown คอลัมน์ ${COL_LABEL[c]} ของชีท — เพิ่มชื่อนี้ในรายการของชีทด้วย`);
    else if (c === "client") clientValue = hit;
    else projectValue = hit;
  }
  // คอลัมน์ Client ที่เป็นสูตร = ค่าจริงมาจากสูตร เดาไม่ได้ จึงดูจาก Project อย่างเดียว
  const key = projectKeyOf(layout, writable("client") ? clientValue : "", projectValue);
  if (!isMine(key)) {
    return nothing(`ชื่อ "${projectValue || clientValue}" ยังจับคู่กับโปรเจกต์นี้ใน MarsOS ไม่ได้ (ชื่อซ้ำกับโปรเจกต์อื่น หรือถูกจับคู่ไว้กับโปรเจกต์อื่น) — เปิดหน้า Report จับคู่ก่อน แล้วกด "ลงชีท" อีกครั้ง`);
  }

  // Type: ตัวสะกดของชีทเองสำหรับระดับราคานี้ ไม่มี = เว้นว่าง
  let typeValue = writable("type") ? mostCommon(typeCount) : "";
  const typeList = options?.type;
  if (writable("type") && typeList?.options.length) {
    typeValue = (typeValue && listed(typeValue, typeList)) || (rank ? typeList.options.find((o) => trackerRank(o, null) === rank) ?? "" : "");
  }

  // Status: ตัวสะกดของชีทเองที่แปลว่าเผยแพร่แล้ว
  let statusValue = mostCommon(statusCount) || "Published";
  const statusList = options?.status;
  if (statusList?.options.length) {
    const hit = listed(statusValue, statusList) ?? statusList.options.find((o) => expenseStatusKind(o) === "published") ?? null;
    if (hit === null) {
      return nothing(`dropdown คอลัมน์ Status ของชีทไม่มีตัวเลือกที่แปลว่าเผยแพร่แล้ว (เช่น Published) — เพิ่มรายการนี้ในชีทเอง`);
    }
    statusValue = hit;
  }

  const write = (c: Col, v: string | number): ExpenseCellWrite => ({ range: a1Range(tabTitle, layout[c] as number, target), values: [[v]], mode: "RAW" });
  const updates: ExpenseCellWrite[] = [];
  if (writable("client") && clientValue) updates.push(write("client", clientValue));
  if (writable("project") && projectValue) updates.push(write("project", projectValue));
  updates.push(write("site", url));
  if (typeValue) updates.push(write("type", typeValue));
  updates.push(write("cost", cost));
  const anchor = cellText(request.anchorText).slice(0, 300);
  if (writable("anchor") && anchor) updates.push(write("anchor", anchor));
  updates.push(write("status", statusValue));
  // ลายนิ้วมือของค่าที่เขียนจริงในแถวนี้ — ตอนลบคำขอ ระบบล้างแถวได้เฉพาะเมื่อแถวยังให้ลายนิ้วมือเดิม
  const fingerprint = expenseFingerprint({
    client: writable("client") ? clientValue : "",
    project: writable("project") ? projectValue : "",
    site: url,
    type: typeValue,
    cost: String(cost),
    anchor: writable("anchor") ? anchor : "",
    status: statusValue,
  });
  updates.push(write("note", expenseMarker(request.id, fingerprint)));

  const dateUpdate: ExpenseCellWrite | null = writable("date") && /^\d{4}-\d{2}-\d{2}$/.test(request.publishedDay)
    ? { range: a1Range(tabTitle, layout.date as number, target), values: [[request.publishedDay]], mode: "USER_ENTERED" }
    : null;

  const a1 = (c: Col) => (writable(c) ? `${columnLetter(layout[c] as number)}${target}` : undefined);
  return {
    action: "append", row: target, existsBy: "", updates, dateUpdate,
    optionCells: { type: a1("type"), status: a1("status"), client: a1("client"), project: a1("project") },
    typeValue, warning: warnings.join(" · "),
  };
}

/** แถวที่มีเครื่องหมายของคำขอนี้ในช่อง Note */
function markerRows(values: Grid, layout: ExpenseTabLayout, requestId: string): DataRow[] {
  return dataRows(values, layout).filter((r) => markerRequestId(r.note) === requestId);
}

/**
 * ลบคำขอที่ปิดงานแล้ว: ล้างแถวที่ระบบเขียน เฉพาะเมื่อทุกช่องยังเป็นค่าที่ระบบเขียน
 * ไม่มีแถว = ไม่ต้องทำอะไร (คนลบเองแล้ว หรือไม่เคยลงชีท)
 */
export function planExpenseClear(input: {
  tabTitle: string; values: Grid; formulas: Grid;
  request: ExpenseRequestRef;
  isProjectKey: (key: string) => boolean;
}): ExpenseClearPlan {
  const { tabTitle, values, formulas, request } = input;
  const none = (warning: string, row = 0): ExpenseClearPlan => ({ action: "none", row, updates: [], warning });
  const layout = expenseTabLayout(values);
  if (!layout || layout.note === undefined) return none("");
  const hits = markerRows(values, layout, request.id);
  if (!hits.length) return none("");
  if (hits.length > 1) {
    return none(`ชีทมีเครื่องหมายของคำขอนี้มากกว่า 1 แถว (แถว ${hits.map((h) => h.row).join(", ")}) ระบบไม่ได้ล้างให้ — ลบในแท็บ Expense Log เอง`, hits[0].row);
  }
  const r = hits[0];
  const spill = spillCols(formulas, layout, r.row);
  const mine = COLS.filter((c) => layout[c] !== undefined && !spill.has(c));
  const formulaAt = (c: Col) => isFormula(cellAt(formulas, r.row, layout[c]));
  const dateSame = cellText(r.date) === "" || (!!request.publishedDay && parseSheetDate(r.date) === request.publishedDay);

  const fingerprint = markerFingerprint(r.note);
  if (fingerprint) {
    // แถวที่มีลายนิ้วมือ: ทุกช่องที่ระบบเขียนต้องยังให้ลายนิ้วมือเดิม (ช่องที่ระบบเว้นว่างไว้ก็ต้องยังว่าง)
    const noteSame = !formulaAt("note") && r.note === expenseMarker(request.id, fingerprint);
    const dateOk = !mine.includes("date") || formulaAt("date") || dateSame;
    if (!noteSame || !dateOk || rowFingerprint(values, formulas, layout, spill, r.row) !== fingerprint) {
      return none(`แถว ${r.row} ในแท็บ Expense Log ถูกแก้หลังจากที่ MarsOS เขียน ระบบไม่ได้ล้างให้ — ลบแถวนี้ในชีทเองถ้าไม่ใช้แล้ว`, r.row);
    }
  } else {
    // เครื่องหมายแบบเดิม (ไม่มีลายนิ้วมือ): เทียบทีละคอลัมน์กับคำขอ
    const changed: Col[] = [];
    const cost = round2(request.cost);
    const rank = vendorRank(cost);
    const key = projectKeyOf(layout, r.client, r.project);
    for (const c of mine) {
      if (formulaAt(c)) { changed.push(c); continue; }
      let same = true;
      if (c === "date") same = dateSame;
      else if (c === "client" || c === "project") same = !!key && input.isProjectKey(key);
      else if (c === "site") { const u = coerceUrl(r.site); same = !!u && !!request.liveUrl && urlKey(u) === urlKey(request.liveUrl); }
      else if (c === "type") same = r.type === "" || (!!rank && trackerRank(r.type, null) === rank);
      else if (c === "cost") same = parseAmount(r.cost) === cost;
      else if (c === "anchor") same = r.anchor === "" || r.anchor === cellText(request.anchorText).slice(0, 300);
      else if (c === "status") same = expenseStatusKind(r.status) === "published";
      else if (c === "note") same = r.note === expenseMarker(request.id);
      if (!same) changed.push(c);
    }
    if (changed.length) {
      const names = Array.from(new Set(changed.map((c) => COL_LABEL[c]))).join(", ");
      return none(`แถว ${r.row} ในแท็บ Expense Log ถูกแก้หลังจากที่ MarsOS เขียน (คอลัมน์ ${names}) ระบบไม่ได้ล้างให้ — ลบแถวนี้ในชีทเองถ้าไม่ใช้แล้ว`, r.row);
    }
  }
  const updates: ExpenseCellWrite[] = [];
  for (const c of mine) {
    // ช่องที่เป็นสูตรไม่ใช่ของที่ระบบเขียน — ไม่ล้าง
    if (formulaAt(c) || cellText(cellAt(values, r.row, layout[c])) === "") continue;
    updates.push({ range: a1Range(tabTitle, layout[c] as number, r.row), values: [[""]], mode: "RAW" });
  }
  return { action: "clear", row: r.row, updates, warning: "" };
}

/** แก้ราคาหลังปิดงาน: แก้ช่อง Cost ของแถวที่ระบบเขียน เฉพาะเมื่อยังเป็นราคาเดิม */
export function planExpenseCostUpdate(input: {
  tabTitle: string; values: Grid; formulas: Grid;
  requestId: string; oldCost: number; newCost: number;
}): ExpenseCostPlan {
  const { tabTitle, values, formulas, requestId } = input;
  const none = (warning: string, row = 0): ExpenseCostPlan => ({ action: "none", row, updates: [], warning });
  const layout = expenseTabLayout(values);
  if (!layout || layout.note === undefined) return none("");
  const hits = markerRows(values, layout, requestId);
  if (!hits.length) return none("");
  if (hits.length > 1) {
    return none(`ชีทมีเครื่องหมายของคำขอนี้มากกว่า 1 แถว (แถว ${hits.map((h) => h.row).join(", ")}) ระบบไม่ได้แก้ราคาให้ — แก้ในแท็บ Expense Log เอง`, hits[0].row);
  }
  const r = hits[0];
  const next = round2(input.newCost);
  if (!Number.isFinite(next) || next < 0) return none("", r.row);
  const spill = spillCols(formulas, layout, r.row);
  if (spill.has("cost") || isFormula(cellAt(formulas, r.row, layout.cost))) {
    return none(`ช่อง Cost แถว ${r.row} ในแท็บ Expense Log เป็นสูตร ระบบไม่ได้แก้ราคาให้ — แก้ในชีทเอง`, r.row);
  }
  const cur = parseAmount(r.cost);
  if (cur === next) return none("", r.row);
  if (cur !== round2(input.oldCost)) {
    return none(`ราคาในชีท แถว ${r.row} ของแท็บ Expense Log ถูกแก้ไว้แล้ว ระบบไม่ได้แก้ทับ — ตรวจราคาในชีทเอง`, r.row);
  }
  const updates: ExpenseCellWrite[] = [{ range: a1Range(tabTitle, layout.cost, r.row), values: [[next]], mode: "RAW" }];
  // แถวยังเป็นค่าที่ระบบเขียนทั้งแถว = ออกลายนิ้วมือใหม่ตามราคาใหม่ในคำสั่งเดียวกัน (ไม่งั้นตอนลบคำขอ ระบบจะมองว่าแถวถูกแก้)
  // แถวถูกแก้ช่องอื่นไปแล้ว = แก้เฉพาะราคา ไม่แตะเครื่องหมาย
  const fingerprint = markerFingerprint(r.note);
  if (
    fingerprint && !spill.has("note") && !isFormula(cellAt(formulas, r.row, layout.note))
    && r.note === expenseMarker(requestId, fingerprint)
    && rowFingerprint(values, formulas, layout, spill, r.row) === fingerprint
  ) {
    const renewed = rowFingerprint(values, formulas, layout, spill, r.row, { cost: String(next) });
    updates.push({ range: a1Range(tabTitle, layout.note, r.row), values: [[expenseMarker(requestId, renewed)]], mode: "RAW" });
  }
  return { action: "update", row: r.row, updates, warning: "" };
}
