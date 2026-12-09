"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, ExternalLink, Loader2, Pencil, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Chip, EmptyState, KpiTile, MeterBar, Panel } from "@/components/ds";
import { STATUS_LABEL, type BlmStatus } from "@/lib/backlink-management/types";
import { api, money, type Meta } from "./shared";

// ตัวเลขชุดเดียวกับหน้า Report: อนุมัติ / ใช้จริง / คงเหลือ อ่านจากชีท Backlink Budget Tracker (งบก้อนเดียวทั้งโปรเจกต์)
// รออนุมัติ / กันงบ มาจากคำขอใน MarsOS · รวมตัวเลขที่ /api/backlink-management/budgets (budget-merge.ts)
interface BudgetRow {
  projectId: string; projectName: string; clientName: string; note: string;
  approved: number; approvedSource: "sheet" | "marsos"; sheetApproved: number | null; marsosApproved: number;
  pending: number; reserved: number; actual: number; remaining: number; available: number; overBudget: boolean;
  inSheet: boolean; actualInPeriod: number | null;
  notInSheet: { count: number; cost: number; requestIds: string[] };
  counts: Record<string, number>; periods: string[];
}
interface BudgetTotals {
  approved: number; pending: number; reserved: number; actual: number; remaining: number; available: number;
  overBudget: boolean; actualInPeriod: number | null; notInSheetCount: number; notInSheetCost: number;
}
interface BudgetResp {
  period: string; rows: BudgetRow[]; totals: BudgetTotals; unlinked: string[];
  sheetUrl: string; sheetRead: boolean; sheetWrite: boolean; sheetWarning?: string;
}
interface ExpenseLogResp { result: { action: string; row: number; warning: string } }

const blankRow = (p: { id: string; name: string; clientName: string }): BudgetRow => ({
  projectId: p.id, projectName: p.name, clientName: p.clientName, note: "",
  approved: 0, approvedSource: "marsos", sheetApproved: null, marsosApproved: 0,
  pending: 0, reserved: 0, actual: 0, remaining: 0, available: 0, overBudget: false,
  inSheet: false, actualInPeriod: null, notInSheet: { count: 0, cost: 0, requestIds: [] }, counts: {}, periods: [],
});

