/**
 * โควต้า Backlink สองทาง (เซิร์ฟเวอร์เท่านั้น) — Google Sheet คือที่เก็บจริง ฐานข้อมูลเป็นแค่สำเนา (cache)
 * ทุกคำสั่งเขียน: อ่านแท็บสดจากชีท → parse → หาแพ็กเกจ/ช่อง → เขียนชีท → อ่านกลับ → อัปเดต cache → คืน view
 * เขียนชีทไม่สำเร็จ = ไม่บันทึกอะไรลง DB (การจอง: จองช่องใน DB ก่อนเพื่อกันจองซ้อน แล้วถอนคืนถ้าเขียนชีทไม่ผ่าน)
 * แพ็กเกจที่หายไปจากชีทไม่ถูกลบเอง — ติดป้าย stale ไว้ให้ผู้จัดการลบ (ชีทอาจแค่อยู่ระหว่างแก้)
 */
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { getServiceIdentity } from "@/lib/google-auth";
import { isApprover } from "./types";
import type { StaffCtx } from "./server";
import { findProject, isMissingTable } from "./projects";
import {
  clientEqualsProject, clientFromOptions, clientMatchesProject, hasRequestMarker, isOnProcessStatus, linkedReservationNote, quotaOptionsForProject, requestIdFromNote, requestLinkKind, requestMarker, requestReservationNote,
  sheetClientForProject, stripRequestMarker, unlinkedReservationNote, type QuotaRequestProject,
} from "./quota-request";
import { parseSpreadsheetId } from "./sheet-tables";
import { SHEET_VALIDATION_MESSAGE, sheetErrorMessage } from "./sheet-sync";
import { columnLetter, isQuotaTabCandidate, packageStats, parseQuotaTab } from "./quota-sheet";
import type { CellListOptions, SheetsPort, SheetTabInfo } from "./quota-sheets-port";
import {
  QUOTA_DEFAULT_STATUSES, QUOTA_FIELD_ORDER, QUOTA_HEADERS, QUOTA_STATUS_IN_PROCESS,
  type ParsedPackage, type ParsedTab, type QuotaColumns, type QuotaPackageInput, type QuotaPackageView,
  type QuotaReservationInput, type QuotaReservationView, type QuotaSheetLink, type QuotaSlotField, type QuotaSlotInput, type QuotaSlotView,
  type QuotaSourceView, type QuotaTotals, type QuotaView, type QuotaWriteResult, type SheetSourcesView,
} from "./quota-types";
import {
  BOOKER_COLUMN_MISSING_MSG, MERGE_SKIPPED_MSG, QuotaError, assertOverwritesApproved, bookerUpdate, findOverwrites, appendColumnsRequest, appendRowsRequest, checkUnits, cleanText, copySlotFormatRequests, insertRowsRequest,
  isBlankGrid, matchPackages, mergePackageRequests, newPackageStartRow, startRowBelowMerges, vendorBlock, vendorMergeRequests, packageCellsHaveData, packageFingerprint, packageUpdates, planBlockGrowth, planSlot, mayGrow,
  groupUnits, guardPackageEdit, vendorBlockSharedFields, vendorGroupMergeRequests, vendorGroupUpdates, verifyVendorGroup,
  publishSlotUpdates, publishedStatusFromOptions, publishedStatusSpelling, releaseOverwritesNeedingApproval,
  reservationClearUpdates, slotUpdates, standardHeaderUpdate, type CellUpdate, type SlotPlan,
} from "./quota-write";

export { QuotaError } from "./quota-write";

export interface QuotaDeps {
  port: SheetsPort;
  /** ใส่เองได้ (เทส) — ไม่ใส่ = อ่านจาก getServiceIdentity() */
  serviceEmail?: string;
  /** key ของเซลล์ที่ผู้ใช้กดยืนยันให้เขียนทับแล้ว (จาก popup) — ไม่ส่ง = ยังไม่ยืนยันอะไรเลย */
  confirmOverwrite?: string[];
}

export const QUOTA_MISSING_TABLE_MSG = "ยังไม่ได้สร้างตารางโควต้า — ให้ผู้ดูแลรัน scripts/sql/add-blm-quota-asana-tables.sql ใน Supabase";
const NOT_FOUND = "ไม่พบรายการ";
const STALE_MSG = "ไม่พบแพ็กเกจนี้ในชีทแล้ว — โหลดใหม่";
const PACKAGE_CHANGED_MSG = "ข้อมูลแพ็กเกจในชีทเปลี่ยนไปจากที่แสดง — โหลดใหม่แล้วลองอีกครั้ง";
const SLOT_TAKEN_MSG = "ช่องนี้เพิ่งถูกจอง — โหลดใหม่แล้วลองอีกครั้ง";
/** การจองที่เพิ่งสร้าง (ชีทอาจยังเขียนไม่เสร็จ / ยังอ่านกลับไม่ทัน) ไม่ถูกกวาดทิ้งภายในเวลานี้ */
export const RESERVATION_GRACE_MS = 60_000;

type SourceRow = NonNullable<Awaited<ReturnType<typeof prisma.blmSheetSource.findFirst>>>;
type PackageRow = NonNullable<Awaited<ReturnType<typeof prisma.blmQuotaPackage.findFirst>>>;

// ───────────────────────── ตัวช่วยทั่วไป ─────────────────────────

function missingTable(): QuotaError {
  return new QuotaError(503, QUOTA_MISSING_TABLE_MSG, { tableMissing: true });
}

/** unique ชน (Prisma P2002) — ดูจาก code เพราะ import Prisma แบบ type เท่านั้น */
function isUniqueViolation(e: unknown): boolean {
  return typeof e === "object" && e !== null && (e as { code?: unknown }).code === "P2002";
}

/** เพิ่ม/แก้ไข/ลบแพ็กเกจ = ผู้จัดการเท่านั้น (แก้ช่อง / จอง / ดึงชีท ทำได้ทุกคนในทีม) */
function requireManager(ctx: StaffCtx, action: string): void {
  if (!isApprover(ctx.role)) throw new QuotaError(403, `ไม่มีสิทธิ์${action} — ทำได้เฉพาะ Admin / SEO Manager`);
}

/** ครอบคำสั่ง DB: ตารางไม่มี → QuotaError 503 */
async function db<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (isMissingTable(e)) throw missingTable();
    throw e;
  }
}

let emailCache: { at: number; email: string } | null = null;
async function serviceEmail(deps?: QuotaDeps): Promise<string> {
  if (deps?.serviceEmail !== undefined) return deps.serviceEmail;
  if (emailCache && Date.now() - emailCache.at < 5 * 60_000) return emailCache.email;
  try {
    const email = (await getServiceIdentity()).email;
    emailCache = { at: Date.now(), email };
    return email;
  } catch {
    return "";
  }
}

/** แปลง error จาก Google เป็น QuotaError ภาษาไทย (QuotaError เดิมผ่านไปเฉย ๆ) */
async function sheetFail(e: unknown, deps: QuotaDeps): Promise<QuotaError> {
  if (e instanceof QuotaError) return e;
  if (isMissingTable(e)) return missingTable();
  return new QuotaError(502, sheetErrorMessage(e, await serviceEmail(deps)));
}

async function sheetCall<T>(deps: QuotaDeps, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    throw await sheetFail(e, deps);
  }
}

/** วันนี้ตามเวลาไทย YYYY-MM-DD */
export function todayBangkok(now: Date = new Date()): string {
  return now.toLocaleDateString("en-CA", { timeZone: "Asia/Bangkok" });
}

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** รวมคำเตือนหลายข้อเป็นข้อความเดียว (ข้ามที่ว่าง) — ไม่มีเลย = undefined */
function joinWarnings(...parts: (string | undefined)[]): string | undefined {
  const w = parts.filter((x): x is string => !!x);
  return w.length ? w.join(" · ") : undefined;
}

