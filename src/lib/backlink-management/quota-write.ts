/**
 * ส่วนบริสุทธิ์ของคำสั่งเขียนโควต้า (ไม่ import prisma / googleapis — เทสได้ตรง ๆ)
 * ตัดสินใจว่า "ต้องเขียนเซลล์ไหน / ต้องเพิ่มแถวตรงไหน" ส่วนการยิง Google และการบันทึก DB อยู่ใน quota-server.ts
 */
import {
  QUOTA_FIELD_ORDER, QUOTA_HEADERS, QUOTA_PACKAGE_FIELDS, QUOTA_SLOT_FIELDS, QUOTA_STATUS_PUBLISHED,
  type ParsedPackage, type QuotaColumns, type QuotaField, type QuotaGroupSite, type QuotaPackageField, type QuotaPackageInput,
  type QuotaOverwrite, type QuotaReservationInput, type QuotaSlotField, type QuotaSlotInput,
} from "./quota-types";
import { a1Range, columnLetter, formatQuotaDate, parseSheetDate } from "./quota-sheet";
import { isOnProcessStatus } from "./quota-request";

export const MAX_TEXT = 2000;
export const MAX_UNITS = 2000;
/** จำนวนเว็บสูงสุดในกลุ่ม vendor ของการเพิ่มแพ็กเกจครั้งเดียว */
export const MAX_GROUP_SITES = 100;

export class QuotaError extends Error {
  status: number;
  /** ตารางโควต้ายังไม่ถูกสร้างในฐานข้อมูล — route จะส่ง tableMissing: true */
  tableMissing: boolean;
  /** มีเฉพาะ 409 ที่รอผู้ใช้ยืนยันการเขียนทับ */
  overwrites?: QuotaOverwrite[];
  /** แท็บนี้เขียนเป็นกลุ่ม vendor ไม่ได้ (ไม่มีคอลัมน์ Vendor กับ Website แยกกัน) — ยังไม่ได้เขียนอะไรลงชีท ฟอร์มบันทึกทีละแถวแทนได้ */
  groupUnsupported: boolean;
  constructor(
    status: number, message: string,
    opts: { tableMissing?: boolean; overwrites?: QuotaOverwrite[]; groupUnsupported?: boolean } = {},
  ) {
    super(message);
    this.name = "QuotaError";
    this.status = status;
    this.tableMissing = !!opts.tableMissing;
    this.groupUnsupported = !!opts.groupUnsupported;
    if (opts.overwrites?.length) this.overwrites = opts.overwrites;
  }
}

export interface CellUpdate { range: string; values: (string | number)[][]; mode: "RAW" | "USER_ENTERED" }

// ───────────────────────── ตรวจ/ล้างค่าที่รับเข้ามา ─────────────────────────

export function cleanText(v: unknown, max = MAX_TEXT): string {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

/** "" = ล้าง, YYYY-MM-DD = ตั้งค่า, อย่างอื่น 400 */
export function checkDate(v: string, label: string): string {
  if (v === "") return "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(new Date(`${v}T12:00:00Z`).getTime())) {
    throw new QuotaError(400, `${label} ต้องเป็นรูปแบบ YYYY-MM-DD`);
  }
  return v;
}

function optText(b: Record<string, unknown>, key: string, out: Record<string, unknown>): void {
  if (b[key] === undefined) return;
  if (typeof b[key] !== "string") throw new QuotaError(400, `ข้อมูล ${key} ไม่ถูกต้อง`);
  out[key] = cleanText(b[key]);
}

export function readSlotInput(b: unknown): QuotaSlotInput {
  const src = (b && typeof b === "object" ? b : {}) as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of ["linkUrl", "publishedDate", "booker", "client", "status", "remark"]) optText(src, k, out);
  return out as QuotaSlotInput;
}

export function readPackageInput(b: unknown): QuotaPackageInput {
  const src = (b && typeof b === "object" ? b : {}) as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of ["sourceId", "tabTitle", "type", "websiteText", "siteUrl", "priceText", "startDate", "expireDate"]) optText(src, k, out);
  if (src.units !== undefined) {
    if (src.units !== null && (typeof src.units !== "number" || !Number.isFinite(src.units))) {
      throw new QuotaError(400, "Unit ต้องเป็นตัวเลข");
    }
    out.units = src.units;
  }
  if (src.sites !== undefined) out.sites = readGroupSites(src.sites);
  return out as QuotaPackageInput;
}

/** รายการเว็บของกลุ่ม vendor: ทุกรายการต้องมี URL และ Unit เป็นจำนวนเต็ม 1 ขึ้นไป (ราคาเว้นได้) */
function readGroupSites(v: unknown): QuotaGroupSite[] {
  if (!Array.isArray(v)) throw new QuotaError(400, "ข้อมูล sites ไม่ถูกต้อง");
  if (v.length > MAX_GROUP_SITES) throw new QuotaError(400, `เพิ่มได้ครั้งละไม่เกิน ${MAX_GROUP_SITES} เว็บ`);
  const sites = v.map((raw, i): QuotaGroupSite => {
    const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const siteUrl = cleanText(o.siteUrl);
    if (!siteUrl) throw new QuotaError(400, `แถวที่ ${i + 1}: ต้องกรอก URL`);
    if (o.priceText !== undefined && typeof o.priceText !== "string") throw new QuotaError(400, `แถวที่ ${i + 1}: ราคาไม่ถูกต้อง`);
    const priceText = cleanText(o.priceText);
    return { siteUrl, units: checkUnits(o.units), ...(priceText ? { priceText } : {}) };
  });
  if (sites.length) groupUnits(sites);
  return sites;
}

export function readReservationInput(b: unknown): QuotaReservationInput {
  const src = (b && typeof b === "object" ? b : {}) as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of ["packageId", "reservedById", "website", "projectId", "client", "status", "remark", "note"]) optText(src, k, out);
  if (src.slotIndex !== undefined && src.slotIndex !== null) {
    if (typeof src.slotIndex !== "number" || !Number.isInteger(src.slotIndex) || src.slotIndex < 0) {
      throw new QuotaError(400, "ลำดับช่องไม่ถูกต้อง");
    }
    out.slotIndex = src.slotIndex;
  }
  return out as unknown as QuotaReservationInput;
}

