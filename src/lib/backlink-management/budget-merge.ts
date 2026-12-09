/**
 * ตัวเลขของแท็บ Budget = ชีท Backlink Budget Tracker (แหล่งเดียวกับหน้า Report) + คำขอใน MarsOS
 * ไฟล์บริสุทธิ์: ไม่เรียก Google และไม่แตะฐานข้อมูล
 *
 * กติกา (เจ้าของสั่ง 2026-12-09: แท็บ Budget กับหน้า Report ต้องเป็นตัวเลขเดียวกัน)
 * - อนุมัติ = Initial Budget ในชีท (ก้อนเดียวทั้งโปรเจกต์) · โปรเจกต์ที่ชีทยังไม่มีงบ ใช้งบรวมทุกเดือนใน MarsOS
 * - ใช้จริง = ยอด Published ใน Expense Log ของชีท + คำขอที่ปิดงานใน MarsOS แล้วแต่ยังไม่อยู่ในชีท (นับแยกให้เห็น)
 * - รออนุมัติ / กันงบ = คำขอใน MarsOS เท่านั้น (ชีทไม่มีข้อมูลของงานที่ยังไม่ปิด)
 * - คงเหลือ = อนุมัติ − ใช้จริง (สูตรเดียวกับหน้า Report) · หลังกันงบ = คงเหลือ − กันงบ
 * - อ่านชีทไม่ได้ (sheet = null) = ใช้ตัวเลขใน MarsOS ทั้งหมด
 */
import { round2 } from "./budget";
import type { TrackerItem, TrackerLink, TrackerRow } from "./budget-tracker";
import { markerRequestId, parseBudgetTab, parseExpenseTab, urlKey, type Grid } from "./sheet-import";

export interface MergeProject { id: string; name: string; clientName: string }
export interface MergeBudget { id: string; projectId: string; period: string; approvedAmount: number; note: string }
export interface MergeRequest {
  id: string;
  projectId: string;
  status: string;
  quotedPrice: number;
  actualPrice: number | null;
  liveUrl: string;
  /** เดือนที่ปิดงาน (YYYY-MM ตามเวลาไทย) — ยังไม่ปิด / ไม่มีวันที่ = "" */
  publishedPeriod: string;
  /** เดือนงบของคำขอ ใช้แทนเมื่อไม่มีวันที่ปิดงาน */
  budgetPeriod: string;
}
export interface MergeSheet {
  rows: Pick<TrackerRow, "key" | "client" | "project" | "initial" | "used">[];
  items: Pick<TrackerItem, "key" | "date" | "url" | "cost" | "status" | "note">[];
  links: Record<string, Pick<TrackerLink, "projectId">>;
}

export interface MergeInput {
  projects: MergeProject[];
  /** งบใน MarsOS ทุกเดือน */
  budgets: MergeBudget[];
  /** คำขอทุกเดือน */
  requests: MergeRequest[];
  sheet: MergeSheet | null;
  /** id คำขอที่ระบบจำไว้ว่ามีแถวใน Expense Log แล้ว (นำเข้าจากชีท หรือ MarsOS เขียนแถวเองตอนปิดงาน) */
  inSheetIds: ReadonlySet<string>;
  /** "YYYY-MM" หรือ "all" */
  period: string;
}