function tabList(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

async function findSource(orgId: string, id: string): Promise<SourceRow> {
  const s = await db(() => prisma.blmSheetSource.findFirst({ where: { id, organizationId: orgId } }));
  if (!s) throw new QuotaError(404, NOT_FOUND);
  return s;
}

async function findPackage(orgId: string, id: string): Promise<{ row: PackageRow; source: SourceRow }> {
  const row = await db(() => prisma.blmQuotaPackage.findFirst({ where: { id, organizationId: orgId } }));
  if (!row) throw new QuotaError(404, NOT_FOUND);
  const source = await findSource(orgId, row.sourceId);
  return { row, source };
}

/** แพ็กเกจสำหรับคำสั่งเขียน: แพ็กเกจที่ไม่พบในชีทแล้ว (stale) เขียนไม่ได้ */
async function findLivePackage(orgId: string, id: string): Promise<{ row: PackageRow; source: SourceRow }> {
  const found = await findPackage(orgId, id);
  if (found.row.stale) throw new QuotaError(409, STALE_MSG);
  return found;
}

// ───────────────────────── cache: อัปเดตจากแท็บที่อ่านมา ─────────────────────────

async function deletePackages(ids: string[]): Promise<void> {
  if (!ids.length) return;
  await prisma.blmQuotaReservation.deleteMany({ where: { packageId: { in: ids } } });
  await prisma.blmQuotaPackage.deleteMany({ where: { id: { in: ids } } });
}

/**
 * อัปเดต cache ของ 1 แท็บจากที่เพิ่งอ่านมา
 * - จับคู่แถวเดิมกับแพ็กเกจในชีทด้วย key + ลายนิ้วมือ (matchPackages): ก้อนที่ถูกเลื่อนตำแหน่งยังเป็นแถวเดิม การจองจึงตามไปด้วย
 * - แพ็กเกจที่หายไป (รวมแท็บที่อ่านหัวตารางไม่ได้): ไม่ลบ ติดป้าย stale เก็บการจองไว้ — กลับมาเมื่อไรก็เลิก stale เอง
 * - การจองที่ช่องในชีทไม่ถูกใช้แล้ว: ลบ ยกเว้นที่เพิ่งสร้างไม่เกิน RESERVATION_GRACE_MS
 */
async function applyTab(orgId: string, sourceId: string, tabTitle: string, parsed: ParsedTab | null): Promise<void> {
  try {
    await applyTabOnce(orgId, sourceId, tabTitle, parsed);
  } catch (e) {
    // อีกคำสั่งหนึ่งอัปเดตแท็บเดียวกันพร้อมกันจน key ชน → อ่านสถานะล่าสุดแล้วทำซ้ำ 1 ครั้ง
    if (!isUniqueViolation(e)) throw e;
    await applyTabOnce(orgId, sourceId, tabTitle, parsed);
  }
}

async function applyTabOnce(orgId: string, sourceId: string, tabTitle: string, parsed: ParsedTab | null): Promise<void> {
  const existing = await prisma.blmQuotaPackage.findMany({
    where: { sourceId, tabTitle }, orderBy: [{ ordinal: "asc" }, { createdAt: "asc" }],
    select: { id: true, packageKey: true, data: true, stale: true },
  });
  const pkgs = parsed?.packages ?? [];
  const m = matchPackages(
    existing.map((e) => ({ key: e.packageKey, fingerprint: packageFingerprint(e.data), stale: e.stale })),
    pkgs.map((p) => ({ key: p.key, fingerprint: packageFingerprint(p) })),
  );
  const freshKeys = new Set(pkgs.map((p) => p.key));
  // ทุกขั้นอยู่ใน transaction เดียว: key สลับกันได้ จึงย้ายไป key ชั่วคราวก่อน ไม่ให้ชน unique (sourceId, packageKey)
  // key ชั่วคราว/key ที่พักไว้ไม่มี "#" จึงไม่มีทางซ้ำกับ key จริง (`แท็บ#ลำดับ`)
  const ops: Prisma.PrismaPromise<unknown>[] = [];
  for (const o of m.unmatchedOld) {
    const e = existing[o];
    const park = freshKeys.has(e.packageKey); // key เดิมกำลังจะเป็นของก้อนอื่น
    if (e.stale && !park) continue;
    ops.push(prisma.blmQuotaPackage.update({ where: { id: e.id }, data: { stale: true, ...(park ? { packageKey: `~stale~${e.id}` } : {}) } }));
  }
  for (const [o, n] of m.pairs) {
    const e = existing[o];
    if (e.packageKey !== pkgs[n].key) ops.push(prisma.blmQuotaPackage.update({ where: { id: e.id }, data: { packageKey: `~tmp~${e.id}` } }));
  }
  if (parsed) {
    const columns = parsed.columns as unknown as Prisma.InputJsonValue;
    const fields = (p: ParsedPackage) => ({
      packageKey: p.key, tabTitle, ordinal: p.ordinal, headerRow: parsed.headerRow, columns,
      data: p as unknown as Prisma.InputJsonValue, stale: false,
    });
    for (const [o, n] of m.pairs) ops.push(prisma.blmQuotaPackage.update({ where: { id: existing[o].id }, data: fields(pkgs[n]) }));
    for (const n of m.unmatchedNew) ops.push(prisma.blmQuotaPackage.create({ data: { organizationId: orgId, sourceId, ...fields(pkgs[n]) } }));
  }
  if (ops.length) await prisma.$transaction(ops);

  // การจองของแพ็กเกจที่ยังอยู่: ช่องในชีทไม่ถูกใช้แล้ว = ลบ (เว้นที่เพิ่งสร้าง — ชีทอาจยังเขียนไม่เสร็จ)
  const live = new Map(m.pairs.map(([o, n]) => [existing[o].id, pkgs[n]]));
  if (!live.size) return;
  const res = await prisma.blmQuotaReservation.findMany({
    where: { packageId: { in: Array.from(live.keys()) }, createdAt: { lt: new Date(Date.now() - RESERVATION_GRACE_MS) } },
    select: { id: true, packageId: true, slotIndex: true },
  });
  const dead = res.filter((r) => !live.get(r.packageId)?.slots[r.slotIndex]?.used).map((r) => r.id);
  if (dead.length) await prisma.blmQuotaReservation.deleteMany({ where: { id: { in: dead } } });
}

// ───────────────────────── อ่านแท็บสด ─────────────────────────

interface FreshTab {
  tab: SheetTabInfo;
  rows: unknown[][];
  /** ตารางเดียวกันอ่านแบบ FORMULA — เซลล์ที่เป็นสูตรได้ข้อความสูตร ใช้ตรวจก่อนเขียนทับ / ก่อนรวมเซลล์ */
  formulas: unknown[][];
  parsed: ParsedTab | null;
}

async function freshTab(source: SourceRow, tabTitle: string, deps: QuotaDeps): Promise<FreshTab> {
  return sheetCall(deps, async () => {
    // ดูก่อนว่าแท็บยังอยู่ — อ่านค่าจากแท็บที่ถูกลบ/เปลี่ยนชื่อ Google ตอบ error ซึ่งจะกลายเป็น 502 ที่ผู้ใช้แก้เองไม่ได้
    const ss = await deps.port.getSpreadsheet(source.spreadsheetId);
    const tab = ss.tabs.find((t) => t.title === tabTitle);
    if (!tab) throw new QuotaError(404, "ไม่พบแท็บนี้ในชีทแล้ว — ดึงข้อมูลชีทใหม่");
    const [values, formulas] = await Promise.all([
      deps.port.readTabs(source.spreadsheetId, [tabTitle]),
      deps.port.readTabs(source.spreadsheetId, [tabTitle], { render: "FORMULA" }),
    ]);
    const grid = values[tabTitle] ?? [];
    return { tab, rows: grid, formulas: formulas[tabTitle] ?? [], parsed: parseQuotaTab(tabTitle, grid) };
  });
}

type Located = { parsed: ParsedTab; pkg: ParsedPackage; next: ParsedPackage | null };

/** หาแพ็กเกจในแท็บสดด้วยลำดับ แล้วยืนยันด้วยลายนิ้วมือว่าเป็นก้อนเดียวกับที่ cache (= ที่หน้าจอแสดง) */
function locate(fresh: FreshTab, row: PackageRow): Located {
  if (!fresh.parsed) throw new QuotaError(409, "แท็บนี้ไม่มีหัวตารางโควต้าแล้ว — โหลดใหม่");
  const i = fresh.parsed.packages.findIndex((p) => p.ordinal === row.ordinal);
  if (i < 0) throw new QuotaError(409, STALE_MSG);
  const pkg = fresh.parsed.packages[i];
  // ลำดับเดิมแต่ไม่ใช่ก้อนเดิม (มีคนแทรก/ลบ/แก้แพ็กเกจในชีท) → ห้ามเขียน ไม่งั้นข้อมูลไปลงผิดแพ็กเกจ
  if (packageFingerprint(pkg) !== packageFingerprint(row.data)) throw new QuotaError(409, PACKAGE_CHANGED_MSG);
  return { parsed: fresh.parsed, pkg, next: fresh.parsed.packages[i + 1] ?? null };
}

/** locate — ถ้าชีทไม่ตรงกับ cache (409) อัปเดต cache ให้ตรงชีทก่อนแจ้ง ผู้ใช้โหลดใหม่แล้วเห็นของจริงทันที */
async function locateOrSync(ctx: StaffCtx, source: SourceRow, fresh: FreshTab, row: PackageRow): Promise<Located> {
  try {
    return locate(fresh, row);
  } catch (e) {
    if (e instanceof QuotaError && e.status === 409) await applyTab(ctx.orgId, source.id, row.tabTitle, fresh.parsed).catch(() => {});
    throw e;
  }
}

/** อ่านแท็บกลับ → อัปเดต cache → คืน view ล่าสุด */
async function finish(
  ctx: StaffCtx, source: SourceRow, tabTitle: string, deps: QuotaDeps, warning?: string, warningLink?: QuotaSheetLink,
): Promise<QuotaWriteResult> {
  const rows = await sheetCall(deps, () => deps.port.readTabs(source.spreadsheetId, [tabTitle]));
  const parsed = parseQuotaTab(tabTitle, rows[tabTitle] ?? []);
  await db(() => applyTab(ctx.orgId, source.id, tabTitle, parsed));
  const view = await loadQuotaView(ctx, deps);
  return warning ? { view, warning, ...(warningLink ? { warningLink } : {}) } : { view };
}

// ───────────────────────── dropdown ของคอลัมน์ Clients ─────────────────────────
// ลูกค้าเจ้าใหม่ที่ยังไม่มีใน dropdown: เซลล์จะขึ้น invalid และไม่มีสี chip. Sheets API ตั้งสีของตัวเลือกไม่ได้ และการเขียน
// validation rule ใหม่ทำให้สีเดิมของทั้งคอลัมน์หาย — ระบบจึงไม่แตะ rule เลย (คำสั่งเจ้าของ 2026-12-09: อ่านอย่างเดียว
// แล้วเตือนให้คนเพิ่มชื่อในชีทเองครั้งเดียว พร้อมลิงก์เปิดชีทตรงเซลล์นั้น)

/** ลิงก์เปิดชีทตรงเซลล์ (สร้างจาก spreadsheetId + sheetId ของแท็บ ไม่ใช้ URL ที่ผู้ใช้วางมา) */
function sheetCellLink(spreadsheetId: string, sheetId: number, a1Cell: string): QuotaSheetLink {
  return { url: `https://docs.google.com/spreadsheets/d/${encodeURIComponent(spreadsheetId)}/edit#gid=${sheetId}&range=${a1Cell}`, label: "เปิดชีท" };
}

function clientNotInDropdownMsg(client: string): string {
  return `ลูกค้า "${client.slice(0, 60)}" ยังไม่มีใน dropdown ของคอลัมน์ Clients ในชีท เซลล์จึงขึ้น invalid และยังไม่มีสี — เพิ่มชื่อนี้ใน dropdown พร้อมเลือกสี (ทำครั้งเดียว) กดปุ่ม "เปิดชีท"`;
}

interface ClientDropdownCheck {
  /** ชื่อที่ควรเขียน: ตัวสะกดของตัวเลือกใน dropdown ถ้ามีตัวที่ตรงกัน ไม่งั้นชื่อเดิม */
  client: string;
  warning?: string;
  link?: QuotaSheetLink;
}

/**
 * เทียบชื่อลูกค้ากับ dropdown ของเซลล์ Clients — อ่านอย่างเดียว ไม่แก้ rule ของชีท
 * - มีตัวเลือกที่ตรงกัน (หลัง normalize) = ใช้ตัวสะกดของชีท ไม่เตือน
 * - ไม่มีในรายการ = เขียนชื่อเดิมต่อ แล้วเตือนพร้อมลิงก์ ; dropdown แบบเข้ม (ปฏิเสธค่านอกรายการ) = 400 ก่อนแตะอะไร
 * - ไม่มี dropdown / อ่านไม่ได้ / รายการว่าง = ไม่เตือน การจองเดินต่อตามเดิม
 * targetRow = แถวที่จะเขียน ; probeRow = แถวที่ใช้อ่าน rule (แถวที่ยังไม่มีในชีทใช้แถวแรกของแพ็กเกจแทน)
 */
/** เวลารออ่าน dropdown สูงสุด — เกินนี้ถือว่าอ่านไม่ได้ การจองเดินต่อตามเดิม ไม่เตือน */
const DROPDOWN_PROBE_MS = 6_000;

async function checkClientDropdown(
  source: SourceRow, tab: SheetTabInfo, tabTitle: string, columns: QuotaColumns,
  rows: { target: number; probe: number }, client: string, deps: QuotaDeps,
): Promise<ClientDropdownCheck> {
  const col = columns.client;
  if (!client || col === undefined || !deps.port.readCellOptions) return { client };
  const letter = columnLetter(col);
  let list: CellListOptions | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), DROPDOWN_PROBE_MS); });
    list = await Promise.race([
      deps.port.readCellOptions(source.spreadsheetId, tabTitle, `${letter}${rows.probe}`),
      timeout,
    ]);
  } catch (e) {
    console.error("[quota] read Clients dropdown failed", e instanceof Error ? e.message : e);
    return { client };
  } finally {
    if (timer) clearTimeout(timer);
  }
  if (!list || !list.options.length) return { client };
  const option = clientFromOptions(client, list.options);
  if (option) return { client: option };
  const link = sheetCellLink(source.spreadsheetId, tab.sheetId, `${letter}${rows.target}`);
  if (list.strict && rows.probe === rows.target) {
    throw new QuotaError(400, `ลูกค้า "${client.slice(0, 60)}" ไม่อยู่ใน dropdown ของคอลัมน์ Clients และชีทตั้งให้ปฏิเสธค่านอกรายการ — เพิ่มชื่อนี้ใน dropdown ก่อนแล้วลองใหม่: ${link.url}`);
  }
  return { client, warning: clientNotInDropdownMsg(client), link };
}

/** แถวที่ใช้อ่าน dropdown ของช่อง: แถวที่ต้องแทรก/ต่อท้ายยังไม่มีในชีท จึงอ่านจากแถวแรกของแพ็กเกจ */
function dropdownRows(plan: SlotPlan, pkg: ParsedPackage): { target: number; probe: number } {
  const missing = plan.insertAt0 !== null || plan.appendRows > 0;
  return { target: plan.row, probe: missing ? pkg.rowNumber : plan.row };
}

/**
 * รวมเซลล์หลังขยายแพ็กเกจ: แพ็กเกจในก้อน vendor (vendor เดียวหลายเว็บ) ไม่รวมคอลัมน์ที่ใช้เซลล์ร่วมทั้งก้อน
 * (ชื่อ vendor และ Type / Start / EXP. ที่เว็บข้างใต้สืบค่าจากหัวก้อน) เฉพาะแถวของตัวเอง — การรวมทับเซลล์รวมของก้อนแค่บางส่วน
 * Google ปฏิเสธทั้งชุด — แต่รวมเซลล์ร่วมของทั้งก้อนใหม่ให้คลุมแถวที่เพิ่ม (added) ด้วย
 */
function growthMergeRequests(
  sheetId: number, columns: QuotaColumns, pkg: ParsedPackage, packages: ParsedPackage[], rows: number, added: number,
): object[] {
  const blk = columns.website !== undefined ? vendorBlock(pkg, packages) : null;
  if (!blk) return mergePackageRequests(sheetId, columns, pkg.rowNumber, rows);
  const shared = vendorBlockSharedFields(pkg, packages);
  const out = mergePackageRequests(sheetId, columns, pkg.rowNumber, rows, shared);
  for (const f of shared) {
    const c = columns[f];
    if (c !== undefined) out.push(...vendorMergeRequests(sheetId, c, blk.firstRow, blk.lastRow + Math.max(added, 0)));
  }
  return out;
}

/**
 * เซลล์ร่วมของก้อน vendor (คอลัมน์ที่รวมทั้งก้อน, แถวที่ 2 ถึงแถวสุดท้ายของก้อน ตามตำแหน่งที่อ่านมา) มีข้อมูลหรือสูตรค้างไหม
 * growthMergeRequests รวมคอลัมน์พวกนี้ใหม่ทั้งก้อน การรวมเก็บเฉพาะค่ามุมบนซ้าย ข้อมูลที่ค้างอยู่จะหาย — มี = ไม่รวมเซลล์
 */
function vendorSharedCellsHaveData(columns: QuotaColumns, pkg: ParsedPackage, packages: ParsedPackage[], fresh: FreshTab): boolean {
  const blk = columns.website !== undefined ? vendorBlock(pkg, packages) : null;
  if (!blk) return false;
  return packageCellsHaveData(columns, blk.firstRow + 1, blk.lastRow, fresh.rows, fresh.formulas, vendorBlockSharedFields(pkg, packages));
}

/** เตรียมโครงสร้างก่อนเขียนช่อง (ต่อท้ายแถว / แทรกแถว + รวมเซลล์ใหม่แบบ best effort) */
async function prepareSlot(
  source: SourceRow, fresh: FreshTab, columns: QuotaColumns, pkg: ParsedPackage, plan: SlotPlan, deps: QuotaDeps,
): Promise<string | undefined> {
  const tab = fresh.tab;
  if (plan.appendRows > 0) {
    await sheetCall(deps, () => deps.port.batchUpdate(source.spreadsheetId, [appendRowsRequest(tab.sheetId, plan.appendRows)]));
  }
  if (plan.insertAt0 !== null) {
    await sheetCall(deps, () => deps.port.batchUpdate(source.spreadsheetId, [insertRowsRequest(tab.sheetId, plan.insertAt0 as number, 1)]));
    const have = Math.max(pkg.rowCount, pkg.slots.length, 1);
    // แถวใหม่ถูกแทรกต่อท้ายก้อน แถวเดิมของก้อนจึงยังอยู่ตำแหน่งเดียวกับที่อ่านมา — มีข้อมูลในแถว 2..n = ไม่รวมเซลล์ (การรวมจะทิ้งข้อมูลนั้น)
    if (packageCellsHaveData(columns, pkg.rowNumber + 1, pkg.rowNumber + have - 1, fresh.rows, fresh.formulas)) return MERGE_SKIPPED_MSG;
    if (vendorSharedCellsHaveData(columns, pkg, fresh.parsed?.packages ?? [], fresh)) return MERGE_SKIPPED_MSG;
    try {
      await deps.port.batchUpdate(source.spreadsheetId, growthMergeRequests(tab.sheetId, columns, pkg, fresh.parsed?.packages ?? [], have + 1, 1));
    } catch {
      return "เพิ่มแถวแล้ว แต่รวมเซลล์ของแพ็กเกจใหม่ไม่ได้ — จัดในชีทเองได้";
    }
  }
  return undefined;
}