export function checkUnits(n: unknown): number {
  if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > MAX_UNITS) {
    throw new QuotaError(400, `Unit ต้องเป็นจำนวนเต็ม 1–${MAX_UNITS}`);
  }
  return n;
}

/** Unit รวมของกลุ่ม vendor = จำนวนแถวที่กลุ่มใช้ในชีท */
export function groupUnits(sites: readonly QuotaGroupSite[]): number {
  const total = sites.reduce((n, s) => n + checkUnits(s.units), 0);
  if (total > MAX_UNITS) throw new QuotaError(400, `Unit รวมของกลุ่มต้องไม่เกิน ${MAX_UNITS}`);
  return total;
}

// ───────────────────────── สร้างคำสั่งเขียนเซลล์ ─────────────────────────

function colOf(columns: QuotaColumns, field: QuotaField): number {
  const c = columns[field];
  if (c === undefined) throw new QuotaError(400, `ชีทนี้ไม่มีคอลัมน์ ${QUOTA_HEADERS[field]}`);
  return c;
}

function cell(tab: string, columns: QuotaColumns, field: QuotaField, row: number, value: string | number, mode: "RAW" | "USER_ENTERED"): CellUpdate {
  const c = colOf(columns, field);
  return { range: a1Range(tab, c, row), values: [[value]], mode };
}

function dateCell(tab: string, columns: QuotaColumns, field: QuotaField, row: number, iso: string, style: "short" | "long", label: string): CellUpdate {
  const v = checkDate(iso, label);
  return cell(tab, columns, field, row, v === "" ? "" : formatQuotaDate(v, style), "USER_ENTERED");
}

/** เซลล์ที่ต้องเขียนเมื่อแก้ช่อง (เฉพาะ field ที่ส่งมา; "" = ล้าง) */
export function slotUpdates(tab: string, columns: QuotaColumns, row: number, input: QuotaSlotInput): CellUpdate[] {
  const out: CellUpdate[] = [];
  if (input.linkUrl !== undefined) out.push(cell(tab, columns, "linkUrl", row, cleanText(input.linkUrl), "RAW"));
  if (input.publishedDate !== undefined) out.push(dateCell(tab, columns, "publishedDate", row, cleanText(input.publishedDate), "long", "Published Date"));
  if (input.booker !== undefined) out.push(cell(tab, columns, "booker", row, cleanText(input.booker), "RAW"));
  if (input.client !== undefined) out.push(cell(tab, columns, "client", row, cleanText(input.client), "RAW"));
  if (input.status !== undefined) out.push(cell(tab, columns, "status", row, cleanText(input.status), "RAW"));
  if (input.remark !== undefined) out.push(cell(tab, columns, "remark", row, cleanText(input.remark), "RAW"));
  return out;
}

export const BOOKER_COLUMN_MISSING_MSG = 'ชีทนี้ยังไม่มีคอลัมน์ "ชื่อผู้จอง" จึงไม่ได้บันทึกชื่อผู้จองลงชีท — เพิ่มหัวคอลัมน์ชื่อนี้ในชีทก่อน';

/** เซลล์ชื่อผู้จองของแถว — null เมื่อชีทไม่มีคอลัมน์นี้ (ไม่ throw ผู้เรียกใช้ BOOKER_COLUMN_MISSING_MSG เตือนเอง) */
export function bookerUpdate(tab: string, columns: QuotaColumns, row: number, name: string): CellUpdate | null {
  if (columns.booker === undefined) return null;
  return cell(tab, columns, "booker", row, cleanText(name, 200), "RAW");
}

/** ช่องที่การยกเลิกการจองในหน้า Quota ล้าง */
export const RESERVATION_CLEAR_FIELDS: readonly QuotaSlotField[] = ["booker", "client", "status", "remark", "publishedDate"];

/**
 * ล้างช่อง ชื่อผู้จอง / Clients / Status / REMARK / Published Date ของแถว (ข้ามคอลัมน์ที่ชีทไม่มี) — ใช้ตอนยกเลิกการจอง
 * ส่ง `fields` เพื่อล้างเฉพาะบางช่อง (การคืนโควต้าของคำขอล้างเฉพาะช่องที่ระบบเขียนเองตอนจอง)
 */
export function reservationClearUpdates(
  tab: string,
  columns: QuotaColumns,
  row: number,
  fields: readonly QuotaSlotField[] = RESERVATION_CLEAR_FIELDS,
): CellUpdate[] {
  const out: CellUpdate[] = [];
  for (const f of fields) {
    const c = columns[f];
    if (c === undefined) continue;
    out.push({ range: a1Range(tab, c, row), values: [[""]], mode: f === "publishedDate" ? "USER_ENTERED" : "RAW" });
  }
  return out;
}

/** เซลล์ของแพ็กเกจที่แถวแรกของก้อน (เฉพาะ field ที่ส่งมา) */
export function packageUpdates(tab: string, columns: QuotaColumns, row: number, input: QuotaPackageInput): CellUpdate[] {
  const out: CellUpdate[] = [];
  if (input.type !== undefined) out.push(cell(tab, columns, "type", row, cleanText(input.type), "RAW"));
  if (input.websiteText !== undefined) out.push(cell(tab, columns, "website", row, cleanText(input.websiteText), "RAW"));
  if (input.siteUrl !== undefined) out.push(cell(tab, columns, "siteUrl", row, cleanText(input.siteUrl), "RAW"));
  if (input.priceText !== undefined) out.push(cell(tab, columns, "price", row, cleanText(input.priceText), "RAW"));
  if (input.units !== undefined) out.push(cell(tab, columns, "unit", row, input.units === null ? "" : checkUnits(input.units), "RAW"));
  if (input.startDate !== undefined) out.push(dateCell(tab, columns, "start", row, cleanText(input.startDate), "short", "Start"));
  if (input.expireDate !== undefined) out.push(dateCell(tab, columns, "expire", row, cleanText(input.expireDate), "short", "EXP."));
  return out;
}

/**
 * เซลล์ของกลุ่ม vendor (vendor เดียวหลายเว็บ) เริ่มที่ firstRow กินแถวเท่า Unit รวมของทุกเว็บ:
 * แถวแรกของกลุ่ม = Type, ชื่อ vendor, Start, EXP. · แถวแรกของแต่ละเว็บ = Website, ราคา, Unit ของเว็บนั้น
 * (เว็บที่มี n Unit กิน n แถว) — เขียนทีละเซลล์เพื่อให้ findOverwrites ตรวจการเขียนทับได้ครบทุกเซลล์
 */