export interface MergedBudgetRow {
  projectId: string;
  projectName: string;
  clientName: string;
  /** แถวงบของเดือนที่เลือกใน MarsOS (โหมดทุกเดือน = null) */
  budgetId: string | null;
  note: string;
  approved: number;
  /** sheet = อ่านจาก Initial Budget ของชีท · marsos = ชีทยังไม่มีงบของโปรเจกต์นี้ */
  approvedSource: "sheet" | "marsos";
  /** ค่า Initial Budget ที่อ่านได้จากชีท (ส่งกลับมาตอนแก้งบ เพื่อแก้เฉพาะเมื่อชีทยังเป็นค่านี้) */
  sheetApproved: number | null;
  marsosApproved: number;
  pending: number;
  reserved: number;
  actual: number;
  /** อนุมัติ − ใช้จริง (ตรงกับหน้า Report) */
  remaining: number;
  /** คงเหลือ − กันงบ */
  available: number;
  overBudget: boolean;
  /** โปรเจกต์นี้มีแถวในชีท (แท็บงบหรือ Expense Log) */
  inSheet: boolean;
  /** ใช้จริงเฉพาะเดือนที่เลือก (โหมดทุกเดือน = null) */
  actualInPeriod: number | null;
  /** คำขอที่ปิดงานแล้วแต่ยังไม่พบใน Expense Log — นับรวมใน "ใช้จริง" แล้ว หน้า Report ยังไม่นับ */
  notInSheet: { count: number; cost: number; requestIds: string[] };
  counts: Record<string, number>;
  /** เดือนที่ตั้งงบไว้ใน MarsOS */
  periods: string[];
}

export interface MergedBudgetTotals {
  approved: number; pending: number; reserved: number; actual: number; remaining: number; available: number;
  overBudget: boolean; actualInPeriod: number | null; notInSheetCount: number; notInSheetCost: number;
}

export interface MergedBudget {
  rows: MergedBudgetRow[];
  totals: MergedBudgetTotals;
  /** ชื่อโปรเจกต์ในชีทที่ยังจับคู่กับโปรเจกต์ใน MarsOS ไม่ได้ (ไม่อยู่ในตาราง) */
  unlinked: string[];
}

/**
 * ชีทที่อ่านมาใช้เป็นตัวเลขของแท็บ Budget ได้ไหม — คืนเหตุผลที่ใช้ไม่ได้ ("" = ใช้ได้)
 * ใช้ไม่ได้ = อ่าน Expense Log ไม่ครบหรือไม่เข้าใจหัวตาราง: ยอดใช้จริงจะต่ำกว่าจริงโดยไม่มีใครรู้
 * และคำขอที่ระบบจำว่าอยู่ในชีทแล้วจะไม่ถูกนับเลย จึงต้องถอยไปใช้ตัวเลขใน MarsOS ทั้งหมดพร้อมคำเตือน
 */
export function trackerSheetProblem(input: { hasExpenseTab: boolean; budgetGrid: Grid; expenseGrid: Grid; readRows: number }): string {
  if (!input.hasExpenseTab) return "ไม่พบแท็บ Expense Log";
  if (!input.expenseGrid.length) return "แท็บ Expense Log ว่าง ไม่มีหัวตาราง";
  const expense = parseExpenseTab(input.expenseGrid);
  if (!expense.ok) return expense.error;
  if (expense.truncated || input.expenseGrid.length >= input.readRows) return "แท็บ Expense Log ยาวเกินที่ระบบอ่านได้ อ่านได้ไม่ครบทุกแถว";
  if (input.budgetGrid.length) {
    const budget = parseBudgetTab(input.budgetGrid);
    if (!budget.ok) return budget.error;
    if (budget.truncated || input.budgetGrid.length >= input.readRows) return "แท็บงบยาวเกินที่ระบบอ่านได้ อ่านได้ไม่ครบทุกแถว";
  }
  return "";
}

const DONE = new Set(["PUBLISHED", "VERIFIED", "LOST"]);
const RESERVED = new Set(["APPROVED", "IN_PROGRESS"]);