async function writeCells(source: SourceRow, updates: CellUpdate[], deps: QuotaDeps): Promise<void> {
  if (!updates.length) return;
  await sheetCall(deps, () => deps.port.writeCells(source.spreadsheetId, updates));
}

// ───────────────────────── ชีทต้นทาง ─────────────────────────

function sourceView(s: SourceRow, packageCount: number): QuotaSourceView {
  return {
    id: s.id, spreadsheetUrl: s.spreadsheetUrl, title: s.title, label: s.label, tabs: tabList(s.tabs),
    lastPulledAt: s.lastPulledAt ? s.lastPulledAt.toISOString() : null, lastError: s.lastError, packageCount,
  };
}

async function sourceViews(orgId: string): Promise<QuotaSourceView[]> {
  const [sources, counts] = await Promise.all([
    prisma.blmSheetSource.findMany({ where: { organizationId: orgId }, orderBy: [{ createdAt: "asc" }] }),
    // นับเฉพาะแพ็กเกจที่ยังอยู่ในชีท
    prisma.blmQuotaPackage.groupBy({ by: ["sourceId"], where: { organizationId: orgId, stale: false }, _count: { _all: true } }),
  ]);
  const cm = new Map(counts.map((c) => [c.sourceId, c._count._all]));
  return sources.map((s) => sourceView(s, cm.get(s.id) ?? 0));
}

export async function listSources(ctx: StaffCtx, deps?: QuotaDeps): Promise<SheetSourcesView> {
  const email = await serviceEmail(deps);
  try {
    return { sources: await sourceViews(ctx.orgId), serviceEmail: email, canEdit: isApprover(ctx.role) };
  } catch (e) {
    if (isMissingTable(e)) return { sources: [], serviceEmail: email, canEdit: isApprover(ctx.role), tableMissing: true };
    throw e;
  }
}

export async function addSource(ctx: StaffCtx, input: { url?: unknown; label?: unknown }, deps: QuotaDeps): Promise<SheetSourcesView> {
  const spreadsheetId = parseSpreadsheetId(input.url);
  if (!spreadsheetId) throw new QuotaError(400, "ลิงก์ Google Sheet ไม่ถูกต้อง");
  const dup = await db(() => prisma.blmSheetSource.findUnique({ where: { organizationId_spreadsheetId: { organizationId: ctx.orgId, spreadsheetId } } }));
  if (dup) throw new QuotaError(409, "เพิ่มชีทนี้ไว้แล้ว");
  const ss = await sheetCall(deps, () => deps.port.getSpreadsheet(spreadsheetId));
  const created = await db(() =>
    prisma.blmSheetSource.create({
      data: {
        organizationId: ctx.orgId, spreadsheetId,
        spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
        title: ss.title, label: cleanText(input.label, 200), addedById: ctx.userId,
      },
    }),
  );
  try {
    await pullSource(ctx.orgId, created.id, deps);
  } catch {
    /* ดึงไม่สำเร็จ: lastError ถูกบันทึกไว้ที่ชีทแล้ว ผู้ใช้กดดึงใหม่ได้ */
  }
  return listSources(ctx, deps);
}

export async function removeSource(ctx: StaffCtx, id: string, deps?: QuotaDeps): Promise<SheetSourcesView> {
  const s = await findSource(ctx.orgId, id);
  await db(async () => {
    const pk = await prisma.blmQuotaPackage.findMany({ where: { sourceId: s.id }, select: { id: true } });
    await deletePackages(pk.map((p) => p.id));
    await prisma.blmSheetSource.delete({ where: { id: s.id } });
  });
  return listSources(ctx, deps);
}

/** ดึงชีท 1 ไฟล์เข้า cache — ล้มเหลว: cache เดิมไม่ถูกแตะ, เก็บข้อความไทยใน lastError แล้ว throw QuotaError */
export async function pullSource(orgId: string, sourceId: string, deps: QuotaDeps): Promise<void> {
  const source = await findSource(orgId, sourceId);
  try {
    const ss = await deps.port.getSpreadsheet(source.spreadsheetId);
    const candidates = ss.tabs.map((t) => t.title).filter(isQuotaTabCandidate);
    const raw = await deps.port.readTabs(source.spreadsheetId, candidates);
    const parsedTabs = candidates.map((t) => ({ title: t, parsed: parseQuotaTab(t, raw[t] ?? []) }));
    await db(async () => {
      for (const t of parsedTabs) await applyTab(orgId, source.id, t.title, t.parsed);
      // แท็บที่ถูกลบ/เปลี่ยนชื่อ/ไม่ใช่โควต้าแล้ว: ไม่ลบแพ็กเกจ (อาจเป็นแค่ชั่วคราว) — ติดป้าย stale เก็บการจองไว้
      const old = await prisma.blmQuotaPackage.findMany({ where: { sourceId: source.id, stale: false }, select: { id: true, tabTitle: true } });
      const keep = new Set(candidates);
      const gone = old.filter((o) => !keep.has(o.tabTitle)).map((o) => o.id);
      if (gone.length) await prisma.blmQuotaPackage.updateMany({ where: { id: { in: gone } }, data: { stale: true } });
      await prisma.blmSheetSource.update({
        where: { id: source.id },
        data: { title: ss.title, tabs: candidates, lastPulledAt: new Date(), lastError: "" },
      });
    });
  } catch (e) {
    const err = await sheetFail(e, deps);
    if (!err.tableMissing) {
      await prisma.blmSheetSource.update({ where: { id: source.id }, data: { lastError: err.message.slice(0, 500) } }).catch(() => {});
    }
    throw err;
  }
}

/** ดึงชีทที่ยังไม่เคยดึง/เก่าเกิน maxAgeMs ทีละไฟล์ จนหมดเวลา budgetMs — ไม่ throw */
export async function pullStaleSources(
  orgId: string, opts: { maxAgeMs: number; budgetMs: number; force?: boolean }, deps: QuotaDeps,
): Promise<void> {
  try {
    const started = Date.now();
    const sources = await prisma.blmSheetSource.findMany({ where: { organizationId: orgId }, orderBy: { createdAt: "asc" } });
    for (const s of sources) {
      if (Date.now() - started >= opts.budgetMs) break;
      const fresh = s.lastPulledAt && Date.now() - s.lastPulledAt.getTime() < opts.maxAgeMs;
      if (fresh && !opts.force) continue;
      try {
        await pullSource(orgId, s.id, deps);
      } catch {
        /* เงียบ: ข้อความอยู่ใน lastError */
      }
    }
  } catch {
    /* เงียบ: ตารางไม่มี/DB ล่ม ไม่ให้กระทบหน้าโควต้า */
  }
}

// ───────────────────────── มุมมองโควต้า ─────────────────────────

function emptyTotals(): QuotaTotals {
  return { bought: 0, used: 0, published: 0, inProcess: 0, reserved: 0, remaining: 0, usable: 0, unknownUnits: 0, expiringSoon: 0 };
}

export function computeTotals(pkgs: Pick<QuotaPackageView, "units" | "used" | "published" | "inProcess" | "reserved" | "remaining" | "usable" | "expired" | "expireDate">[], today: string): QuotaTotals {
  const t = emptyTotals();
  const soon = addDays(today, 30);
  for (const p of pkgs) {
    t.used += p.used; t.published += p.published; t.inProcess += p.inProcess; t.reserved += p.reserved;
    if (p.units == null) { t.unknownUnits++; continue; }
    t.bought += p.units; t.remaining += p.remaining ?? 0; t.usable += p.usable ?? 0;
    if (!p.expired && p.expireDate && p.expireDate >= today && p.expireDate <= soon) t.expiringSoon += p.usable ?? 0;
  }
  return t;
}

function emptyView(canManage: boolean, email: string, tableMissing: boolean): QuotaView {
  return {
    sources: [], packages: [], totals: emptyTotals(), clientOptions: [], statusOptions: [...QUOTA_DEFAULT_STATUSES],
    serviceEmail: email, canManage, ...(tableMissing ? { tableMissing: true } : {}),
  };
}

export async function loadQuotaView(ctx: StaffCtx, deps?: QuotaDeps): Promise<QuotaView> {
  const canManage = isApprover(ctx.role);
  const email = await serviceEmail(deps);
  try {
    const [sources, rows, resv] = await Promise.all([
      sourceViews(ctx.orgId),
      prisma.blmQuotaPackage.findMany({ where: { organizationId: ctx.orgId } }),
      prisma.blmQuotaReservation.findMany({ where: { organizationId: ctx.orgId } }),
    ]);
    const userIds = Array.from(new Set(resv.map((r) => r.reservedById).filter(Boolean)));
    const users = userIds.length
      ? await prisma.user.findMany({ where: { organizationId: ctx.orgId, id: { in: userIds } }, select: { id: true, name: true, email: true } })
      : [];
    const um = new Map(users.map((u) => [u.id, u.name ?? u.email]));
    const sm = new Map(sources.map((s) => [s.id, s]));
    const byPkg = new Map<string, Map<number, QuotaReservationView>>();
    for (const r of resv) {
      const m = byPkg.get(r.packageId) ?? new Map<number, QuotaReservationView>();
      m.set(r.slotIndex, {
        id: r.id, reservedById: r.reservedById, reservedByName: um.get(r.reservedById) ?? "", website: r.website,
        projectId: r.projectId, projectName: r.projectName, note: r.note, createdAt: r.createdAt.toISOString(),
      });
      byPkg.set(r.packageId, m);
    }
    const today = todayBangkok();
    const clients = new Set<string>();
    const statuses: string[] = [...QUOTA_DEFAULT_STATUSES];
    const packages: QuotaPackageView[] = [];
    for (const row of rows) {
      const data = row.data as unknown as ParsedPackage;
      const src = sm.get(row.sourceId);
      if (!data || !Array.isArray(data.slots) || !src) continue;
      const rm = byPkg.get(row.id) ?? new Map<number, QuotaReservationView>();
      const st = packageStats(data, today, new Set(rm.keys()));
      // สำเนาที่เขียนก่อนมีคอลัมน์ชื่อผู้จอง / URL ไม่มี booker / siteUrl — เติมค่าว่างให้ครบ
      const slots: QuotaSlotView[] = data.slots.map((s) => ({ ...s, booker: s.booker ?? "", reservation: rm.get(s.index) ?? null }));
      for (const s of data.slots) {
        if (s.client) clients.add(s.client);
        if (s.status && !statuses.includes(s.status)) statuses.push(s.status);
      }
      const { slots: _drop, ...rest } = data;
      void _drop;
      packages.push({
        ...rest, siteUrl: data.siteUrl ?? "", hasSiteUrlColumn: typeof (row.columns as QuotaColumns | null)?.siteUrl === "number",
        id: row.id, sourceId: row.sourceId, sourceTitle: src.label || src.title, spreadsheetUrl: src.spreadsheetUrl,
        stale: row.stale, ...st, slots,
      });
    }
    packages.sort((a, b) =>
      a.sourceTitle.localeCompare(b.sourceTitle, "th") || a.tabTitle.localeCompare(b.tabTitle, "th") || a.ordinal - b.ordinal);
    return {
      // แพ็กเกจที่ไม่พบในชีทแล้วยังแสดงในรายการ (ติดป้าย) แต่ไม่นับในยอดรวม
      sources, packages, totals: computeTotals(packages.filter((p) => !p.stale), today),
      clientOptions: Array.from(clients).sort((a, b) => a.localeCompare(b, "th")),
      statusOptions: statuses, serviceEmail: email, canManage,
    };
  } catch (e) {
    if (isMissingTable(e)) return emptyView(canManage, email, true);
    throw e;
  }
}

// ───────────────────────── เขียน: ช่อง ─────────────────────────

export async function updateSlot(ctx: StaffCtx, packageId: string, slotIndex: number, input: QuotaSlotInput, deps: QuotaDeps): Promise<QuotaWriteResult> {
  if (!Number.isInteger(slotIndex) || slotIndex < 0) throw new QuotaError(400, "ไม่มีช่องนี้ในแพ็กเกจ");
  const { row, source } = await findLivePackage(ctx.orgId, packageId);
  const fresh = await freshTab(source, row.tabTitle, deps);
  const { parsed, pkg, next } = await locateOrSync(ctx, source, fresh, row);
  const plan = planSlot(pkg, next, slotIndex, fresh.tab.rowCount);
  if (!plan) throw new QuotaError(400, "ไม่มีช่องนี้ในแพ็กเกจ");
  // เปลี่ยนชื่อลูกค้าของช่อง: เทียบกับ dropdown ของชีทก่อน (ชื่อเดิมของช่อง = ไม่ตรวจ)
  const typed = typeof input.client === "string" ? cleanText(input.client) : "";
  const check = typed && typed !== cleanText(pkg.slots[slotIndex]?.client)
    ? await checkClientDropdown(source, fresh.tab, row.tabTitle, parsed.columns, dropdownRows(plan, pkg), typed, deps)
    : null;
  const edit = check && check.client !== typed ? { ...input, client: check.client } : input;
  const updates = slotUpdates(row.tabTitle, parsed.columns, plan.row, edit); // ตรวจค่า/คอลัมน์ก่อนแตะชีท
  // แถวที่กำลังจะแทรกใหม่ยังไม่มีข้อมูลของตัวเอง (ตำแหน่งนั้นในชีทตอนนี้เป็นของแพ็กเกจถัดไป)
  assertOverwritesApproved(plan.insertAt0 !== null ? [] : findOverwrites(row.tabTitle, parsed.columns, fresh.rows, updates, fresh.formulas), deps.confirmOverwrite);
  const warning = await prepareSlot(source, fresh, parsed.columns, pkg, plan, deps);
  await writeCells(source, updates, deps);
  return finish(ctx, source, row.tabTitle, deps, joinWarnings(warning, check?.warning), check?.link);
}