export function vendorGroupUpdates(
  tab: string, columns: QuotaColumns, firstRow: number,
  input: { type?: string; websiteText?: string; startDate?: string; expireDate?: string; sites: readonly QuotaGroupSite[] },
): CellUpdate[] {
  const vendor = cleanText(input.websiteText);
  if (!vendor) throw new QuotaError(400, "ต้องกรอกชื่อ vendor");
  groupUnits(input.sites);
  const out: CellUpdate[] = [];
  if (cleanText(input.type)) out.push(cell(tab, columns, "type", firstRow, cleanText(input.type), "RAW"));
  out.push(cell(tab, columns, "website", firstRow, vendor, "RAW"));
  if (cleanText(input.startDate)) out.push(dateCell(tab, columns, "start", firstRow, cleanText(input.startDate), "short", "Start"));
  if (cleanText(input.expireDate)) out.push(dateCell(tab, columns, "expire", firstRow, cleanText(input.expireDate), "short", "EXP."));
  let row = firstRow;
  for (const s of input.sites) {
    const url = cleanText(s.siteUrl);
    if (!url) throw new QuotaError(400, "ทุกเว็บในกลุ่มต้องมี URL");
    out.push(cell(tab, columns, "siteUrl", row, url, "RAW"));
    if (cleanText(s.priceText)) out.push(cell(tab, columns, "price", row, cleanText(s.priceText), "RAW"));
    out.push(cell(tab, columns, "unit", row, checkUnits(s.units), "RAW"));
    row += s.units;
  }
  return out;
}

/** หัวตารางมาตรฐานสำหรับแท็บว่าง (แถว 1, คอลัมน์ A..M) */
export function standardHeaderUpdate(tab: string): { update: CellUpdate; columns: QuotaColumns } {
  const columns: QuotaColumns = {};
  QUOTA_FIELD_ORDER.forEach((f, i) => { columns[f] = i; });
  return {
    update: { range: a1Range(tab, 0, 1, QUOTA_FIELD_ORDER.length - 1), values: [QUOTA_FIELD_ORDER.map((f) => QUOTA_HEADERS[f])], mode: "RAW" },
    columns,
  };
}

// ───────────────────────── ตัวตนของแพ็กเกจ ─────────────────────────

const FP_SEP = "\u0001";

/**
 * ลายนิ้วมือของแพ็กเกจ = ข้อมูลที่บอกว่า "เป็นแพ็กเกจไหน" (Type / Website / Price / Start / EXP. / URL)
 * ไม่รวมตำแหน่งแถวและ Unit — ใช้ยืนยันว่าแพ็กเกจลำดับเดิมในชีทยังเป็นก้อนเดียวกับที่หน้าจอแสดง
 * วันที่ที่อ่านเป็นวันไม่ได้ใช้ข้อความในช่องแทน
 */
export function packageFingerprint(pkg: unknown): string {
  const p = (pkg && typeof pkg === "object" ? pkg : {}) as Partial<ParsedPackage>;
  const txt = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
  return [txt(p.type), txt(p.websiteText), txt(p.priceText), txt(p.startDate) || txt(p.startText), txt(p.expireDate) || txt(p.expireText), txt(p.siteUrl)].join(FP_SEP);
}

export interface PackageMatchInput { key: string; fingerprint: string; stale?: boolean }
export interface PackageMatch {
  /** คู่ [ลำดับในรายการเก่า, ลำดับในรายการใหม่] */
  pairs: [number, number][];
  unmatchedOld: number[];
  unmatchedNew: number[];
}

/**
 * จับคู่แถว cache เดิม (เรียงตามลำดับในแท็บ) กับแพ็กเกจที่เพิ่งอ่านได้ — 3 รอบ:
 * 1) key เดิม + ลายนิ้วมือเดิม  2) ลายนิ้วมือเดิมแต่ย้ายตำแหน่ง (มีก้อนถูกแทรก/ลบด้านบน) เรียงตามลำดับ
 * 3) key เดิมแต่ข้อมูลถูกแก้ในที่เดิม — รอบนี้ไม่รับแถวที่ stale อยู่ (แพ็กเกจที่หายไปแล้วต้องไม่ถูกก้อนอื่นสวมแทน)
 */
export function matchPackages(old: PackageMatchInput[], fresh: PackageMatchInput[]): PackageMatch {
  const oldLeft = new Set(old.map((_, i) => i));
  const newLeft = new Set(fresh.map((_, i) => i));
  const pairs: [number, number][] = [];
  const pair = (o: number, n: number) => { pairs.push([o, n]); oldLeft.delete(o); newLeft.delete(n); };
  const pass = (ok: (o: PackageMatchInput, n: PackageMatchInput) => boolean) => {
    for (const n of Array.from(newLeft)) {
      const o = Array.from(oldLeft).find((i) => ok(old[i], fresh[n]));
      if (o !== undefined) pair(o, n);
    }
  };
  pass((o, n) => o.key === n.key && o.fingerprint === n.fingerprint);
  pass((o, n) => o.fingerprint === n.fingerprint);
  pass((o, n) => !o.stale && o.key === n.key);
  return { pairs, unmatchedOld: Array.from(oldLeft), unmatchedNew: Array.from(newLeft) };
}

// ───────────────────────── ตำแหน่งแถว ─────────────────────────

/** แถวสุดท้ายของก้อนแพ็กเกจ (เริ่มที่ 1) */
export function blockLastRow(pkg: Pick<ParsedPackage, "rowNumber" | "rowCount" | "slots">): number {
  // ก้อนที่ไม่รู้ Unit และยังไม่มีช่องถูกใช้ (rowCount 0, ไม่มี slot) ก็ยังกินแถวหัวของตัวเอง 1 แถว
  return pkg.rowNumber + Math.max(pkg.rowCount, pkg.slots.length, 1) - 1;
}