export function mergeBudget(input: MergeInput): MergedBudget {
  const { sheet } = input;
  const month = input.period === "all" ? "" : input.period;
  const byId = new Map(input.projects.map((p) => [p.id, p]));

  // แถวในชีท → โปรเจกต์ใน MarsOS (หลายชื่อในชีทชี้โปรเจกต์เดียวได้ จึงรวมยอด)
  const sheetOf = new Map<string, { initial: number | null; used: number }>();
  const keyProject = new Map<string, string>();
  const unlinked: string[] = [];
  for (const r of sheet?.rows ?? []) {
    const pid = sheet!.links[r.key]?.projectId ?? null;
    if (!pid || !byId.has(pid)) {
      const name = (r.project || r.client).trim();
      if (name && !unlinked.includes(name)) unlinked.push(name);
      continue;
    }
    keyProject.set(r.key, pid);
    const cur = sheetOf.get(pid) ?? { initial: null, used: 0 };
    if (r.initial !== null) cur.initial = round2((cur.initial ?? 0) + r.initial);
    cur.used = round2(cur.used + r.used);
    sheetOf.set(pid, cur);
  }

  // รายการใน Expense Log: เครื่องหมายคำขอ, URL ของแถว Published ต่อโปรเจกต์, ยอดของเดือนที่เลือก
  const markerIds = new Set<string>();
  const urlsOf = new Map<string, Set<string>>();
  const monthUsed = new Map<string, number>();
  for (const it of sheet?.items ?? []) {
    const marked = markerRequestId(it.note);
    if (marked) markerIds.add(marked);
    if (it.status !== "published") continue;
    const pid = keyProject.get(it.key);
    if (!pid) continue;
    if (it.url) {
      const set = urlsOf.get(pid) ?? new Set<string>();
      set.add(urlKey(it.url));
      urlsOf.set(pid, set);
    }
    if (month && it.cost !== null && it.date?.startsWith(month)) monthUsed.set(pid, round2((monthUsed.get(pid) ?? 0) + it.cost));
  }

  const ids = Array.from(new Set<string>([...Array.from(sheetOf.keys()), ...input.budgets.map((b) => b.projectId), ...input.requests.map((r) => r.projectId)]));
  const rows: MergedBudgetRow[] = [];
  for (const id of ids) {
    const project = byId.get(id);
    if (!project) continue;
    const bs = input.budgets.filter((b) => b.projectId === id);
    const marsosApproved = round2(bs.reduce((a, b) => a + b.approvedAmount, 0));
    const s = sheetOf.get(id);
    const sheetApproved = s ? s.initial : null;
    const approved = sheetApproved ?? marsosApproved;
    const urls = urlsOf.get(id);

    const counts: Record<string, number> = {};
    const notInSheet = { count: 0, cost: 0, requestIds: [] as string[] };
    let pending = 0, reserved = 0, extra = 0, extraMonth = 0;
    for (const r of input.requests) {
      if (r.projectId !== id) continue;
      counts[r.status] = (counts[r.status] ?? 0) + 1;
      if (r.status === "REQUESTED") pending += r.quotedPrice;
      else if (RESERVED.has(r.status)) reserved += r.quotedPrice;
      else if (DONE.has(r.status)) {
        const cost = r.actualPrice ?? r.quotedPrice;
        const inSheet = !!sheet && (input.inSheetIds.has(r.id) || markerIds.has(r.id) || (!!r.liveUrl && !!urls?.has(urlKey(r.liveUrl))));
        if (inSheet) continue;
        extra += cost;
        if (month && (r.publishedPeriod || r.budgetPeriod) === month) extraMonth += cost;
        if (sheet) {
          notInSheet.count++;
          notInSheet.cost = round2(notInSheet.cost + cost);
          notInSheet.requestIds.push(r.id);
        }
      }
    }

    const actual = round2((s?.used ?? 0) + extra);
    const remaining = round2(approved - actual);
    const available = round2(remaining - reserved);
    const monthRow = month ? bs.find((b) => b.period === month) : undefined;
    rows.push({
      projectId: id,
      projectName: project.name,
      clientName: project.clientName ?? "",
      budgetId: monthRow?.id ?? null,
      note: monthRow?.note ?? "",
      approved,
      approvedSource: sheetApproved !== null ? "sheet" : "marsos",
      sheetApproved,
      marsosApproved,
      pending: round2(pending),
      reserved: round2(reserved),
      actual,
      remaining,
      available,
      overBudget: available < 0,
      inSheet: !!s,
      actualInPeriod: month ? round2((monthUsed.get(id) ?? 0) + extraMonth) : null,
      notInSheet,
      counts,
      periods: bs.filter((b) => b.approvedAmount > 0).map((b) => b.period).sort(),
    });
  }
  rows.sort((a, b) => a.projectName.localeCompare(b.projectName));

  const t = { approved: 0, pending: 0, reserved: 0, actual: 0, month: 0, notInSheetCount: 0, notInSheetCost: 0 };
  for (const r of rows) {
    t.approved += r.approved;
    t.pending += r.pending;
    t.reserved += r.reserved;
    t.actual += r.actual;
    t.month += r.actualInPeriod ?? 0;
    t.notInSheetCount += r.notInSheet.count;
    t.notInSheetCost += r.notInSheet.cost;
  }
  const remaining = round2(t.approved - t.actual);
  const available = round2(remaining - t.reserved);
  return {
    rows,
    totals: {
      approved: round2(t.approved), pending: round2(t.pending), reserved: round2(t.reserved), actual: round2(t.actual),
      remaining, available, overBudget: available < 0,
      actualInPeriod: month ? round2(t.month) : null,
      notInSheetCount: t.notInSheetCount, notInSheetCost: round2(t.notInSheetCost),
    },
    unlinked,
  };
}