// ───────────────────────── เขียน: แพ็กเกจ ─────────────────────────

export async function updatePackage(ctx: StaffCtx, packageId: string, input: QuotaPackageInput, deps: QuotaDeps): Promise<QuotaWriteResult> {
  requireManager(ctx, "แก้ไขแพ็กเกจ");
  const { row, source } = await findLivePackage(ctx.orgId, packageId);
  const fresh = await freshTab(source, row.tabTitle, deps);
  // เทียบลายนิ้วมือกับ cache ก่อนแก้ — หลังเขียน finish จะอัปเดต cache เป็นค่าที่แก้แล้ว คำสั่งถัดไปจึงยังตรง
  const { parsed, pkg, next } = await locateOrSync(ctx, source, fresh, row);
  const raw: QuotaPackageInput = {
    type: input.type, websiteText: input.websiteText, priceText: input.priceText,
    units: input.units, startDate: input.startDate, expireDate: input.expireDate, siteUrl: input.siteUrl,
  };
  for (const k of Object.keys(raw) as (keyof QuotaPackageInput)[]) if (raw[k] === undefined) delete raw[k];
  // แพ็กเกจที่ใช้เซลล์ร่วมกับแพ็กเกจอื่น (กลุ่ม vendor): ปฏิเสธการแก้ช่องร่วมก่อนแตะชีท และตัดช่องที่ไม่ได้เปลี่ยนออก
  const edit = guardPackageEdit(pkg, next, raw);
  if (typeof edit.units === "number") {
    checkUnits(edit.units);
    const usedCount = pkg.slots.filter((s) => s.used).length;
    if (edit.units < usedCount) throw new QuotaError(400, "ลด Unit ต่ำกว่าจำนวนที่ใช้ไปแล้วไม่ได้");
  }
  const updates = packageUpdates(row.tabTitle, parsed.columns, pkg.rowNumber, edit);
  assertOverwritesApproved(findOverwrites(row.tabTitle, parsed.columns, fresh.rows, updates, fresh.formulas), deps.confirmOverwrite);
  let warning: string | undefined;
  if (typeof edit.units === "number") {
    const g = planBlockGrowth(pkg, next, fresh.tab.rowCount, edit.units);
    const reqs: object[] = [];
    if (g.appendRows > 0) reqs.push(appendRowsRequest(fresh.tab.sheetId, g.appendRows));
    if (g.insertAt0 !== null && g.insertCount > 0) reqs.push(insertRowsRequest(fresh.tab.sheetId, g.insertAt0, g.insertCount));
    if (reqs.length) await sheetCall(deps, () => deps.port.batchUpdate(source.spreadsheetId, reqs));
    const have = Math.max(pkg.rowCount, pkg.slots.length, 1);
    // ก้อนโตขึ้น = รวมเซลล์ใหม่ทุกครั้ง รวมถึงตอนที่แพ็กเกจสุดท้ายโตเข้าแถวว่างที่ตารางมีอยู่แล้ว (ไม่ต้องเพิ่มแถว)
    if (g.newRowCount > have) {
      // แถวที่จะถูกรวม ตามตำแหน่งที่อ่านมาก่อนแก้: แทรก = แถวเดิมของก้อน (แถวใหม่ว่างแน่นอน), ต่อท้าย = ทุกแถวที่ก้อนจะขยายไปถึง
      const lastOld = pkg.rowNumber + (g.insertAt0 !== null ? have : g.newRowCount) - 1;
      if (
        packageCellsHaveData(parsed.columns, pkg.rowNumber + 1, lastOld, fresh.rows, fresh.formulas)
        || vendorSharedCellsHaveData(parsed.columns, pkg, parsed.packages, fresh)
      ) {
        warning = MERGE_SKIPPED_MSG;
      } else {
        try {
          await deps.port.batchUpdate(
            source.spreadsheetId,
            growthMergeRequests(fresh.tab.sheetId, parsed.columns, pkg, parsed.packages, g.newRowCount, g.newRowCount - have),
          );
        } catch {
          warning = "เพิ่มแถวแล้ว แต่รวมเซลล์ของแพ็กเกจไม่ได้ — จัดในชีทเองได้";
        }
      }
    }
  }
  await writeCells(source, updates, deps);
  return finish(ctx, source, row.tabTitle, deps, warning);
}

/**
 * รายการ dropdown ของช่อง Type ในชีท (ถ้าชีทตั้ง Data validation ไว้) — ใช้ในฟอร์มแพ็กเกจให้เลือกค่าที่ชีทยอมรับ
 * แก้แพ็กเกจ: อ่านเซลล์ Type ของแถวแรกของก้อนนั้น · เพิ่มแพ็กเกจ: อ่านเซลล์ Type ของแพ็กเกจแรกในแท็บที่เลือก
 * อ่านอย่างเดียว ไม่เขียนชีท · อ่านไม่ได้ = null (ฟอร์มยังพิมพ์เองได้)
 */
export async function packageTypeOptions(
  ctx: StaffCtx,
  q: { packageId?: string; sourceId?: string; tabTitle?: string },
  deps: QuotaDeps,
): Promise<{ type: CellListOptions | null }> {
  if (!deps.port.readCellOptions) return { type: null };
  let row: PackageRow | null = null;
  let source: SourceRow;
  if (q.packageId) {
    ({ row, source } = await findPackage(ctx.orgId, q.packageId));
  } else {
    if (!q.sourceId || !q.tabTitle) return { type: null };
    source = await findSource(ctx.orgId, q.sourceId);
    row = await db(() => prisma.blmQuotaPackage.findFirst({
      where: { organizationId: ctx.orgId, sourceId: source.id, tabTitle: q.tabTitle, stale: false },
      orderBy: { ordinal: "asc" },
    }));
  }
  if (!row) return { type: null };
  const col = (row.columns as QuotaColumns | null)?.type;
  const rowNumber = (row.data as { rowNumber?: unknown } | null)?.rowNumber;
  if (col === undefined || typeof rowNumber !== "number") return { type: null };
  try {
    const cell = `${columnLetter(col)}${rowNumber}`;
    return { type: await deps.port.readCellOptions(source.spreadsheetId, row.tabTitle, cell) };
  } catch (e) {
    console.error("[quota] read Type dropdown failed", e instanceof Error ? e.message : e);
    return { type: null };
  }
}

export async function createPackage(ctx: StaffCtx, input: QuotaPackageInput, deps: QuotaDeps): Promise<QuotaWriteResult> {
  requireManager(ctx, "เพิ่มแพ็กเกจ");
  if (!input.sourceId) throw new QuotaError(400, "ต้องเลือกชีท");
  const source = await findSource(ctx.orgId, input.sourceId);
  const tabTitle = input.tabTitle ?? "";
  if (!tabTitle || !tabList(source.tabs).includes(tabTitle)) throw new QuotaError(400, "แท็บนี้ไม่ใช่แท็บโควต้าของชีทนี้");
  // vendor เดียวหลายเว็บ (2 รายการขึ้นไป) = เขียนเป็นกลุ่มเดียว ; ส่งมารายการเดียว = แพ็กเกจเดี่ยวตามเดิม
  const sites = input.sites ?? [];
  const group = sites.length >= 2 ? sites : null;
  const one = sites.length === 1 ? sites[0] : null;
  const units = group ? groupUnits(group) : checkUnits(one ? one.units : input.units);
  const fresh = await freshTab(source, tabTitle, deps);

  const reqs: object[] = [];
  const updates: CellUpdate[] = [];
  let columns: QuotaColumns;
  let headerRow: number;
  let packages: ParsedPackage[];
  if (fresh.parsed) {
    ({ columns, headerRow, packages } = fresh.parsed);
  } else if (isBlankGrid(fresh.rows)) {
    const h = standardHeaderUpdate(tabTitle);
    columns = h.columns; headerRow = 1; packages = [];
    updates.push(h.update);
    const need = QUOTA_FIELD_ORDER.length;
    if (fresh.tab.columnCount < need) reqs.push(appendColumnsRequest(fresh.tab.sheetId, need - fresh.tab.columnCount));
  } else {
    throw new QuotaError(400, "แท็บนี้ไม่มีหัวตารางโควต้า");
  }
  const appendRow = newPackageStartRow(headerRow, packages);
  // เซลล์รวมเดิมของชีทยื่นลงมาถึงแถวที่จะเขียน (เช่นลด Unit ของแพ็กเกจสุดท้ายแล้วเซลล์รวมยังยาวเท่าเดิม) = เริ่มใต้เซลล์รวมนั้น
  const startRow = startRowBelowMerges(appendRow, units, columns, fresh.tab.merges);
  const lastRow = startRow + units - 1;
  if (lastRow > fresh.tab.rowCount) reqs.unshift(appendRowsRequest(fresh.tab.sheetId, lastRow - fresh.tab.rowCount));
  // ชีทเก่าไม่มีคอลัมน์ URL: ใส่ URL ต่อท้ายช่อง Website (รูปแบบหลายบรรทัดเดิม) แทนการส่ง siteUrl
  // ชีทไม่มีคอลัมน์ชื่อ vendor แต่มีคอลัมน์ Domain / URL: URL ลงคอลัมน์นั้น ชื่อ vendor ไม่ได้ลงชีท (แจ้งเป็นคำเตือน)
  const hasVendorColumn = columns.website !== undefined;
  if (!hasVendorColumn && columns.siteUrl === undefined) {
    throw new QuotaError(400, "ชีทนี้ไม่มีคอลัมน์ Website (ชื่อ vendor) หรือคอลัมน์ Domain / URL — เพิ่มหัวคอลัมน์ในชีทก่อน");
  }
  // กลุ่ม vendor ต้องมีคอลัมน์ชื่อ vendor กับคอลัมน์ Website แยกกัน — ไม่มี = ปฏิเสธก่อนเขียน ฟอร์มจะบันทึกทีละแถวแทน
  if (group && (!hasVendorColumn || columns.siteUrl === undefined)) {
    throw new QuotaError(
      400, "แท็บนี้ไม่มีคอลัมน์ชื่อ vendor กับคอลัมน์ Website แยกกัน จึงเขียนหลายเว็บเป็นกลุ่มเดียวไม่ได้", { groupUnsupported: true },
    );
  }
  const siteUrl = cleanText(one ? one.siteUrl : input.siteUrl);
  const priceText = one?.priceText ?? input.priceText;
  const foldUrl = columns.siteUrl === undefined && siteUrl !== "";
  const vendorSkipped = !group && !hasVendorColumn && cleanText(input.websiteText) !== "";
  // แท็บที่แยกคอลัมน์ Vendor กับ Website: แถวที่มี Website แต่ช่อง Vendor ว่าง อ่านกลับเป็นเว็บของ vendor ก้อนบน (กลุ่ม vendor)
  // แพ็กเกจเดี่ยวที่ไม่ใส่ชื่อ vendor จึงจะกลายเป็นของ vendor อื่น — ปฏิเสธก่อนเขียน
  if (!group && hasVendorColumn && columns.siteUrl !== undefined && siteUrl !== "" && cleanText(input.websiteText) === "" && packages.length) {
    throw new QuotaError(400, "กรอกชื่อ Vendor — แถวที่มี Website แต่ไม่มีชื่อ Vendor จะถูกอ่านเป็นเว็บของ vendor ก้อนบนในชีท");
  }
  if (group) {
    // แถวแรกของกลุ่ม: Type / ชื่อ vendor / Start / EXP. · แถวแรกของแต่ละเว็บ: Website / ราคา / Unit ของเว็บนั้น
    updates.push(...vendorGroupUpdates(tabTitle, columns, startRow, {
      type: input.type, websiteText: input.websiteText, startDate: input.startDate, expireDate: input.expireDate, sites: group,
    }));
  } else {
    const websiteText = !hasVendorColumn
      ? undefined
      : foldUrl ? [cleanText(input.websiteText), siteUrl].filter(Boolean).join("\n") : input.websiteText;
    updates.push(...packageUpdates(tabTitle, columns, startRow, {
      units,
      ...(input.type ? { type: input.type } : {}),
      ...(websiteText ? { websiteText } : {}),
      ...(!foldUrl && siteUrl ? { siteUrl } : {}),
      ...(priceText ? { priceText } : {}),
      ...(input.startDate !== undefined ? { startDate: input.startDate } : {}),
      ...(input.expireDate !== undefined ? { expireDate: input.expireDate } : {}),
    }));
  }
  // ตรวจการเขียนทับครบทุกเซลล์ก่อนแตะชีท — กลุ่ม vendor ส่งมาคำสั่งเดียว การยืนยันแล้วส่งซ้ำจึงไม่เขียนซ้ำครึ่งกลุ่ม
  assertOverwritesApproved(findOverwrites(tabTitle, columns, fresh.rows, updates, fresh.formulas), deps.confirmOverwrite);

  if (reqs.length) await sheetCall(deps, () => deps.port.batchUpdate(source.spreadsheetId, reqs));
  await writeCells(source, updates, deps);

  // จัดรูปแบบแถวใหม่ (best effort ทั้งชุด) — ค่าที่เขียนแล้วอ่านกลับได้เหมือนเดิมแม้ขั้นนี้ไม่สำเร็จ
  const notes: string[] = [];
  if (startRow !== appendRow) {
    notes.push(`แถว ${appendRow} ถึง ${startRow - 1} อยู่ใต้เซลล์รวมเดิมของชีท จึงเขียนแพ็กเกจใหม่ที่แถว ${startRow}`);
  }
  const prev = packages.length ? packages.reduce((a, b) => (b.rowNumber > a.rowNumber ? b : a)) : null;
  // แถว 2..n ของก้อนใหม่มีข้อมูลอยู่ (เช่นสูตรที่ผลว่าง) = ไม่รวมเซลล์ การรวมจะทิ้งข้อมูลนั้น
  const blocked = packageCellsHaveData(columns, startRow + 1, lastRow, fresh.rows, fresh.formulas);
  if (group) {
    // กลุ่ม vendor: คัดลอกรูปแบบแถวกับรวมเซลล์แยกคำสั่งกัน — รวมเซลล์ไม่ผ่าน (ชนเซลล์รวมเดิมในชีท) dropdown ของแถวยังได้
    if (prev) {
      try {
        const fmt = copySlotFormatRequests(fresh.tab.sheetId, columns, prev.rowNumber, startRow, units);
        if (fmt.length) await deps.port.batchUpdate(source.spreadsheetId, fmt);
      } catch {
        notes.push("เพิ่มแพ็กเกจแล้ว แต่คัดลอกรูปแบบแถว (dropdown) ไม่ได้ — จัดในชีทเองได้");
      }
    }
    if (blocked) notes.push(MERGE_SKIPPED_MSG);
    else {
      try {
        const merges = vendorGroupMergeRequests(fresh.tab.sheetId, columns, startRow, group);
        if (merges.length) await deps.port.batchUpdate(source.spreadsheetId, merges);
      } catch {
        notes.push("เพิ่มแพ็กเกจแล้ว แต่รวมเซลล์ของกลุ่ม vendor ไม่ได้ — จัดในชีทเองได้");
      }
    }
    // อ่านกลับตรวจว่าทุกเว็บลงแถวของมันจริง (ตรวจไม่ได้ = ไม่เตือน ผลลัพธ์จริงยังแสดงจากการอ่านใน finish)
    try {
      const back = await deps.port.readTabs(source.spreadsheetId, [tabTitle]);
      const bad = verifyVendorGroup(parseQuotaTab(tabTitle, back[tabTitle] ?? [])?.packages, startRow, cleanText(input.websiteText), group);
      if (bad) notes.unshift(bad);
    } catch { /* finish อ่านอีกครั้งและรายงาน error ของชีทเอง */ }
  } else {
    try {
      const fmt: object[] = [];
      if (prev) fmt.push(...copySlotFormatRequests(fresh.tab.sheetId, columns, prev.rowNumber, startRow, units));
      if (blocked) notes.push(MERGE_SKIPPED_MSG);
      else fmt.push(...mergePackageRequests(fresh.tab.sheetId, columns, startRow, units));
      if (fmt.length) await deps.port.batchUpdate(source.spreadsheetId, fmt);
    } catch {
      notes.length = 0;
      notes.push("เพิ่มแพ็กเกจแล้ว แต่จัดรูปแบบแถวไม่ได้ (รวมเซลล์ / dropdown) — จัดในชีทเองได้");
    }
  }
  if (vendorSkipped) notes.unshift("แท็บนี้ไม่มีคอลัมน์ชื่อ vendor — บันทึก URL ลงคอลัมน์ Domain แล้ว แต่ชื่อ vendor ไม่ได้ลงชีท");
  try {
    return await finish(ctx, source, tabTitle, deps, notes.length ? notes.join(" · ") : undefined);
  } catch (e) {
    // ชีทถูกเขียนไปแล้ว: error ธรรมดาจะทำให้ผู้ใช้กดบันทึกซ้ำ แล้วได้แพ็กเกจซ้ำอีกชุดต่อท้าย
    const why = e instanceof Error && e.message ? ` (${e.message})` : "";
    throw new QuotaError(
      e instanceof QuotaError && e.status !== 409 ? e.status : 502,
      `เพิ่มแพ็กเกจลงชีทแล้ว แต่โหลดผลกลับมาแสดงไม่ได้${why} — โหลดหน้าใหม่ก่อน อย่ากดบันทึกซ้ำ จะได้แพ็กเกจซ้ำในชีท`,
    );
  }
}