/** แถวเริ่มของแพ็กเกจใหม่ = ต่อท้ายก้อนสุดท้าย (หรือถัดจากหัวตารางเมื่อยังไม่มีแพ็กเกจ) */
export function newPackageStartRow(headerRow: number, packages: Pick<ParsedPackage, "rowNumber" | "rowCount" | "slots">[]): number {
  if (!packages.length) return headerRow + 1;
  return Math.max(...packages.map(blockLastRow)) + 1;
}

/**
 * เลื่อนแถวเริ่มของแพ็กเกจใหม่ลงให้พ้นเซลล์รวมเดิมของชีท: ก้อนใหม่ (startRow ยาว rows แถว) ต้องไม่ทับเซลล์รวมใดในคอลัมน์โควต้า
 * ค่าที่เขียนลงเซลล์ใต้เซลล์รวม (ไม่ใช่มุมบนซ้าย) ไม่ติดและอ่านกลับเป็นว่าง การตรวจเขียนทับจึงมองไม่เห็น — เกิดเมื่อเซลล์รวมของ
 * แพ็กเกจสุดท้ายยาวกว่าจำนวนแถวที่อ่านได้ (ลด Unit ของแพ็กเกจสุดท้าย หรือคนรวมเซลล์เผื่อไว้)
 */
export function startRowBelowMerges(
  startRow: number, rows: number, columns: QuotaColumns,
  merges: readonly { startRowIndex: number; endRowIndex: number; startColumnIndex: number; endColumnIndex: number }[] | undefined,
): number {
  if (!merges?.length) return startRow;
  const cols = (Object.values(columns) as (number | undefined)[]).filter((c): c is number => typeof c === "number");
  if (!cols.length) return startRow;
  const hit = merges.filter((m) => cols.some((c) => c >= m.startColumnIndex && c < m.endColumnIndex));
  let row = startRow;
  // แต่ละรอบเลื่อนพ้นเซลล์รวมอย่างน้อย 1 ช่วง จึงจบภายในจำนวนเซลล์รวม
  for (let i = 0; i <= hit.length; i++) {
    const first0 = row - 1;
    const end0 = first0 + Math.max(rows, 1);
    const clash = hit.filter((m) => m.startRowIndex < end0 && m.endRowIndex > first0);
    if (!clash.length) return row;
    row = Math.max(...clash.map((m) => m.endRowIndex)) + 1;
  }
  return row;
}

export function slotRow(pkg: Pick<ParsedPackage, "rowNumber">, index: number): number {
  return pkg.rowNumber + index;
}

/** แพ็กเกจนี้ขยายช่องเพิ่มได้ไหม: รู้ Unit = ยังไม่ถึง Unit; ไม่รู้ Unit = เฉพาะแพ็กเกจสุดท้าย */
export function mayGrow(pkg: Pick<ParsedPackage, "units" | "slots">, isLast: boolean): boolean {
  return pkg.units != null ? pkg.slots.length < pkg.units : isLast;
}

export interface SlotPlan {
  /** แถวในชีทที่ช่องนี้อยู่ (เริ่มที่ 1) */
  row: number;
  /** ต้องต่อท้ายตารางกี่แถวก่อนเขียน */
  appendRows: number;
  /** ต้องแทรก 1 แถวก่อนแถวนี้ (index เริ่มที่ 0 ของ API) — null = ไม่ต้องแทรก */
  insertAt0: number | null;
}

/** ตัดสินว่าช่อง index เขียนได้ที่ไหน (null = ไม่มีช่องนี้) */
export function planSlot(pkg: ParsedPackage, next: Pick<ParsedPackage, "rowNumber"> | null, index: number, gridRows: number): SlotPlan | null {
  if (!Number.isInteger(index) || index < 0) return null;
  const row = slotRow(pkg, index);
  if (index < pkg.slots.length) return { row, appendRows: Math.max(0, row - gridRows), insertAt0: null };
  if (index !== pkg.slots.length || !mayGrow(pkg, !next)) return null;
  if (!next) return { row, appendRows: Math.max(0, row - gridRows), insertAt0: null };
  // แพ็กเกจกลาง: ถ้ามีแถวว่างในก้อนอยู่แล้วใช้เลย ไม่งั้นแทรกก่อนแพ็กเกจถัดไป
  if (row < next.rowNumber) return { row, appendRows: 0, insertAt0: null };
  return { row, appendRows: 0, insertAt0: next.rowNumber - 1 };
}

export interface BlockPlan { appendRows: number; insertAt0: number | null; insertCount: number; newRowCount: number }

/** ขยายก้อนแพ็กเกจให้มีแถวเท่าจำนวน Unit ใหม่ (ไม่เคยลดแถว) */
export function planBlockGrowth(pkg: ParsedPackage, next: Pick<ParsedPackage, "rowNumber"> | null, gridRows: number, newUnits: number): BlockPlan {
  const have = Math.max(pkg.rowCount, pkg.slots.length, 1);
  if (newUnits <= have) return { appendRows: 0, insertAt0: null, insertCount: 0, newRowCount: have };
  if (!next) {
    return { appendRows: Math.max(0, pkg.rowNumber + newUnits - 1 - gridRows), insertAt0: null, insertCount: 0, newRowCount: newUnits };
  }
  return { appendRows: 0, insertAt0: next.rowNumber - 1, insertCount: newUnits - have, newRowCount: newUnits };
}

// ───────────────────────── คำสั่งเชิงโครงสร้าง ─────────────────────────

export function appendRowsRequest(sheetId: number, length: number): object {
  return { appendDimension: { sheetId, dimension: "ROWS", length } };
}

export function appendColumnsRequest(sheetId: number, length: number): object {
  return { appendDimension: { sheetId, dimension: "COLUMNS", length } };
}

export function insertRowsRequest(sheetId: number, startIndex0: number, count: number): object {
  return { insertDimension: { range: { sheetId, dimension: "ROWS", startIndex: startIndex0, endIndex: startIndex0 + count }, inheritFromBefore: true } };
}

/** รวมเซลล์คอลัมน์ข้อมูลแพ็กเกจ (Type..EXP. รวม URL) ตลอดก้อน — คืน [] เมื่อก้อนมีแถวเดียว */
export function mergePackageRequests(
  sheetId: number, columns: QuotaColumns, firstRow: number, rows: number, skip: readonly QuotaPackageField[] = [],
): object[] {
  if (rows <= 1) return [];
  const out: object[] = [];
  for (const f of QUOTA_PACKAGE_FIELDS) {
    const c = columns[f];
    if (c === undefined || skip.includes(f)) continue;
    out.push({
      mergeCells: {
        range: { sheetId, startRowIndex: firstRow - 1, endRowIndex: firstRow - 1 + rows, startColumnIndex: c, endColumnIndex: c + 1 },
        mergeType: "MERGE_ALL",
      },
    });
  }
  return out;
}