/** ผลของด่านเช็คงบตอนอนุมัติคำขอ — ตัวเลขทั้งโปรเจกต์ ชุดเดียวกับแท็บ Budget */
export interface ApproveBudgetCheck {
  approved: number;
  /** sheet = Initial Budget ของชีท · marsos = งบรวมทุกเดือนใน MarsOS (ชีทไม่มีงบของโปรเจกต์นี้ หรืออ่านชีทไม่ได้) */
  approvedSource: "sheet" | "marsos";
  /** กันงบหลังอนุมัติ (รวมคำขอนี้) */
  reserved: number;
  actual: number;
  /** คงเหลือหลังอนุมัติคำขอนี้ = อนุมัติ − ใช้จริง − กันงบ (ค่า "หลังกันงบ" ของแท็บ Budget เมื่อนับคำขอนี้ด้วย) */
  remaining: number;
  overBudget: boolean;
  /** มีงบตั้งไว้ (Initial Budget ในชีท หรือแถวงบใน MarsOS) */
  hasBudget: boolean;
  /** อ่านชีทได้ — false = ตัวเลขมาจาก MarsOS อย่างเดียว */
  sheetRead: boolean;
}

/**
 * ด่านเช็คงบตอนอนุมัติ (เจ้าของสั่ง 2026-12-09: เช็คกับยอดคงเหลือทั้งโปรเจกต์ ไม่คิดรายเดือนแล้ว)
 * สมมติว่าคำขอ candidate ถูกอนุมัติ (กันงบตามราคาที่ขอ) แล้วคิดด้วย mergeBudget ตัวเดียวกับแท็บ Budget
 * budgets / requests ของโปรเจกต์อื่นถูกตัดทิ้ง · candidate ไม่อยู่ในรายการก็นับให้
 */
export function approveBudgetCheck(input: {
  project: MergeProject;
  budgets: MergeBudget[];
  requests: MergeRequest[];
  candidate: { id: string; quotedPrice: number };
  sheet: MergeSheet | null;
  inSheetIds: ReadonlySet<string>;
}): ApproveBudgetCheck {
  const pid = input.project.id;
  const budgets = input.budgets.filter((b) => b.projectId === pid);
  const requests = input.requests.filter((r) => r.projectId === pid && r.id !== input.candidate.id);
  requests.push({
    id: input.candidate.id, projectId: pid, status: "APPROVED", quotedPrice: input.candidate.quotedPrice,
    actualPrice: null, liveUrl: "", publishedPeriod: "", budgetPeriod: "",
  });
  const row = mergeBudget({ projects: [input.project], budgets, requests, sheet: input.sheet, inSheetIds: input.inSheetIds, period: "all" })
    .rows.find((r) => r.projectId === pid);
  if (!row) throw new Error("approveBudgetCheck: ไม่พบแถวงบของโปรเจกต์");
  return {
    approved: row.approved,
    approvedSource: row.approvedSource,
    reserved: row.reserved,
    actual: row.actual,
    remaining: row.available,
    overBudget: row.available < 0,
    hasBudget: row.sheetApproved !== null || budgets.length > 0,
    sheetRead: !!input.sheet,
  };
}