/**
 * ลบแพ็กเกจที่ไม่พบในชีทแล้ว (stale) พร้อมการจองของมัน — ผู้จัดการเท่านั้น, ลบเฉพาะใน DB ไม่แตะชีท
 * แพ็กเกจที่ยังอยู่ในชีทลบจากที่นี่ไม่ได้ (ต้องลบในชีท)
 */
export async function removeStalePackage(ctx: StaffCtx, packageId: string, deps?: QuotaDeps): Promise<QuotaWriteResult> {
  requireManager(ctx, "ลบแพ็กเกจ");
  const row = await db(() => prisma.blmQuotaPackage.findFirst({ where: { id: packageId, organizationId: ctx.orgId }, select: { id: true, stale: true } }));
  if (!row) throw new QuotaError(404, NOT_FOUND);
  if (!row.stale) throw new QuotaError(400, "ลบได้เฉพาะแพ็กเกจที่ไม่พบในชีทแล้ว — แพ็กเกจนี้ยังอยู่ในชีท");
  await db(async () => {
    // ลบแบบมีเงื่อนไข: ถ้าแพ็กเกจเพิ่งกลับมาในชีท (เลิก stale) ระหว่างนี้ จะไม่ถูกลบ
    const gone = await prisma.blmQuotaPackage.deleteMany({ where: { id: row.id, stale: true } });
    if (gone.count) await prisma.blmQuotaReservation.deleteMany({ where: { packageId: row.id } });
  });
  return { view: await loadQuotaView(ctx, deps) };
}

// ───────────────────────── เขียน: การจอง ─────────────────────────

/** ตรวจว่าผู้จองอยู่ในองค์กร — คืนชื่อที่แสดง (ชื่อ ไม่มีใช้อีเมล) ไว้เขียนลงคอลัมน์ชื่อผู้จอง */
async function checkUser(orgId: string, id: string): Promise<string> {
  const u = id ? await prisma.user.findFirst({ where: { id, organizationId: orgId }, select: { id: true, name: true, email: true } }) : null;
  if (!u) throw new QuotaError(400, "ไม่พบผู้จองในองค์กร");
  return (u.name ?? "").trim() || u.email;
}

/** ชื่อที่แสดงของผู้ใช้ในองค์กร (ไม่พบ = "") — ไม่ throw */
async function userDisplayName(orgId: string, id: string): Promise<string> {
  const u = id ? await prisma.user.findFirst({ where: { id, organizationId: orgId }, select: { name: true, email: true } }) : null;
  return u ? (u.name ?? "").trim() || u.email : "";
}

/** ช่องที่เลือกแล้วพร้อมเขียน — ยังไม่ได้แตะ DB หรือชีท */
interface SlotBooking {
  row: PackageRow;
  source: SourceRow;
  fresh: FreshTab;
  parsed: ParsedTab;
  pkg: ParsedPackage;
  index: number;
  plan: SlotPlan;
  updates: CellUpdate[];
  /** ชื่อที่เขียนลงคอลัมน์ Clients จริง (ตัวสะกดของ dropdown ในชีทถ้ามีตัวที่ตรงกัน) */
  client: string;
  /** คำเตือนจากขั้นวางแผน (เช่น ชีทไม่มีคอลัมน์ชื่อผู้จอง) — ไม่ทำให้การจองล้มเหลว */
  warning?: string;
  /** ลิงก์เปิดชีทของคำเตือน "ลูกค้ายังไม่มีใน dropdown" */
  warningLink?: QuotaSheetLink;
}

interface SlotBookingInput {
  /** ไม่ระบุ = ระบบเลือกช่องว่างช่องแรก (หรือเพิ่มแถวถ้าแพ็กเกจยังโตได้) */
  slotIndex?: number | null;
  client: string;
  status: string;
  remark?: string;
  /** ชื่อผู้จอง — เขียนลงคอลัมน์ "ชื่อผู้จอง" (ชีทไม่มีคอลัมน์นี้ = ข้าม แจ้งเป็นคำเตือน) */
  booker?: string;
  /** ข้ามช่องที่มีคนกำลังจองอยู่ (แถวจองใน DB ที่ยังไม่พ้นช่วง grace) ตอนให้ระบบเลือกช่องเอง */
  skipClaimed?: boolean;
}

/** ขั้นวางแผน: อ่านชีทสด หาแพ็กเกจ เลือกช่อง ตรวจการเขียนทับ — อ่านอย่างเดียว ไม่เขียนอะไร */
async function planBooking(ctx: StaffCtx, row: PackageRow, source: SourceRow, input: SlotBookingInput, deps: QuotaDeps): Promise<SlotBooking> {
  const fresh = await freshTab(source, row.tabTitle, deps);
  const { parsed, pkg, next } = await locateOrSync(ctx, source, fresh, row);
  if (pkg.expireDate && pkg.expireDate < todayBangkok()) throw new QuotaError(400, "แพ็กเกจหมดอายุแล้ว");
  let index: number;
  if (input.slotIndex !== undefined && input.slotIndex !== null) {
    index = input.slotIndex;
    if (pkg.slots[index]?.used) throw new QuotaError(409, "ช่องนี้ถูกใช้ไปแล้ว — โหลดใหม่");
  } else {
    const claimed = new Set<number>();
    if (input.skipClaimed) {
      const live = await db(() => prisma.blmQuotaReservation.findMany({
        where: { packageId: row.id, createdAt: { gte: new Date(Date.now() - RESERVATION_GRACE_MS) } },
        select: { slotIndex: true },
      }));
      for (const r of live) claimed.add(r.slotIndex);
    }
    const free = pkg.slots.find((s) => !s.used && !claimed.has(s.index));
    if (free) index = free.index;
    else if (mayGrow(pkg, !next)) {
      index = pkg.slots.length;
      // ช่องใหม่ท้ายแพ็กเกจมีคนกำลังจองอยู่พอดี — ให้ลองใหม่หลังชีทของอีกคนเขียนเสร็จ
      if (claimed.has(index)) throw new QuotaError(409, SLOT_TAKEN_MSG);
    } else throw new QuotaError(400, "โควต้าแพ็กเกจนี้เต็มแล้ว");
  }
  const plan = planSlot(pkg, next, index, fresh.tab.rowCount);
  if (!plan) throw new QuotaError(400, "โควต้าแพ็กเกจนี้เต็มแล้ว");
  // ลูกค้าเจ้าใหม่ที่ยังไม่มีใน dropdown ของชีท: จองต่อได้ แต่เตือนให้ไปเพิ่มในชีท (ไม่แตะ rule ของชีท)
  const check = await checkClientDropdown(source, fresh.tab, row.tabTitle, parsed.columns, dropdownRows(plan, pkg), input.client, deps);
  const updates = slotUpdates(row.tabTitle, parsed.columns, plan.row, {
    client: check.client,
    status: input.status,
    ...(input.remark !== undefined ? { remark: input.remark } : {}),
  });
  let warning = check.warning;
  if (input.booker) {
    // ชื่อผู้จองผ่านการตรวจเขียนทับและเขียนพร้อมกับเซลล์อื่นของช่อง
    const bu = bookerUpdate(row.tabTitle, parsed.columns, plan.row, input.booker);
    if (bu) updates.push(bu);
    else warning = joinWarnings(warning, BOOKER_COLUMN_MISSING_MSG);
  }
  assertOverwritesApproved(plan.insertAt0 !== null ? [] : findOverwrites(row.tabTitle, parsed.columns, fresh.rows, updates, fresh.formulas), deps.confirmOverwrite);
  return {
    row, source, fresh, parsed, pkg, index, plan, updates, client: check.client,
    ...(warning ? { warning } : {}), ...(check.link ? { warningLink: check.link } : {}),
  };
}

interface SlotClaimData {
  reservedById: string;
  website: string;
  projectId: string;
  projectName: string;
  note: string;
}

/**
 * จองช่องในฐานข้อมูล (unique packageId+slotIndex กันสองคนจองช่องเดียวกัน) — รับ transaction client ได้
 * ชน unique = throw P2002 ให้ผู้เรียกแปลงเป็น 409 (ใน transaction ต้องปล่อยให้ rollback ก่อน)
 */
async function claimSlot(tx: Prisma.TransactionClient, ctx: StaffCtx, b: SlotBooking, data: SlotClaimData): Promise<string> {
  await tx.blmQuotaReservation.deleteMany({
    where: { packageId: b.row.id, slotIndex: b.index, createdAt: { lt: new Date(Date.now() - RESERVATION_GRACE_MS) } },
  });
  const created = await tx.blmQuotaReservation.create({
    data: {
      organizationId: ctx.orgId, packageId: b.row.id, slotIndex: b.index, reservedById: data.reservedById,
      website: data.website, projectId: data.projectId, projectName: data.projectName,
      note: data.note, createdById: ctx.userId,
    },
    select: { id: true },
  });
  return created.id;
}

/** เขียนช่องลงชีท (เพิ่มแถวก่อนถ้าต้องเพิ่ม) — คืนคำเตือนของขั้นเพิ่มแถว (ถ้ามี) */
async function writeBooking(b: SlotBooking, deps: QuotaDeps): Promise<string | undefined> {
  const warning = await prepareSlot(b.source, b.fresh, b.parsed.columns, b.pkg, b.plan, deps);
  await writeCells(b.source, b.updates, deps);
  return warning;
}