/** ช่องที่เป็นของทั้งกลุ่ม vendor (เขียนครั้งเดียวที่แถวแรกของกลุ่ม) — ที่เหลือ (Website / ราคา / Unit) เป็นของแต่ละเว็บ */
export const VENDOR_GROUP_FIELDS: readonly QuotaPackageField[] = ["type", "website", "start", "expire"];

function mergeColumnRequest(sheetId: number, col: number, firstRow: number, rows: number): object {
  return {
    mergeCells: {
      range: { sheetId, startRowIndex: firstRow - 1, endRowIndex: firstRow - 1 + rows, startColumnIndex: col, endColumnIndex: col + 1 },
      mergeType: "MERGE_ALL",
    },
  };
}

/**
 * รวมเซลล์ของกลุ่ม vendor ที่เพิ่งเขียน: Type / ชื่อ vendor / Start / EXP. ตลอดทั้งกลุ่ม
 * และ Website / ราคา / Unit ตลอดแถวของแต่ละเว็บ (เว็บที่มี 1 Unit ไม่ต้องรวม)
 */
export function vendorGroupMergeRequests(
  sheetId: number, columns: QuotaColumns, firstRow: number, sites: readonly Pick<QuotaGroupSite, "units">[],
): object[] {
  const total = sites.reduce((n, s) => n + s.units, 0);
  const out: object[] = [];
  if (total > 1) {
    for (const f of VENDOR_GROUP_FIELDS) {
      const c = columns[f];
      if (c !== undefined) out.push(mergeColumnRequest(sheetId, c, firstRow, total));
    }
  }
  let row = firstRow;
  for (const s of sites) {
    if (s.units > 1) {
      for (const f of QUOTA_PACKAGE_FIELDS) {
        const c = columns[f];
        if (c !== undefined && !VENDOR_GROUP_FIELDS.includes(f)) out.push(mergeColumnRequest(sheetId, c, row, s.units));
      }
    }
    row += s.units;
  }
  return out;
}

/** แพ็กเกจที่ใช้เซลล์ชื่อ vendor ร่วมกับก้อนบน (ช่อง Website ของแถวแรกว่าง แต่มี URL ของเว็บ) */
function inheritsVendor(p: Pick<ParsedPackage, "websiteText" | "siteUrl">): boolean {
  return p.websiteText.trim() === "" && p.siteUrl.trim() !== "";
}

/**
 * ก้อน vendor ที่ pkg อยู่ (หลายแพ็กเกจใต้เซลล์ชื่อ vendor ที่รวมไว้เซลล์เดียว): แถวแรกของแพ็กเกจที่มีชื่อ vendor
 * ถึงแถวสุดท้ายของแพ็กเกจสุดท้ายที่สืบชื่อ vendor — null = แพ็กเกจนี้มีเซลล์ชื่อ vendor ของตัวเอง
 */
export function vendorBlock(
  pkg: Pick<ParsedPackage, "rowNumber">,
  packages: Pick<ParsedPackage, "rowNumber" | "rowCount" | "slots" | "websiteText" | "siteUrl">[],
): { firstRow: number; lastRow: number } | null {
  const sorted = [...packages].sort((a, b) => a.rowNumber - b.rowNumber);
  const i = sorted.findIndex((p) => p.rowNumber === pkg.rowNumber);
  if (i < 0) return null;
  let s = i;
  while (s > 0 && inheritsVendor(sorted[s])) s--;
  let e = i;
  while (e + 1 < sorted.length && inheritsVendor(sorted[e + 1])) e++;
  if (s === e) return null;
  return { firstRow: sorted[s].rowNumber, lastRow: blockLastRow(sorted[e]) };
}

/** รวมเซลล์ชื่อ vendor ใหม่ให้คลุม firstRow..lastRow (ยกเลิกการรวมเดิมในช่วงนั้นก่อน — การรวมทับบางส่วน Google ไม่รับ) */
export function vendorMergeRequests(sheetId: number, col: number, firstRow: number, lastRow: number): object[] {
  if (lastRow <= firstRow) return [];
  const range = { sheetId, startRowIndex: firstRow - 1, endRowIndex: lastRow, startColumnIndex: col, endColumnIndex: col + 1 };
  return [{ unmergeCells: { range } }, { mergeCells: { range, mergeType: "MERGE_ALL" } }];
}

/**
 * ตรวจการแก้แพ็กเกจที่ใช้เซลล์ร่วมกับแพ็กเกจอื่น ก่อนแตะชีท — คืน edit ที่ตัดช่องที่ไม่ได้เปลี่ยนออก หรือ throw 400
 * - แพ็กเกจในกลุ่มที่ช่อง Unit เป็นยอดรวมของกลุ่ม (groupHeadRow): แก้ Unit ผ่านระบบไม่ได้
 * - แพ็กเกจที่สืบชื่อ vendor จากแถวบน: เซลล์ชื่อ vendor (และ Type / Start / EXP. ที่สืบค่ามา) ของแถวนี้อยู่ใต้เซลล์รวม
 *   เขียนไม่ได้ และล้าง Website ไม่ได้ (แถวจะหลุดจากกลุ่ม)
 * - แพ็กเกจที่แพ็กเกจถัดไปสืบชื่อ vendor: ล้างชื่อ vendor ไม่ได้ (แพ็กเกจข้างใต้จะเปลี่ยน vendor ตาม)
 */