export default function BudgetTab({ period, projectId, meta, refreshKey }: { period: string; projectId: string; meta: Meta | null; refreshKey: number }) {
  const [data, setData] = useState<BudgetResp | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [val, setVal] = useState("");
  const [saving, setSaving] = useState(false);
  const [logging, setLogging] = useState<string | null>(null);
  const isAll = period === "";
  const canEdit = !!meta?.me.canApprove;

  const load = useCallback(async () => {
    try {
      setData(await api<BudgetResp>(`/api/backlink-management/budgets?period=${isAll ? "all" : period}`));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "โหลดไม่สำเร็จ");
    }
  }, [period, isAll]);
  useEffect(() => { void load(); }, [load, refreshKey]);
  // เปลี่ยนเดือน / โปรเจกต์ระหว่างแก้งบ = เลิกแก้ (ค่าที่พิมพ์ค้างเป็นของมุมมองเดิม บันทึกแล้วจะลงผิดเดือน)
  useEffect(() => { setEditing(null); setVal(""); }, [period, projectId]);

  async function save(r: BudgetRow) {
    const n = Number(val);
    if (val.trim() === "" || !Number.isFinite(n) || n < 0) return toast.error("งบต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป");
    setSaving(true);
    try {
      const res = await api<{ sheet?: { action: string; row: number; warning: string } | null; sheetWrite?: boolean }>("/api/backlink-management/budgets", {
        method: "PUT",
        json: { projectId: r.projectId, period: isAll ? "all" : period, approvedAmount: n, expectedSheet: r.sheetApproved, ...(isAll ? {} : { note: r.note }) },
      });
      const sheet = res.sheet;
      toast.success(sheet && sheet.action !== "none" ? `บันทึกงบแล้ว · ลงชีท Budget Tracker แถว ${sheet.row} แล้ว` : "บันทึกงบแล้ว");
      if (sheet?.warning) toast.warning(`งบบันทึกใน MarsOS แล้ว แต่ชีท Budget Tracker: ${sheet.warning}`, { duration: 12000 });
      else if (res.sheetWrite === false && r.approvedSource === "sheet") {
        toast.warning("งบบันทึกใน MarsOS แล้ว แต่เครื่องนี้ไม่ได้เปิดการเขียนชีท ตัวเลขอนุมัติยังเป็นค่าเดิมจากชีท", { duration: 12000 });
      }
      setEditing(null);
      void load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "บันทึกไม่สำเร็จ");
    } finally {
      setSaving(false);
    }
  }

  // คำขอที่ปิดงานแล้วแต่ยังไม่มีแถวใน Expense Log: เพิ่มแถวใหม่ต่อท้ายทีละคำขอ (ไม่แตะแถวเดิมในชีท)
  async function logToSheet(r: BudgetRow) {
    const ok = confirm(
      `ลงชีท Budget Tracker ${r.notInSheet.count} รายการ รวม ${money(r.notInSheet.cost)} ของโปรเจกต์ ${r.projectName}?\n\n`
      + "ระบบจะเพิ่มแถวใหม่ต่อท้ายแท็บ Expense Log (ไม่แตะแถวเดิม)\n"
      + "เปิดชีทตรวจก่อน: ถ้ารายการเหล่านี้มีคนพิมพ์ลงชีทไว้แล้วด้วย URL อื่น ยอดใช้จริงจะถูกนับซ้ำ",
    );
    if (!ok) return;
    setLogging(r.projectId);
    let done = 0, off = false;
    const problems: string[] = [];
    try {
      for (const id of r.notInSheet.requestIds) {
        try {
          const res = await api<ExpenseLogResp>(`/api/backlink-management/requests/${id}/expense-log`, { method: "POST", json: {} });
          if (res.result.action === "skipped") { off = true; break; }
          if (res.result.action === "append" || res.result.action === "exists") done++;
          if (res.result.warning) problems.push(res.result.warning);
        } catch (e) {
          problems.push(e instanceof Error ? e.message : "ลงชีทไม่สำเร็จ");
        }
      }
      if (off) toast.warning("เครื่องนี้ไม่ได้เปิดการเขียนชีท (เขียนชีทจริงเฉพาะระบบใช้งานจริง)", { duration: 10000 });
      else if (done > 0) toast.success(`ลงชีท Budget Tracker แล้ว ${done} รายการ`);
      if (problems.length) toast.warning(Array.from(new Set(problems)).slice(0, 3).join(" · "), { duration: 15000 });
      void load();
    } finally {
      setLogging(null);
    }
  }

  if (!data) return <div className="flex justify-center py-10 text-gray-400"><Loader2 className="h-5 w-5 animate-spin" /></div>;
  const rows = projectId ? data.rows.filter((r) => r.projectId === projectId) : data.rows;
  const month = isAll ? "" : data.period;
  const t = projectId
    ? rows.reduce((a, r) => ({
        approved: a.approved + r.approved, pending: a.pending + r.pending, reserved: a.reserved + r.reserved, actual: a.actual + r.actual,
        remaining: a.remaining + r.remaining, available: a.available + r.available,
        actualInPeriod: a.actualInPeriod + (r.actualInPeriod ?? 0), notInSheetCount: a.notInSheetCount + r.notInSheet.count, notInSheetCost: a.notInSheetCost + r.notInSheet.cost,
      }), { approved: 0, pending: 0, reserved: 0, actual: 0, remaining: 0, available: 0, actualInPeriod: 0, notInSheetCount: 0, notInSheetCost: 0 })
    : { ...data.totals, actualInPeriod: data.totals.actualInPeriod ?? 0 };
  // โปรเจกต์ที่ยังไม่มีแถวงบ/คำขอ ให้ตั้งงบได้จากการเลือกโปรเจกต์ด้านบน
  const selected = projectId && rows.length === 0 ? meta?.projects.find((p) => p.id === projectId) : null;
  const shown = [...rows, ...(selected ? [blankRow(selected)] : [])];
  const usedHint = [month ? `เดือน ${month}: ${money(t.actualInPeriod)}` : "", t.notInSheetCount > 0 ? `ยังไม่ลงชีท ${t.notInSheetCount} รายการ` : ""].filter(Boolean).join(" · ");
  const leftHint = t.available < 0 ? `เกินงบ · หลังกันงบ ${money(t.available)}` : t.reserved > 0 ? `หลังกันงบ ${money(t.available)}` : undefined;

  return (
    <div className="space-y-4">
      {data.sheetWarning ? (
        <div role="alert" className="rounded-2xl border border-amber-300/70 bg-amber-50 px-4 py-3 text-xs text-amber-900 dark:border-amber-400/40 dark:bg-amber-400/10 dark:text-amber-200">
          {data.sheetWarning}
        </div>
      ) : null}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <KpiTile label="อนุมัติ" value={money(t.approved)} tone="blue" hint="งบทั้งโปรเจกต์" />
        <KpiTile label="รออนุมัติ" value={money(t.pending)} tone="warm" hint="ยังไม่นับในงบ" />
        <KpiTile label="กันงบ" value={money(t.reserved)} tone="sky" hint="อนุมัติแล้ว ยังไม่ปิดงาน" />
        <KpiTile label="ใช้จริง" value={money(t.actual)} tone="mist" hint={usedHint || undefined} />
        <KpiTile label="คงเหลือ" value={money(t.remaining)} tone={t.remaining < 0 || t.available < 0 ? "warm" : "navy"} hint={leftHint} />
      </div>
      <Panel
        title="งบรายโปรเจกต์ · ทั้งโปรเจกต์"
        subtitle={data.sheetRead ? "อนุมัติ / ใช้จริง / คงเหลือ ตรงกับหน้า Report (ชีท Backlink Budget Tracker) · รออนุมัติ / กันงบ จากคำขอใน MarsOS" : undefined}
        actions={data.sheetUrl ? (
          <a href={data.sheetUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-brand-navy hover:underline">
            เปิดชีท <ExternalLink className="h-3 w-3" />
          </a>
        ) : undefined}
        padded={false}
        bodyClassName="p-4 pt-3 md:p-5 md:pt-4"
      >
        {shown.length === 0 ? (
          <EmptyState title="ยังไม่มีงบหรือคำขอ" description="เลือกโปรเจกต์ด้านบนเพื่อตั้งงบ หรือสร้างคำขอใหม่" />
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-white/80 bg-white/70 shadow-sm">
            <table className="tbl w-full text-xs">
              <thead>
                <tr>
                  <th className="text-left">โปรเจกต์</th><th className="num">อนุมัติ</th><th className="num">รออนุมัติ</th><th className="num">กันงบ</th>
                  <th className="num">ใช้จริง</th><th className="num">คงเหลือ</th><th className="min-w-[140px] text-left">การใช้งบ</th><th className="text-left">คำขอ</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => {
                  const used = r.reserved + r.actual;
                  return (
                    <tr key={r.projectId}>
                      <td className="whitespace-nowrap">{r.projectName}</td>
                      <td className="num whitespace-nowrap">
                        {editing === r.projectId ? (
                          <span className="inline-flex items-center gap-1">
                            <Input type="number" min={0} className="h-8 w-28" value={val} onChange={(e) => setVal(e.target.value)} autoFocus aria-label="งบทั้งโปรเจกต์" />
                            <Button size="sm" className="h-8 px-2" disabled={saving} onClick={() => save(r)} aria-label="บันทึกงบ">
                              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                            </Button>
                            <Button size="sm" variant="ghost" className="h-8 px-2" disabled={saving} onClick={() => setEditing(null)} aria-label="ยกเลิก"><X className="h-3.5 w-3.5" /></Button>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1">
                            {money(r.approved)}
                            {canEdit ? (
                              <button type="button" aria-label="แก้งบ" className="p-1 text-gray-400 hover:text-brand-navy" onClick={() => { setEditing(r.projectId); setVal(String(r.approved)); }}>
                                <Pencil className="h-3 w-3" />
                              </button>
                            ) : null}
                          </span>
                        )}
                        {data.sheetRead && r.approvedSource === "marsos" && r.approved > 0 ? (
                          <div className="text-[10px] font-normal text-amber-600 dark:text-amber-300">ชีทยังไม่มีงบของโปรเจกต์นี้ · ใช้งบใน MarsOS</div>
                        ) : null}
                        {r.approvedSource === "sheet" && r.marsosApproved > 0 && r.marsosApproved !== r.approved ? (
                          <div className="text-[10px] font-normal text-gray-400">ใน MarsOS ตั้งไว้ {money(r.marsosApproved)}</div>
                        ) : null}
                      </td>
                      <td className="num whitespace-nowrap">{money(r.pending)}</td>
                      <td className="num whitespace-nowrap">{money(r.reserved)}</td>
                      <td className="num whitespace-nowrap">
                        {money(r.actual)}
                        {month && r.actualInPeriod !== null && r.actual > 0 ? <div className="text-[10px] font-normal text-gray-400">เดือน {month}: {money(r.actualInPeriod)}</div> : null}
                        {r.notInSheet.count > 0 ? (
                          <div className="text-[10px] font-normal text-amber-600 dark:text-amber-300">
                            ยังไม่ลงชีท {r.notInSheet.count} รายการ ({money(r.notInSheet.cost)})
                            {canEdit ? (
                              <button type="button" className="ml-1 underline hover:text-brand-navy disabled:opacity-50" disabled={logging !== null} onClick={() => logToSheet(r)}>
                                {logging === r.projectId ? "กำลังลงชีท…" : "ลงชีท"}
                              </button>
                            ) : null}
                          </div>
                        ) : null}
                      </td>
                      <td className={`num whitespace-nowrap ${r.remaining < 0 || r.overBudget ? "font-semibold text-red-600 dark:text-red-400" : ""}`}>
                        {money(r.remaining)}
                        {r.reserved > 0 ? <div className="text-[10px] font-normal text-gray-400">หลังกันงบ {money(r.available)}</div> : null}
                      </td>
                      <td><MeterBar value={used} max={r.approved || 1} tone={r.overBudget || (!r.approved && used > 0) ? "bad" : used / (r.approved || 1) > 0.8 ? "warn" : "ok"} ariaLabel="การใช้งบ" /></td>
                      <td>
                        <div className="flex flex-wrap gap-1">
                          {Object.entries(r.counts).map(([s, c]) => <Chip key={s} tone="muted">{STATUS_LABEL[s as BlmStatus] ?? s} {c}</Chip>)}
                          {r.overBudget ? <Chip tone="bad">เกินงบ</Chip> : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {!projectId && data.unlinked.length > 0 ? (
          <p className="mt-2 text-xs text-gray-400">
            โปรเจกต์ในชีทที่ยังไม่ได้จับคู่กับ MarsOS (ไม่อยู่ในตารางนี้): {data.unlinked.slice(0, 8).join(", ")}{data.unlinked.length > 8 ? ` และอีก ${data.unlinked.length - 8}` : ""} · เปิดแท็บ Report เพื่อจับคู่
          </p>
        ) : null}
        {!meta?.me.canApprove ? <p className="mt-2 text-xs text-gray-400">เฉพาะ ADMIN / SEO Manager เท่านั้นที่ตั้งงบได้</p> : null}
      </Panel>
    </div>
  );
}