export async function createReservation(ctx: StaffCtx, input: QuotaReservationInput, deps: QuotaDeps): Promise<QuotaWriteResult> {
  const client = cleanText(input.client);
  if (!client) throw new QuotaError(400, "ต้องระบุ Clients");
  const booker = await db(() => checkUser(ctx.orgId, cleanText(input.reservedById)));
  const { row, source } = await findLivePackage(ctx.orgId, input.packageId);
  const project = input.projectId ? await db(() => findProject(ctx.orgId, cleanText(input.projectId))) : null;
  if (input.projectId && !project) throw new QuotaError(400, "ไม่พบโปรเจกต์");
  const booking = await planBooking(ctx, row, source, {
    slotIndex: input.slotIndex,
    client,
    status: cleanText(input.status) || QUOTA_STATUS_IN_PROCESS,
    ...(input.remark !== undefined ? { remark: cleanText(input.remark) } : {}),
    booker,
  }, deps);
  // จองใน DB ก่อนเขียนชีท: unique (packageId, slotIndex) กันสองคนจองช่องเดียวกันพร้อมกัน
  let claimId: string;
  try {
    claimId = await db(() => claimSlot(prisma, ctx, booking, {
      reservedById: cleanText(input.reservedById),
      website: cleanText(input.website, 500), projectId: project?.id ?? "", projectName: project?.name ?? "",
      note: cleanText(input.note, 1000),
    }));
  } catch (e) {
    if (isUniqueViolation(e)) throw new QuotaError(409, SLOT_TAKEN_MSG);
    throw e;
  }
  let writeWarning: string | undefined;
  try {
    writeWarning = await writeBooking(booking, deps);
  } catch (e) {
    await prisma.blmQuotaReservation.deleteMany({ where: { id: claimId } }).catch(() => {});
    throw e;
  }
  return finish(ctx, source, row.tabTitle, deps, joinWarnings(booking.warning, writeWarning), booking.warningLink);
}

// ───────────────────────── คำขอ backlink จองโควต้า ─────────────────────────
// กดส่งคำขอที่เลือก "ช่องว่าง" ของแพ็กเกจ = ระบบจองช่องให้ด้วย (คำสั่งเจ้าของ 2026-11-17)
// ลำดับที่ route ของคำขอใช้: planRequestQuota (อ่านอย่างเดียว) → transaction เดียว สร้างคำขอ + claimRequestQuota
// → writeRequestQuota (เขียนชีท) → refreshRequestQuota (อัปเดตสำเนา) ; เขียนชีทพัง = ผู้เรียกลบคำขอ + แถวจองทิ้ง

/** ช่องโควต้าที่วางแผนไว้ให้คำขอ — ส่งต่อให้ขั้น claim / write / refresh */
export interface RequestQuotaBooking {
  /** ลำดับช่องในแพ็กเกจ (เริ่มที่ 0) ที่ระบบเลือกให้ */
  slotIndex: number;
  /** เว็บที่ใช้ของแพ็กเกจ (ที่คำขอระบุ หรือเว็บแรกของแพ็กเกจ) */
  website: string;
  vendorName: string;
  pricePerLink: number | null;
  sourceTitle: string;
  tabTitle: string;
  /** ชื่อที่เขียนลงคอลัมน์ Clients */
  client: string;
  project: { id: string; name: string };
  /** คำเตือนจากขั้นวางแผน (ชีทไม่มีคอลัมน์ชื่อผู้จอง / ลูกค้ายังไม่มีใน dropdown) — ผู้เรียกส่งต่อให้ผู้ใช้ ไม่ทำให้การจองล้มเหลว */
  warning?: string;
  /** ลิงก์เปิดชีทของคำเตือน "ลูกค้ายังไม่มีใน dropdown" — ผู้เรียกส่งต่อให้ผู้ใช้คู่กับ warning */
  warningLink?: QuotaSheetLink;
  /** ภายใน — ผู้เรียกไม่ต้องอ่าน */
  booking: SlotBooking;
}

/**
 * วางแผนจองช่องว่างของแพ็กเกจให้คำขอ — อ่านอย่างเดียว (throw QuotaError ถ้าจองไม่ได้ ยังไม่มีอะไรถูกสร้าง)
 * browser ส่งมาแค่ packageId: ลูกค้า โปรเจกต์ ผู้จอง สถานะ และช่อง ระบบเป็นคนกำหนดเอง
 */
export async function planRequestQuota(
  ctx: StaffCtx,
  input: { packageId: string; project: { id: string; name: string; clientName?: string | null }; website: string },
  deps: QuotaDeps,
): Promise<RequestQuotaBooking> {
  const { row, source } = await findLivePackage(ctx.orgId, cleanText(input.packageId));
  // ตัวสะกดชื่อลูกค้าที่มีในชีทอยู่แล้ว (จากสำเนาทุกแพ็กเกจ) — ใช้ซ้ำเฉพาะที่ตรงกับโปรเจกต์นี้พอดี
  const cached = await db(() => prisma.blmQuotaPackage.findMany({ where: { organizationId: ctx.orgId, stale: false }, select: { data: true } }));
  const known = new Set<string>();
  for (const c of cached) {
    const data = c.data as unknown as ParsedPackage | null;
    for (const s of data?.slots ?? []) if (s?.client) known.add(s.client);
  }
  const client = cleanText(sheetClientForProject(input.project, Array.from(known)));
  if (!client) throw new QuotaError(400, "โปรเจกต์ไม่มีชื่อลูกค้าให้ใส่ในคอลัมน์ Clients");
  const booking = await planBooking(ctx, row, source, {
    client, status: QUOTA_STATUS_IN_PROCESS, skipClaimed: true, ...(cleanText(ctx.userName) ? { booker: cleanText(ctx.userName) } : {}),
  }, deps);
  const pkg = booking.pkg;
  const sites = (pkg.websites ?? []).map((w) => String(w ?? "").trim()).filter(Boolean);
  const wanted = cleanText(input.website, 500);
  const website = sites.find((w) => w.toLowerCase() === wanted.toLowerCase()) ?? (wanted || sites[0] || cleanText(pkg.vendorName) || cleanText(pkg.websiteText));
  return {
    slotIndex: booking.index, website, vendorName: String(pkg.vendorName ?? ""),
    pricePerLink: typeof pkg.pricePerLink === "number" && Number.isFinite(pkg.pricePerLink) ? pkg.pricePerLink : null,
    sourceTitle: source.label || source.title, tabTitle: row.tabTitle, client: booking.client,
    project: { id: input.project.id, name: input.project.name }, booking,
    ...(booking.warning ? { warning: booking.warning } : {}),
    ...(booking.warningLink ? { warningLink: booking.warningLink } : {}),
  };
}

/**
 * จองช่องให้คำขอใน transaction เดียวกับการสร้างคำขอ — ผู้จอง = ผู้ส่งคำขอ, หมายเหตุขึ้นต้นด้วย marker ของคำขอ
 * ช่องชนกับคนอื่น = throw P2002 (transaction ถูก rollback ทั้งก้อน) ผู้เรียกเช็คด้วย isQuotaSlotTaken
 */
export async function claimRequestQuota(
  tx: Prisma.TransactionClient, ctx: StaffCtx, plan: RequestQuotaBooking, request: { id: string; targetUrl: string },
): Promise<string> {
  return claimSlot(tx, ctx, plan.booking, {
    reservedById: ctx.userId, website: cleanText(plan.website, 500), projectId: plan.project.id, projectName: plan.project.name,
    note: requestReservationNote(request.id, request.targetUrl),
  });
}

/** error ของ transaction ที่มี claimRequestQuota: ช่องเพิ่งถูกคนอื่นจอง → QuotaError 409, ตารางไม่มี → 503, อื่น ๆ คืนตัวเดิม */
export function requestQuotaClaimError(e: unknown): unknown {
  if (isUniqueViolation(e)) return new QuotaError(409, SLOT_TAKEN_MSG);
  if (isMissingTable(e)) return missingTable();
  return e;
}

/** เขียนช่องของคำขอลงชีท — คืนคำเตือน (ถ้ามี) ; throw = ผู้เรียกต้องลบคำขอ + แถวจองทิ้ง */
export async function writeRequestQuota(plan: RequestQuotaBooking, deps: QuotaDeps): Promise<string | undefined> {
  return writeBooking(plan.booking, deps);
}

/** อัปเดตสำเนาของแท็บหลังเขียนชีท — พังไม่ถือว่าจองล้มเหลว (ชีทเขียนไปแล้ว) คืนเป็นคำเตือนแทน */
export async function refreshRequestQuota(ctx: StaffCtx, plan: RequestQuotaBooking, deps: QuotaDeps): Promise<string | undefined> {
  const { source, row } = plan.booking;
  try {
    const rows = await sheetCall(deps, () => deps.port.readTabs(source.spreadsheetId, [row.tabTitle]));
    const parsed = parseQuotaTab(row.tabTitle, rows[row.tabTitle] ?? []);
    await db(() => applyTab(ctx.orgId, source.id, row.tabTitle, parsed));
    return undefined;
  } catch {
    return "จองโควต้าในชีทแล้ว แต่หน้า Quota ยังไม่อัปเดต — กด ดึงข้อมูลชีท ในหน้า Quota";
  }
}

/**
 * คำขอถูกลบ: เอา marker ของคำขอออกจากหมายเหตุของการจอง (ช่องยังจองอยู่ในชีทตามเดิม เลือกใช้กับคำขอใหม่ได้)
 * ไม่ throw — ตารางโควต้าอาจยังไม่มี
 */
export async function clearRequestMarker(orgId: string, requestId: string): Promise<void> {
  try {
    const rows = await prisma.blmQuotaReservation.findMany({
      where: { organizationId: orgId, note: { startsWith: requestMarker(requestId) } },
      select: { id: true, note: true },
    });
    for (const r of rows) {
      if (requestIdFromNote(r.note) !== requestId) continue;
      await prisma.blmQuotaReservation.update({ where: { id: r.id }, data: { note: stripRequestMarker(r.note) } });
    }
  } catch {
    /* ตารางไม่มี / DB สะดุด — ไม่ขวางการลบคำขอ */
  }
}

// ───────────────────────── คำขอใช้ช่องที่จองไว้แล้ว / ปิดงาน / ลบคำขอ ─────────────────────────

/** ช่องที่จองไว้ก่อนแล้ว (ในชีท หรือจอง MarsOS) ที่คำขอเลือกใช้ — ส่งต่อให้ขั้น claim */
export interface RequestSlotLink {
  packageId: string;
  slotIndex: number;
  /** "reserved" = มีแถวจองใน MarsOS อยู่แล้ว · "sheet" = จองไว้ในชีท (คอลัมน์ Clients) ไม่มีแถวจอง */
  kind: "reserved" | "sheet";
  /** แถวจองเดิม (null เมื่อ kind = "sheet") */
  reservationId: string | null;
  website: string;
  vendorName: string;
  pricePerLink: number | null;
  sourceTitle: string;
  tabTitle: string;
}

/**
 * วางแผนผูกช่องที่จองไว้แล้วกับคำขอ — อ่าน DB อย่างเดียว ไม่เขียนชีท
 * throw QuotaError: 404 ไม่พบแพ็กเกจ · 400 ไม่ใช่ช่องที่จองไว้ของโปรเจกต์นี้ที่ยังเปิดอยู่ · 409 มีคำขออื่นถือช่องนี้อยู่
 */
export async function planRequestSlotLink(
  ctx: StaffCtx, input: { packageId: string; slotIndex: number; project: QuotaRequestProject },
): Promise<RequestSlotLink> {
  const view = await loadQuotaView(ctx);
  const pkg = view.packages.find((p) => p.id === input.packageId);
  if (!pkg) throw new QuotaError(404, NOT_FOUND);
  const notBooked = () => new QuotaError(400, "ช่องนี้ไม่ใช่ช่องที่จองไว้ของโปรเจกต์นี้แล้ว — เลือกใหม่");
  const slot = Number.isInteger(input.slotIndex) ? pkg.slots[input.slotIndex] : undefined;
  if (!slot) throw notBooked();
  if (hasRequestMarker(slot.reservation?.note)) throw new QuotaError(409, SLOT_TAKEN_MSG);
  const key = `${pkg.id}:${slot.index}`;
  const opt = quotaOptionsForProject([pkg], input.project).find((o) => o.key === key && (o.kind === "reserved" || o.kind === "sheet"));
  if (!opt) throw notBooked();
  // ช่องที่ชีทระบุว่าเป็นของโปรเจกต์นี้ แต่มีแถวจองใน MarsOS อยู่แล้ว: แถวจองของโปรเจกต์อื่น = ไม่ใช่ของเรา, ไม่มีโปรเจกต์ = ผูกต่อจากแถวเดิม
  const reservation = slot.reservation;
  if (reservation && reservation.projectId && reservation.projectId !== input.project.id) throw new QuotaError(409, SLOT_TAKEN_MSG);
  return {
    packageId: pkg.id, slotIndex: slot.index, kind: reservation ? "reserved" : "sheet", reservationId: reservation?.id ?? null,
    website: opt.website, vendorName: opt.vendorName, pricePerLink: opt.pricePerLink, sourceTitle: opt.sourceTitle, tabTitle: opt.tabTitle,
  };
}

/**
 * ผูกช่องที่จองไว้แล้วกับคำขอ ใน transaction เดียวกับการสร้างคำขอ — ไม่เขียนชีท
 * ช่องถูกคำขออื่นผูก/แถวจองเปลี่ยนไประหว่างนี้ = throw QuotaError 409 (transaction ถูก rollback ทั้งก้อน)
 */