export function guardPackageEdit(
  pkg: Pick<ParsedPackage, "groupHeadRow" | "inheritedFields" | "units" | "websiteText" | "siteUrl" | "type" | "startDate" | "expireDate">,
  next: Pick<ParsedPackage, "websiteText" | "siteUrl"> | null,
  edit: QuotaPackageInput,
): QuotaPackageInput {
  const out: QuotaPackageInput = { ...edit };
  const filled = (v: unknown) => typeof v === "string" && v.trim() !== "";
  if (pkg.groupHeadRow !== undefined && out.units !== undefined) {
    if (out.units !== pkg.units) {
      throw new QuotaError(400, "แพ็กเกจนี้อยู่ในกลุ่ม vendor ที่ช่อง Unit ในชีทเป็นยอดรวมของทั้งกลุ่ม — แก้จำนวน Unit ในชีทโดยตรง");
    }
    delete out.units;
  }
  if (inheritsVendor(pkg)) {
    if (filled(out.websiteText)) {
      throw new QuotaError(400, "แพ็กเกจนี้ใช้ชื่อ vendor ร่วมกับแถวบน (เซลล์รวม) — แก้ชื่อ vendor ที่แพ็กเกจแรกของกลุ่ม");
    }
    delete out.websiteText;
    if (out.siteUrl !== undefined && !filled(out.siteUrl)) {
      throw new QuotaError(400, "ล้าง Website ของแพ็กเกจนี้ไม่ได้ เพราะแถวนี้ใช้ชื่อ vendor ร่วมกับแถวบน — ลบแถวในชีทโดยตรง");
    }
    const shared: Array<[QuotaPackageField, "type" | "startDate" | "expireDate", string]> = [
      ["type", "type", pkg.type], ["start", "startDate", pkg.startDate ?? ""], ["expire", "expireDate", pkg.expireDate ?? ""],
    ];
    for (const [field, key, current] of shared) {
      if (out[key] === undefined || !pkg.inheritedFields?.includes(field)) continue;
      if (cleanText(out[key]) !== current.trim()) {
        throw new QuotaError(400, `${QUOTA_HEADERS[field]} ของแพ็กเกจนี้ใช้ค่าร่วมกับแพ็กเกจแรกของกลุ่ม vendor — แก้ที่แพ็กเกจแรกของกลุ่ม`);
      }
      delete out[key];
    }
  } else if (next && inheritsVendor(next) && out.websiteText !== undefined && !filled(out.websiteText)) {
    throw new QuotaError(400, "ล้างชื่อ vendor ไม่ได้ เพราะแพ็กเกจถัดไปใช้ชื่อ vendor จากช่องนี้");
  }
  return out;
}

/**
 * ช่องของก้อน vendor ที่ใช้เซลล์ร่วมกันทั้งก้อน: ชื่อ vendor เสมอ และ Type / Start / EXP. เมื่อทุกแพ็กเกจที่สืบชื่อ vendor
 * ในก้อนสืบค่าช่องนั้นจากหัวก้อนด้วย (เซลล์ของตัวเองว่าง) — ใช้ตอนขยายแถวเพื่อรวมเซลล์ร่วมใหม่ให้คลุมแถวที่เพิ่ม
 */
export function vendorBlockSharedFields(
  pkg: Pick<ParsedPackage, "rowNumber">,
  packages: Pick<ParsedPackage, "rowNumber" | "rowCount" | "slots" | "websiteText" | "siteUrl" | "inheritedFields">[],
): QuotaPackageField[] {
  const blk = vendorBlock(pkg, packages);
  if (!blk) return [];
  const followers = packages.filter((p) => p.rowNumber > blk.firstRow && p.rowNumber <= blk.lastRow);
  const out: QuotaPackageField[] = ["website"];
  for (const f of ["type", "start", "expire"] as const) {
    if (followers.length && followers.every((p) => p.inheritedFields?.includes(f))) out.push(f);
  }
  return out;
}

/**
 * ตรวจหลังเขียนกลุ่ม vendor: อ่านแท็บกลับแล้วแต่ละเว็บต้องเป็นแพ็กเกจที่แถวของมัน มี Website และ Unit ตรงกับที่บันทึก
 * และแถวแรกต้องมีชื่อ vendor — ไม่ตรง = คืนคำเตือน (เช่นเซลล์ปลายทางอยู่ใต้เซลล์รวมเดิมของชีท ค่าที่เขียนจึงไม่ติด)
 */
export function verifyVendorGroup(
  packages: readonly Pick<ParsedPackage, "rowNumber" | "websiteText" | "siteUrl" | "units">[] | null | undefined,
  firstRow: number, vendor: string, sites: readonly QuotaGroupSite[],
): string | undefined {
  const norm = (v: unknown) => cleanText(v).replace(/\s+/g, " ").toLowerCase();
  const total = sites.reduce((n, x) => n + x.units, 0);
  const fail = (row: number) =>
    `เขียนกลุ่ม vendor ลงชีทแล้ว แต่อ่านกลับแถว ${row} ได้ไม่ตรงกับที่บันทึก — เปิดชีทตรวจแถว ${firstRow} ถึง ${firstRow + total - 1}`;
  let row = firstRow;
  for (let i = 0; i < sites.length; i++) {
    const p = packages?.find((x) => x.rowNumber === row);
    if (!p || norm(p.siteUrl) !== norm(sites[i].siteUrl) || p.units !== sites[i].units) return fail(row);
    if (i === 0 ? norm(p.websiteText) !== norm(vendor) : p.websiteText.trim() !== "") return fail(row);
    row += sites[i].units;
  }
  return undefined;
}

export const MERGE_SKIPPED_MSG = "ไม่ได้รวมเซลล์ของแพ็กเกจเพราะมีข้อมูลอยู่ในแถวถัดไป — จัดในชีทเองได้";

/**
 * มีข้อมูลในคอลัมน์ข้อมูลแพ็กเกจ (Type..EXP.) ของแถว firstRow..lastRow ไหม (เลขแถวเริ่มที่ 1 ตามที่เพิ่งอ่านมา)
 * การรวมเซลล์จะทิ้งค่าของทุกเซลล์ยกเว้นเซลล์บนสุด — เจอข้อมูล (ค่า หรือสูตร) = ต้องไม่รวม
 */
export function packageCellsHaveData(
  columns: QuotaColumns, firstRow: number, lastRow: number, rows: unknown[][], formulas?: unknown[][],
  only: readonly QuotaPackageField[] = QUOTA_PACKAGE_FIELDS,
): boolean {
  const has = (v: unknown) => v !== null && v !== undefined && String(v).trim() !== "";
  for (let r = firstRow; r <= lastRow; r++) {
    for (const f of only) {
      const c = columns[f];
      if (c === undefined) continue;
      if (has(rows[r - 1]?.[c]) || has(formulas?.[r - 1]?.[c])) return true;
    }
  }
  return false;
}

/** คัดลอกรูปแบบ + dropdown ของช่อง (คอลัมน์ Link URL..REMARK) จากแถวต้นแบบไปทั้งก้อนใหม่ */
export function copySlotFormatRequests(sheetId: number, columns: QuotaColumns, fromRow: number, toFirstRow: number, toRows: number): object[] {
  const cols = QUOTA_SLOT_FIELDS
    .map((f) => columns[f]).filter((c): c is number => c !== undefined);
  if (!cols.length) return [];
  const startColumnIndex = Math.min(...cols);
  const endColumnIndex = Math.max(...cols) + 1;
  const source = { sheetId, startRowIndex: fromRow - 1, endRowIndex: fromRow, startColumnIndex, endColumnIndex };
  const destination = { sheetId, startRowIndex: toFirstRow - 1, endRowIndex: toFirstRow - 1 + toRows, startColumnIndex, endColumnIndex };
  return ["PASTE_FORMAT", "PASTE_DATA_VALIDATION"].map((pasteType) => ({ copyPaste: { source, destination, pasteType } }));
}

/** แท็บว่างเปล่าทั้งหมดไหม */
export function isBlankGrid(rows: unknown[][]): boolean {
  return rows.every((r) => !Array.isArray(r) || r.every((c) => c == null || String(c).trim() === ""));
}

// ───────────────────────── เขียนทับข้อมูลเดิม ─────────────────────────

export const OVERWRITE_MSG = "การบันทึกนี้จะเขียนทับข้อมูลเดิมใน Google Sheet — ต้องยืนยันก่อน";

const DATE_FIELDS: ReadonlySet<QuotaField> = new Set<QuotaField>(["start", "expire", "publishedDate"]);

/** ค่าของเซลล์ในรูปที่เทียบกันได้ + ข้อความที่แสดงให้ผู้ใช้ (ชีทคืนวันที่เป็นเลข serial, Unit เป็นตัวเลข) */
function comparable(field: QuotaField | undefined, v: unknown): { cmp: string; text: string } {
  if (v === null || v === undefined) return { cmp: "", text: "" };
  if (field && DATE_FIELDS.has(field)) {
    const d = parseSheetDate(v);
    return { cmp: d.iso ?? d.text, text: d.text };
  }
  const text = String(v).trim();
  if (field === "unit" && text !== "" && Number.isFinite(Number(text))) return { cmp: String(Number(text)), text };
  return { cmp: text, text };
}

/**
 * เทียบเซลล์ที่จะเขียนกับค่าปัจจุบันในแท็บ (rows = ตารางดิบที่เพิ่งอ่านมา) — คืนเฉพาะเซลล์ที่มีข้อมูลอยู่แล้ว
 * และค่าใหม่ต่างจากเดิม (รวมการล้างช่อง) เซลล์ว่าง / ค่าเท่าเดิม / ช่วงหลายเซลล์ ไม่นับ
 * formulas = ตารางเดียวกันที่อ่านแบบ FORMULA (ไม่ส่ง = ไม่ตรวจสูตร): เซลล์ที่เป็นสูตร ("=...") นับว่ามีข้อมูลเสมอ
 * แม้ผลของสูตรจะว่างหรือเท่ากับค่าใหม่ เพราะการเขียนค่าทับจะทำให้สูตรหาย
 */
export function findOverwrites(tabTitle: string, columns: QuotaColumns, rows: unknown[][], updates: CellUpdate[], formulas?: unknown[][]): QuotaOverwrite[] {
  const fieldAt = new Map<string, QuotaField>();
  for (const f of QUOTA_FIELD_ORDER) {
    const c = columns[f];
    if (c !== undefined) fieldAt.set(columnLetter(c), f);
  }
  const out: QuotaOverwrite[] = [];
  for (const u of updates) {
    const m = /!([A-Z]+)(\d+)$/.exec(u.range);
    if (!m) continue; // ช่วงหลายเซลล์ (เช่น หัวตารางของแท็บว่าง)
    const letter = m[1];
    const row = parseInt(m[2], 10);
    let col = 0;
    for (const ch of letter) col = col * 26 + (ch.charCodeAt(0) - 64);
    const field = fieldAt.get(letter);
    const cell = `${letter}${row}`;
    const after = comparable(field, u.values[0]?.[0]);
    const formula = formulas?.[row - 1]?.[col - 1];
    if (typeof formula === "string" && formula.trim().startsWith("=")) {
      const text = formula.trim();
      out.push({
        tabTitle, cell, header: field ? QUOTA_HEADERS[field] : letter,
        oldValue: text, newValue: after.text,
        key: [tabTitle, cell, text, after.cmp].join("\u0001"),
      });
      continue;
    }
    const before = comparable(field, rows[row - 1]?.[col - 1]);
    if (before.cmp === "") continue;
    if (before.cmp === after.cmp) continue;
    out.push({
      tabTitle, cell, header: field ? QUOTA_HEADERS[field] : letter,
      oldValue: before.text, newValue: after.text,
      key: [tabTitle, cell, before.cmp, after.cmp].join("\u0001"),
    });
  }
  return out;
}

/** ไม่มีการเขียนทับ หรือผู้ใช้ยืนยันครบทุกเซลล์แล้ว = ผ่าน; ไม่งั้น throw 409 พร้อมรายการ (ยังไม่มีอะไรถูกเขียน) */
export function assertOverwritesApproved(overwrites: QuotaOverwrite[], approved: readonly string[] | undefined): void {
  if (!overwrites.length) return;
  const ok = new Set(approved ?? []);
  if (overwrites.every((o) => ok.has(o.key))) return;
  throw new QuotaError(409, OVERWRITE_MSG, { overwrites });
}

/** อ่านรายการ key ที่ผู้ใช้ยืนยันจาก body (ไม่ใช่ array ของ string = ไม่ยืนยันอะไร) */
export function readConfirmOverwrite(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v.filter((x): x is string => typeof x === "string").slice(0, 500);
}

// ───────────────────────── ลงเสร็จ (publish) ─────────────────────────