export async function claimRequestSlotLink(
  tx: Prisma.TransactionClient, ctx: StaffCtx, link: RequestSlotLink, request: { id: string; targetUrl: string }, project: QuotaRequestProject,
): Promise<void> {
  const taken = () => new QuotaError(409, SLOT_TAKEN_MSG);
  if (link.kind === "reserved") {
    if (!link.reservationId) throw taken();
    const cur = await tx.blmQuotaReservation.findFirst({
      where: { id: link.reservationId, organizationId: ctx.orgId, packageId: link.packageId, slotIndex: link.slotIndex },
      select: { note: true },
    });
    if (!cur || hasRequestMarker(cur.note)) throw taken();
    // เงื่อนไข note = ค่าที่เพิ่งอ่าน: ถ้ามีคำขออื่นผูกช่องนี้ไปก่อนในระหว่างนี้ จะไม่มีแถวไหนตรง → 409
    const done = await tx.blmQuotaReservation.updateMany({
      where: { id: link.reservationId, organizationId: ctx.orgId, note: cur.note },
      data: { note: linkedReservationNote(request.id, "reserved", cur.note ?? "") },
    });
    if (done.count !== 1) throw taken();
    return;
  }
  try {
    await tx.blmQuotaReservation.create({
      data: {
        organizationId: ctx.orgId, packageId: link.packageId, slotIndex: link.slotIndex, reservedById: ctx.userId,
        website: cleanText(link.website, 500), projectId: project.id, projectName: project.name,
        note: linkedReservationNote(request.id, "sheet", request.targetUrl), createdById: ctx.userId,
      },
      select: { id: true },
    });
  } catch (e) {
    // มีแถวจองของช่องนี้แล้ว (คำขออื่นผูกไปก่อน) — แปลงเป็น 409 เหมือน requestQuotaClaimError
    if (isUniqueViolation(e)) throw taken();
    throw e;
  }
}

/** อ่านแท็บกลับแล้วอัปเดตสำเนา (throw เมื่ออ่าน/บันทึกไม่ได้) */
async function refreshTab(ctx: StaffCtx, source: SourceRow, tabTitle: string, deps: QuotaDeps): Promise<void> {
  const rows = await sheetCall(deps, () => deps.port.readTabs(source.spreadsheetId, [tabTitle]));
  const parsed = parseQuotaTab(tabTitle, rows[tabTitle] ?? []);
  await db(() => applyTab(ctx.orgId, source.id, tabTitle, parsed));
}

/** แถวจองของคำขอ (marker ขึ้นต้นหมายเหตุ ตรง id เป๊ะ) */
async function reservationsOfRequest(orgId: string, requestId: string) {
  const rows = await db(() => prisma.blmQuotaReservation.findMany({
    where: { organizationId: orgId, note: { startsWith: requestMarker(requestId) } },
    select: { id: true, packageId: true, slotIndex: true, note: true, reservedById: true, projectName: true },
  }));
  return rows.filter((r) => requestIdFromNote(r.note) === requestId);
}

/**
 * ปิดงานคำขอ: เขียนลิงก์ที่ลงจริงลงช่องโควต้าของคำขอในชีท (Link URL + Status + Published Date)
 * ไม่ throw — คืนข้อความเตือนให้ผู้ใช้ (หรือ undefined) · getDeps ถูกเรียกเมื่อต้องแตะชีทเท่านั้น
 * ไม่ถามยืนยันเขียนทับ: เป็นการเขียนที่ตั้งใจ และ publishSlotUpdates ปฏิเสธเองเมื่อช่องมีลิงก์อื่น/เป็นสูตร
 */
export async function publishRequestQuota(ctx: StaffCtx, requestId: string, liveUrl: string, getDeps: () => QuotaDeps): Promise<string | undefined> {
  try {
    let r: Awaited<ReturnType<typeof reservationsOfRequest>>[number] | undefined;
    try {
      r = (await reservationsOfRequest(ctx.orgId, requestId))[0];
    } catch (e) {
      if (e instanceof QuotaError && e.tableMissing) return undefined; // ยังไม่มีตารางโควต้า = คำขอนี้ไม่ได้ใช้โควต้า
      throw e;
    }
    if (!r) return undefined;
    const deps = getDeps();
    const { row, source } = await findLivePackage(ctx.orgId, r.packageId);
    const fresh = await freshTab(source, row.tabTitle, deps);
    const { parsed, pkg } = await locateOrSync(ctx, source, fresh, row);
    const slot = pkg.slots[r.slotIndex];
    if (!slot) return "ไม่พบช่องโควต้าของคำขอนี้ในชีทแล้ว จึงไม่ได้ใส่ลิงก์ — แก้ที่หน้า Quota เอง";
    // ช่องต้องยังเป็นของคำขอนี้: ช่องที่ถูกล้างในชีท หรือถูกยกให้ลูกค้าอื่น ระบบไม่เขียนอะไรลงไป
    if (!slot.used) return "ช่องโควต้าของคำขอนี้ในชีทว่างอยู่ (ถูกล้างไปแล้ว) จึงไม่ได้ใส่ลิงก์ — แก้ที่หน้า Quota เอง";
    if (slot.client.trim()) {
      const project = await requestProjectOf(ctx.orgId, requestId, r.projectName);
      // ช่องที่ระบบจองให้เอง = ชื่อลูกค้าต้องตรงกับที่ระบบเขียน · ช่องที่คนจอง/กรอกในชีท = เทียบแบบเดียวกับตอนเสนอให้เลือก
      const kind = requestLinkKind(r.note);
      // ชื่อโปรเจกต์ตอนจอง (r.projectName) ก็นับ: โปรเจกต์ถูกเปลี่ยนชื่อหลังจอง ช่องยังเป็นค่าที่ระบบเขียนไว้
      const bookedAs: QuotaRequestProject = { id: "", name: r.projectName };
      const mine = kind === "reserved" || kind === "sheet"
        ? clientMatchesProject(slot.client, project) || (!!r.projectName && clientMatchesProject(slot.client, bookedAs))
        : clientEqualsProject(slot.client, project) || clientEqualsProject(slot.client, bookedAs);
      if (!mine) {
        return `ช่องโควต้าในชีทเป็นของลูกค้า "${slot.client.trim().slice(0, 60)}" ไม่ตรงกับโปรเจกต์ของคำขอ จึงไม่ได้ใส่ลิงก์ — ใส่ลิงก์ที่หน้า Quota เอง`;
      }
    }
    let publishedStatus = publishedStatusSpelling(parsed.packages.flatMap((p) => p.slots.map((x) => x.status)));
    // dropdown ของเซลล์ Status: ใช้ตัวสะกดของตัวเลือกในชีท ; dropdown แบบเข้มที่ไม่มีตัวเลือก Published = ไม่เขียน Status (ลิงก์กับวันที่ยังเขียน)
    let statusBlocked = false;
    const statusCol = parsed.columns.status;
    if (statusCol !== undefined && deps.port.readCellOptions) {
      try {
        const list = await deps.port.readCellOptions(source.spreadsheetId, row.tabTitle, `${columnLetter(statusCol)}${slot.row}`);
        const option = list ? publishedStatusFromOptions(list.options) : null;
        if (option) publishedStatus = option;
        else if (list?.strict) statusBlocked = true;
      } catch (e) {
        // อ่าน dropdown ไม่ได้ = เขียนตามเดิม ; ถ้าชีทปฏิเสธ จะเขียนใหม่โดยไม่มี Status ข้างล่าง
        console.error("[quota] read Status dropdown failed", e instanceof Error ? e.message : e);
      }
    }
    const current = { linkUrl: slot.linkUrl, publishedText: slot.publishedText, status: slot.status };
    const input = { liveUrl, today: todayBangkok(), publishedStatus };
    const full = publishSlotUpdates(row.tabTitle, parsed.columns, slot.row, current, input, fresh.formulas);
    const noStatus = publishSlotUpdates(row.tabTitle, { ...parsed.columns, status: undefined }, slot.row, current, input, fresh.formulas);
    const writesStatus = full.updates.length > noStatus.updates.length;
    let { updates, skipped } = full;
    if (statusBlocked && writesStatus) {
      ({ updates, skipped } = noStatus);
      skipped = [...skipped, STATUS_NO_PUBLISHED_OPTION];
    }
    try {
      await writeCells(source, updates, deps);
    } catch (e) {
      // ชีทปฏิเสธค่า Status (dropdown แบบเข้ม): เขียนลิงก์กับวันที่อีกครั้งโดยไม่มี Status — ลิงก์งานต้องไม่หาย
      const rejected = e instanceof QuotaError && e.message === SHEET_VALIDATION_MESSAGE;
      if (!rejected || !writesStatus || updates !== full.updates) throw e;
      ({ updates, skipped } = noStatus);
      skipped = [...skipped, STATUS_NO_PUBLISHED_OPTION];
      await writeCells(source, updates, deps);
    }
    let refreshWarning: string | undefined;
    if (updates.length) {
      try {
        await refreshTab(ctx, source, row.tabTitle, deps);
      } catch {
        refreshWarning = "อัปเดตชีทโควต้าแล้ว แต่หน้า Quota ยังไม่อัปเดต — กด ดึงข้อมูลชีท ในหน้า Quota";
      }
    }
    return joinWarnings(skipped.length ? `อัปเดตชีทโควต้าไม่ครบ: ${skipped.join(", ")}` : undefined, refreshWarning);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return `อัปเดตชีทโควต้าไม่สำเร็จ: ${msg} — แก้ที่หน้า Quota เอง`;
  }
}

const STATUS_NO_PUBLISHED_OPTION = 'dropdown ของ Status ในชีทไม่มีตัวเลือก "Published" จึงยังไม่ได้เปลี่ยน Status (เพิ่มตัวเลือก Published ใน dropdown ของชีท แล้วเปลี่ยน Status ของช่องนี้เอง)';

type ReleaseStep =
  | { kind: "note"; reservationId: string; note: string }
  | { kind: "delete"; reservationId: string; /** ช่องว่างในชีทแล้ว (คนล้างเอง): อัปเดตสำเนาของแท็บให้หน้า Quota เห็นช่องว่างด้วย */ refresh?: { source: SourceRow; tabTitle: string } }
  | { kind: "sheet"; reservationId: string; source: SourceRow; tabTitle: string; updates: CellUpdate[] };

/** แผนคืนโควต้าตอนลบคำขอ — สร้างโดย planRequestQuotaRelease, ใช้โดย applyRequestQuotaRelease */
export interface RequestQuotaRelease {
  /** ทำตามลำดับ (เขียนชีทก่อนลบแถวจองของช่องนั้น) */
  steps: ReleaseStep[];
  /** คำเตือนที่เกิดตอนวางแผน */
  warnings: string[];
}

/** โปรเจกต์ของคำขอ (ชื่อ + ชื่อลูกค้า) ไว้เทียบกับช่อง Clients — คำขอไม่มีโปรเจกต์ = ใช้ชื่อโปรเจกต์ที่เก็บในแถวจอง */
async function requestProjectOf(orgId: string, requestId: string, fallbackName: string): Promise<QuotaRequestProject> {
  const req = await db(() => prisma.blmRequest.findFirst({ where: { id: requestId, organizationId: orgId }, select: { projectId: true } }));
  const p = req?.projectId ? await db(() => findProject(orgId, req.projectId)) : null;
  return p ? { id: p.id, name: p.name, clientName: p.clientName } : { id: req?.projectId ?? "", name: fallbackName, clientName: "" };
}

/** สิ่งที่การปิดงานของคำขอเขียนลงช่องโควต้า: ลิงก์ที่ลงจริง + วันที่ปิดงาน (เวลาไทย) — คำขอที่ยังไม่เคยปิดงาน = liveUrl ว่าง */
async function requestPublishOf(orgId: string, requestId: string): Promise<{ liveUrl: string; day: string }> {
  const req = await db(() => prisma.blmRequest.findFirst({ where: { id: requestId, organizationId: orgId }, select: { liveUrl: true, publishedAt: true } }));
  return { liveUrl: (req?.liveUrl ?? "").trim(), day: req?.publishedAt ? todayBangkok(req.publishedAt) : "" };
}

/**
 * วางแผนคืนโควต้าของคำขอที่กำลังถูกลบ — อ่านอย่างเดียว ยังไม่แตะชีท/DB
 * ช่องที่ระบบจองให้คำขอ (system) = ล้างเซลล์ในชีทเหมือนยกเลิกการจอง · ช่องที่คำขอผูกมาจากที่จองไว้ก่อน = คืนสภาพเดิม ไม่แตะชีท
 * ช่องที่ปิดงานแล้ว: ลิงก์ / Published / วันที่ลง ที่การปิดงานของคำขอนี้เขียนเองถูกล้างด้วย (Link URL กับ Published Date ต้องยืนยันก่อน)
 * ช่องที่มีลิงก์อื่นไม่ถูกแตะและไม่คืนโควต้า
 * throw QuotaError: 409 พร้อม overwrites เมื่อต้องยืนยันก่อน, ข้อผิดพลาดของชีท/แพ็กเกจ (รวม 409 แพ็กเกจเปลี่ยน)
 * getDeps ถูกเรียกเมื่อมีช่องที่ระบบจองให้และต้องอ่านชีทเท่านั้น
 */