/** สะกดคำว่า "Published" ที่ชีทใช้อยู่ (ตัวพิมพ์/ช่องว่างตามที่เจอ) — ไม่เจอใช้ QUOTA_STATUS_PUBLISHED; เทียบด้วยตัวพิมพ์เล็กและตัดทุกอย่างที่ไม่ใช่ตัวอักษรออก */
export function publishedStatusSpelling(statuses: readonly string[]): string {
  for (const st of statuses) {
    if (typeof st !== "string") continue;
    const t = st.trim();
    if (t.toLowerCase().replace(/[^a-z]/g, "") === "published") return t;
  }
  return QUOTA_STATUS_PUBLISHED;
}

/** ตัวเลือก "Published" ใน dropdown ของเซลล์ Status (สะกดตามที่ชีทตั้งไว้) — dropdown ไม่มีตัวเลือกนี้ = null */
export function publishedStatusFromOptions(options: readonly string[]): string | null {
  for (const o of options) {
    if (typeof o !== "string") continue;
    const t = o.trim();
    const k = t.toLowerCase().replace(/[^a-z]/g, "");
    if (k === "published" || k === "publish") return t;
  }
  return null;
}

/**
 * เซลล์ที่ต้องเขียนเมื่อคำขอที่ผูกกับช่องนี้ถูกทำเครื่องหมายว่าเสร็จ
 * - Link URL: เขียนเมื่อเซลล์ว่าง; เท่ากับ liveUrl อยู่แล้วไม่แตะ; มีลิงก์อื่นอยู่ = ไม่เขียนอะไรเลย และ skipped = ["Link URL มีลิงก์อื่นอยู่แล้ว"]
 * - Published Date: เขียน (วันนี้ รูปแบบ "long" เหมือน slotUpdates) เฉพาะเมื่อเซลล์ว่าง
 * - Status: เขียน publishedStatus เฉพาะเมื่อเซลล์ว่างหรือเป็น On Process (ค่าที่การจองเขียน); ตรงกับ /publish/i อยู่แล้วไม่แตะ;
 *   สถานะอื่นที่คนกรอกไว้ไม่เขียนทับ และ skipped ได้ `Status เป็น "<ค่า>" ระบบไม่เปลี่ยนให้`
 * - คอลัมน์ที่ชีทไม่มีข้ามเงียบ ๆ ยกเว้น Link URL หาย = skipped "ชีทไม่มีคอลัมน์ Link URL" และไม่เขียนอะไรเลย
 * - เซลล์ปลายทางที่เป็นสูตร (formulas[row-1][col] ขึ้นต้น "=") ไม่เขียน; skipped ได้ `${หัวคอลัมน์} เป็นสูตร`
 */
export function publishSlotUpdates(
  tab: string,
  columns: QuotaColumns,
  row: number,
  current: { linkUrl: string; publishedText: string; status: string },
  input: { liveUrl: string; today: string; publishedStatus: string },
  formulas?: unknown[][],
): { updates: CellUpdate[]; skipped: string[] } {
  const updates: CellUpdate[] = [];
  const skipped: string[] = [];
  if (columns.linkUrl === undefined) return { updates, skipped: ["ชีทไม่มีคอลัมน์ Link URL"] };

  const isFormula = (field: QuotaField): boolean => {
    const c = columns[field];
    if (c === undefined) return false;
    const f = formulas?.[row - 1]?.[c];
    return typeof f === "string" && f.trim().startsWith("=");
  };
  const blank = (v: string): boolean => (typeof v === "string" ? v.trim() : "") === "";
  const liveUrl = cleanText(input.liveUrl);
  const curLink = typeof current.linkUrl === "string" ? current.linkUrl.trim() : "";
  if (curLink !== "" && curLink !== liveUrl) return { updates, skipped: ["Link URL มีลิงก์อื่นอยู่แล้ว"] };

  if (curLink === "") {
    if (isFormula("linkUrl")) skipped.push(`${QUOTA_HEADERS.linkUrl} เป็นสูตร`);
    else updates.push(cell(tab, columns, "linkUrl", row, liveUrl, "RAW"));
  }
  if (columns.publishedDate !== undefined && blank(current.publishedText)) {
    if (isFormula("publishedDate")) skipped.push(`${QUOTA_HEADERS.publishedDate} เป็นสูตร`);
    else updates.push(dateCell(tab, columns, "publishedDate", row, cleanText(input.today), "long", "Published Date"));
  }
  const curStatus = typeof current.status === "string" ? current.status.trim() : "";
  if (columns.status !== undefined && !/publish/i.test(curStatus)) {
    if (isFormula("status")) skipped.push(`${QUOTA_HEADERS.status} เป็นสูตร`);
    else if (curStatus !== "" && !isOnProcessStatus(curStatus)) {
      // สถานะที่คนกรอกเอง (ไม่ใช่ On Process ที่การจองเขียน) ระบบไม่เขียนทับ
      skipped.push(`${QUOTA_HEADERS.status} เป็น "${curStatus.slice(0, 40)}" ระบบไม่เปลี่ยนให้`);
    } else updates.push(cell(tab, columns, "status", row, cleanText(input.publishedStatus), "RAW"));
  }
  return { updates, skipped };
}

/**
 * การเขียนทับที่ยังต้องให้ผู้ใช้ยืนยัน เมื่อปล่อยการจองของคำขอตัวเอง:
 * เซลล์สูตร (oldValue ขึ้นต้น "=") และเซลล์อื่นที่ไม่ใช่ Clients / Status / ชื่อผู้จอง
 * Status นับว่าเป็นของการจองเฉพาะเมื่อยังเป็น On Process (ค่าที่การจองเขียน) — Status อื่น เช่น Published ระบบแยกไม่ได้ว่า
 * ใครเขียน (การปิดงานไม่เขียนทับ Published ที่คนพิมพ์ไว้ก่อน) จึงต้องยืนยันก่อนล้าง
 */
export function releaseOverwritesNeedingApproval(overwrites: QuotaOverwrite[]): QuotaOverwrite[] {
  const own = new Set<string>([QUOTA_HEADERS.client, QUOTA_HEADERS.status, QUOTA_HEADERS.booker]);
  return overwrites.filter((o) =>
    o.oldValue.trim().startsWith("=") || !own.has(o.header) || (o.header === QUOTA_HEADERS.status && !isOnProcessStatus(o.oldValue)));
}