export async function planRequestQuotaRelease(ctx: StaffCtx, requestId: string, getDeps: () => QuotaDeps): Promise<RequestQuotaRelease> {
  let rows: Awaited<ReturnType<typeof reservationsOfRequest>>;
  try {
    rows = await reservationsOfRequest(ctx.orgId, requestId);
  } catch (e) {
    if (e instanceof QuotaError && e.tableMissing) return { steps: [], warnings: [] }; // ยังไม่มีตารางโควต้า = ไม่มีอะไรต้องคืน
    throw e;
  }
  const steps: ReleaseStep[] = [];
  const warnings: string[] = [];
  let deps: QuotaDeps | undefined;
  let requestProject: QuotaRequestProject | undefined;
  let requestPublish: Awaited<ReturnType<typeof requestPublishOf>> | undefined;
  for (const r of rows) {
    const kind = requestLinkKind(r.note);
    if (kind === "reserved") {
      steps.push({ kind: "note", reservationId: r.id, note: unlinkedReservationNote(r.note) });
      continue;
    }
    if (kind === "sheet") {
      steps.push({ kind: "delete", reservationId: r.id });
      continue;
    }
    // system: ทำเหมือน cancelReservation
    let found: { row: PackageRow; source: SourceRow };
    try {
      found = await findLivePackage(ctx.orgId, r.packageId);
    } catch (e) {
      if (e instanceof QuotaError && !e.tableMissing) {
        steps.push({ kind: "delete", reservationId: r.id });
        warnings.push("แพ็กเกจโควต้าไม่อยู่ในชีทแล้ว จึงไม่ได้ล้างช่องในชีท");
        continue;
      }
      throw e;
    }
    const { row, source } = found;
    deps = deps ?? getDeps();
    const fresh = await freshTab(source, row.tabTitle, deps);
    const { parsed, pkg } = await locateOrSync(ctx, source, fresh, row);
    const slot = pkg.slots[r.slotIndex];
    if (!slot || !slot.used) {
      steps.push({ kind: "delete", reservationId: r.id, refresh: { source, tabTitle: row.tabTitle } });
      continue;
    }
    // ล้างเฉพาะเซลล์ที่ระบบเขียนเอง และเฉพาะที่ยังเป็นค่าที่ระบบเขียน — ไม่ลบข้อมูลที่คนกรอกไว้ในชีท
    const fields: QuotaSlotField[] = [];
    const slotLink = slot.linkUrl.trim();
    const slotPublished = /publish/i.test(slot.status);
    /** Status ที่การปิดงานเขียนได้: คำว่า Published / Publish ตรงตัวเท่านั้น ("Unpublished", "Publish pending" = คนพิมพ์เอง ไม่ล้าง) */
    const statusIsPublishWord = /^publish(ed)?$/i.test(slot.status.trim());
    const slotHasDate = !!(slot.publishedDate || slot.publishedText.trim());
    if (slotLink || slotPublished || slotHasDate) {
      // ช่องที่ลงแล้ว: คืนโควต้าได้เฉพาะเมื่อสิ่งที่ลงเป็นของคำขอนี้เอง (ลิงก์ในช่อง = ลิงก์ที่การปิดงานของคำขอนี้เขียน
      // หรือลิงก์ถูกลบออกจากชีทไปแล้ว) ลิงก์อื่น / คำขอที่ไม่เคยปิดงาน = งานของคนอื่น ไม่คืน เอา marker ออก เก็บแถวจองไว้
      requestPublish = requestPublish ?? (await requestPublishOf(ctx.orgId, requestId));
      if (!requestPublish.liveUrl || (slotLink && slotLink !== requestPublish.liveUrl)) {
        steps.push({ kind: "note", reservationId: r.id, note: unlinkedReservationNote(r.note) });
        warnings.push("ช่องโควต้ามีลิงก์งานแล้ว จึงไม่ได้คืนโควต้า");
        continue;
      }
      if (slotLink) fields.push("linkUrl");
      if (statusIsPublishWord) fields.push("status");
      // วันที่ลง: ล้างเฉพาะเมื่อตรงกับวันที่ปิดงานของคำขอ (ค่าที่ระบบเขียน) วันอื่น = คนกรอกเอง ไม่ลบ
      if (slot.publishedDate && slot.publishedDate === requestPublish.day) fields.push("publishedDate");
    }
    if (slot.client.trim()) {
      requestProject = requestProject ?? (await requestProjectOf(ctx.orgId, requestId, r.projectName));
      // ชื่อโปรเจกต์ตอนจอง (r.projectName) ก็นับว่าเป็นค่าที่ระบบเขียน: โปรเจกต์ถูกเปลี่ยนชื่อ / ลบหลังจอง ยังล้างช่องได้
      if (!clientEqualsProject(slot.client, requestProject) && !clientEqualsProject(slot.client, { id: "", name: r.projectName })) {
        // ชื่อลูกค้าไม่ใช่ค่าที่ระบบเขียนไว้ตอนจอง (มีคนแก้ / ยกช่องให้ลูกค้าอื่น): ไม่แตะชีท ลบเฉพาะแถวจอง
        steps.push({ kind: "delete", reservationId: r.id });
        warnings.push("ช่องโควต้าในชีทถูกแก้เป็นของลูกค้าอื่นแล้ว จึงไม่ได้ล้างช่อง");
        continue;
      }
      fields.push("client");
    }
    if (isOnProcessStatus(slot.status) && !fields.includes("status")) fields.push("status");
    if (slot.booker.trim()) {
      const name = await userDisplayName(ctx.orgId, r.reservedById);
      if (name && slot.booker.trim().toLowerCase() === name.toLowerCase()) fields.push("booker");
    }
    // ข้อมูลที่คนกรอกและระบบไม่ลบ: ช่องยังนับว่าใช้อยู่ในชีท
    const kept: string[] = [];
    if (slot.status.trim() && !fields.includes("status")) kept.push(QUOTA_HEADERS.status);
    if (slot.remark.trim()) kept.push(QUOTA_HEADERS.remark);
    if (slotHasDate && !fields.includes("publishedDate")) kept.push(QUOTA_HEADERS.publishedDate);
    if (kept.length) {
      warnings.push(`ช่องในชีทยังมีข้อมูลที่คนกรอกไว้ (${kept.join(", ")}) ระบบไม่ลบให้ ช่องจึงยังนับว่าใช้อยู่ — ตรวจในชีท`);
    }
    const updates = reservationClearUpdates(row.tabTitle, parsed.columns, slot.row, fields);
    if (!updates.length) {
      steps.push({ kind: "delete", reservationId: r.id });
      continue;
    }
    const overwrites = findOverwrites(row.tabTitle, parsed.columns, fresh.rows, updates, fresh.formulas);
    assertOverwritesApproved(releaseOverwritesNeedingApproval(overwrites), deps.confirmOverwrite);
    steps.push({ kind: "sheet", reservationId: r.id, source, tabTitle: row.tabTitle, updates });
  }
  return { steps, warnings };
}

/**
 * ทำตามแผนคืนโควต้า — throw QuotaError เมื่อเขียนชีทไม่ผ่าน (ขั้นหลังจากนั้นไม่ถูกทำ) · คืนคำเตือนรวมด้วย " · " (หรือ undefined)
 * อัปเดตสำเนาของแท็บที่แตะแบบ best effort (พัง = แค่คำเตือน)
 */
export async function applyRequestQuotaRelease(ctx: StaffCtx, plan: RequestQuotaRelease, getDeps: () => QuotaDeps): Promise<string | undefined> {
  const warnings = [...plan.warnings];
  const touched = new Map<string, { source: SourceRow; tabTitle: string }>();
  let deps: QuotaDeps | undefined;
  let wroteSheet = false;
  try {
    for (const step of plan.steps) {
      if (step.kind === "sheet") {
        deps = deps ?? getDeps();
        await writeCells(step.source, step.updates, deps);
        wroteSheet = true;
        touched.set(`${step.source.id}\u0000${step.tabTitle}`, { source: step.source, tabTitle: step.tabTitle });
        await db(() => prisma.blmQuotaReservation.deleteMany({ where: { id: step.reservationId, organizationId: ctx.orgId } }));
      } else if (step.kind === "delete") {
        await db(() => prisma.blmQuotaReservation.deleteMany({ where: { id: step.reservationId, organizationId: ctx.orgId } }));
        if (step.refresh) touched.set(`${step.refresh.source.id}\u0000${step.refresh.tabTitle}`, step.refresh);
      } else {
        await db(() => prisma.blmQuotaReservation.updateMany({ where: { id: step.reservationId, organizationId: ctx.orgId }, data: { note: step.note } }));
      }
    }
  } finally {
    // เขียนชีทไปแล้วบางส่วนแล้วขั้นถัดไปพัง: สำเนายังควรตามชีท
    if (touched.size) {
      let failed = false;
      for (const t of Array.from(touched.values())) {
        try {
          deps = deps ?? getDeps();
          await refreshTab(ctx, t.source, t.tabTitle, deps);
        } catch {
          failed = true;
        }
      }
      if (failed) warnings.push(`${wroteSheet ? "คืนโควต้าในชีทแล้ว แต่หน้า Quota" : "หน้า Quota"} ยังไม่อัปเดต — กด ดึงข้อมูลชีท ในหน้า Quota`);
    }
  }
  return joinWarnings(...warnings);
}

export async function updateReservation(
  ctx: StaffCtx, id: string, input: { reservedById?: string; website?: string; projectId?: string; note?: string }, deps?: QuotaDeps,
): Promise<QuotaWriteResult> {
  const r = await db(() => prisma.blmQuotaReservation.findFirst({ where: { id, organizationId: ctx.orgId } }));
  if (!r) throw new QuotaError(404, NOT_FOUND);
  const { row, source } = await findLivePackage(ctx.orgId, r.packageId);
  const data: Prisma.BlmQuotaReservationUpdateInput = {};
  let newBooker: string | null = null; // ไม่ null = เปลี่ยนผู้จอง ต้องแก้เซลล์ชื่อผู้จองในชีทด้วย
  if (input.reservedById !== undefined) {
    const reservedById = cleanText(input.reservedById);
    const name = await db(() => checkUser(ctx.orgId, reservedById));
    data.reservedById = reservedById;
    if (reservedById !== r.reservedById) newBooker = name;
  }
  if (input.website !== undefined) data.website = cleanText(input.website, 500);
  if (input.note !== undefined) data.note = cleanText(input.note, 1000);
  if (input.projectId !== undefined) {
    const pid = cleanText(input.projectId);
    const p = pid ? await db(() => findProject(ctx.orgId, pid)) : null;
    if (pid && !p) throw new QuotaError(400, "ไม่พบโปรเจกต์");
    data.projectId = p?.id ?? "";
    data.projectName = p?.name ?? "";
  }
  // เปลี่ยนผู้จอง: เขียนชื่อใหม่ลงชีทก่อน (ชีทเป็นที่เก็บจริง) แล้วค่อยบันทึก DB — เขียนชีทไม่ผ่าน = ไม่บันทึกอะไร
  let warning: string | undefined;
  let wrote = false;
  if (newBooker !== null && deps) {
    const fresh = await freshTab(source, row.tabTitle, deps);
    const { parsed, pkg } = await locateOrSync(ctx, source, fresh, row);
    const slot = pkg.slots[r.slotIndex];
    const bu = slot ? bookerUpdate(row.tabTitle, parsed.columns, slot.row, newBooker) : null;
    if (bu && slot) {
      // ไม่มีหน้ายืนยันในขั้นนี้: เขียนเฉพาะเมื่อเซลล์ว่างหรือยังเป็นชื่อผู้จองคนเดิม — สูตร / ชื่ออื่นที่คนกรอกไว้ ไม่เขียนทับ
      const formula = findOverwrites(row.tabTitle, parsed.columns, fresh.rows, [bu], fresh.formulas).some((o) => o.oldValue.trim().startsWith("="));
      const cur = slot.booker.trim();
      const oldName = cur ? await db(() => userDisplayName(ctx.orgId, r.reservedById)) : "";
      if (formula) warning = "เซลล์ชื่อผู้จองในชีทเป็นสูตร จึงไม่ได้อัปเดตชื่อผู้จอง — แก้ที่ชีทเอง";
      else if (cur && cur.toLowerCase() !== oldName.trim().toLowerCase() && cur.toLowerCase() !== newBooker.trim().toLowerCase()) {
        warning = `ชื่อผู้จองในชีทเป็น "${cur.slice(0, 60)}" ซึ่งไม่ใช่ชื่อผู้จองคนเดิมในระบบ จึงไม่ได้เขียนทับ — แก้ที่ชีทเอง`;
      } else if (cur.toLowerCase() === newBooker.trim().toLowerCase()) {
        // ชีทเป็นชื่อใหม่อยู่แล้ว ไม่ต้องเขียน
      } else {
        await writeCells(source, [bu], deps);
        wrote = true;
      }
    } else if (slot) {
      warning = BOOKER_COLUMN_MISSING_MSG;
    }
  }
  await db(() => prisma.blmQuotaReservation.update({ where: { id: r.id }, data }));
  if (wrote && deps) {
    return finish(ctx, source, row.tabTitle, deps);
  }
  const view = await loadQuotaView(ctx, deps);
  return warning ? { view, warning } : { view };
}

export async function cancelReservation(ctx: StaffCtx, id: string, deps: QuotaDeps): Promise<QuotaWriteResult> {
  const r = await db(() => prisma.blmQuotaReservation.findFirst({ where: { id, organizationId: ctx.orgId } }));
  if (!r) throw new QuotaError(404, NOT_FOUND);
  const { row, source } = await findLivePackage(ctx.orgId, r.packageId);
  const fresh = await freshTab(source, row.tabTitle, deps);
  const { parsed, pkg } = await locateOrSync(ctx, source, fresh, row);
  const slot = pkg.slots[r.slotIndex];
  if (slot?.linkUrl) throw new QuotaError(400, "ช่องนี้มีลิงก์แล้ว ยกเลิกการจองไม่ได้ — แก้ที่ช่องโดยตรง");
  if (slot) {
    const updates = reservationClearUpdates(row.tabTitle, parsed.columns, slot.row);
    assertOverwritesApproved(findOverwrites(row.tabTitle, parsed.columns, fresh.rows, updates, fresh.formulas), deps.confirmOverwrite);
    await writeCells(source, updates, deps);
  }
  await db(() => prisma.blmQuotaReservation.delete({ where: { id: r.id } }));
  return finish(ctx, source, row.tabTitle, deps);
}
