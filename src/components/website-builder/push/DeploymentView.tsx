"use client";

import { useState } from "react";
import Link from "next/link";
import { AlertTriangle, Check, ChevronDown, ChevronRight, Circle, ExternalLink, Loader2, Undo2, XCircle } from "lucide-react";
import { Chip, Panel, type ChipTone } from "@/components/ds";
import { Button } from "@/components/ui/button";
import {
  DEPLOY_PHASE_LABEL, DEPLOY_STATUS_LABEL, isDeployFinal, type DeployReport, type DeployStatus, type DeploymentDto,
} from "@/lib/website-builder/deploy-types";
import { fmtDateTime } from "../shared";
import { actionLabel, phaseStates, progressPercent, safeHref, warningText } from "./push-logic";

export const KIND_LABEL: Record<string, string> = { PREVIEW: "Preview", FINAL: "เว็บจริง", ROLLBACK: "ย้อนกลับ" };

const STATUS_TONE: Record<DeployStatus, ChipTone> = {
  QUEUED: "info", RUNNING: "info", WAITING: "info", NEEDS_CONFIRMATION: "warn", DONE: "ok", FAILED: "bad", ROLLED_BACK: "muted", CANCELLED: "muted",
};

export function DeployStatusChip({ status }: { status: DeployStatus }) {
  return <Chip tone={STATUS_TONE[status]} dot>{DEPLOY_STATUS_LABEL[status]}</Chip>;
}

export function PhaseList({ d }: { d: DeploymentDto }) {
  const pct = progressPercent(d.progress);
  return (
    <div className="grid gap-2">
      <ol className="grid gap-1.5">
        {phaseStates(d).map(({ phase, state }) => (
          <li key={phase} className={`flex items-center gap-2 text-[13px] ${state === "waiting" ? "text-gray-400" : state === "current" ? "font-medium text-brand-navy" : "text-gray-700"}`}>
            {state === "done" ? <Check className="h-4 w-4 shrink-0 text-emerald-600" />
              : state === "current" ? (isDeployFinal(d.status) ? <XCircle className="h-4 w-4 shrink-0 text-red-600" /> : <Loader2 className="h-4 w-4 shrink-0 animate-spin text-brand-blue" />)
              : <Circle className="h-4 w-4 shrink-0" />}
            <span>{DEPLOY_PHASE_LABEL[phase]}</span>
          </li>
        ))}
      </ol>
      {d.progress && pct !== null ? (
        <div>
          <div className="h-2 overflow-hidden rounded-full bg-gray-100">
            <div className="h-full rounded-full bg-brand-blue transition-all" style={{ width: `${pct}%` }} />
          </div>
          <p className="mt-1 text-xs text-gray-500">{d.progress.done} / {d.progress.total} {d.progress.unit} ({pct}%)</p>
        </div>
      ) : null}
    </div>
  );
}

export function ErrorBox({ error }: { error: { code: string; message: string } }) {
  return (
    <div className="flex gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-800">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="min-w-0">
        <p className="break-words">{error.message}</p>
        <p className="mt-0.5 font-mono text-xs text-red-700">{error.code}</p>
      </div>
    </div>
  );
}

export function LogBox({ lines }: { lines: string[] }) {
  const [open, setOpen] = useState(false);
  if (lines.length === 0) return null;
  return (
    <div>
      <button type="button" className="inline-flex items-center gap-1 text-xs text-gray-600 hover:text-brand-blue" onClick={() => setOpen((v) => !v)}>
        {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}บันทึกการทำงาน ({lines.length} บรรทัด)
      </button>
      {open ? (
        <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-xl border border-gray-100 bg-gray-50 p-3 font-mono text-[11px] leading-relaxed text-gray-700">{lines.join("\n")}</pre>
      ) : null}
    </div>
  );
}

export function ConfirmBox({ d, busy, onForce, onCancel }: { d: DeploymentDto; busy: boolean; onForce: () => void; onCancel: () => void }) {
  const c = d.confirm;
  if (!c) return null;
  return (
    <div className="grid gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-3 text-[13px] text-amber-900">
      <p className="flex items-center gap-1.5 font-medium"><AlertTriangle className="h-4 w-4" />เว็บถูกแก้ใน WordPress หลัง push ครั้งก่อน</p>
      <p>ถ้าเขียนทับ การแก้ไขเหล่านี้ใน WordPress จะหายไป</p>
      {c.pages.length > 0 ? (
        <ul className="grid gap-1">
          {c.pages.map((p) => (
            <li key={p.pageId} className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{p.title}</span>
              <Chip tone={p.state === "deleted" ? "bad" : "warn"}>{p.state === "deleted" ? "ถูกลบใน WordPress" : "ถูกแก้ใน WordPress"}</Chip>
            </li>
          ))}
        </ul>
      ) : null}
      {c.kit ? <p>ตั้งค่าไซต์ของ Elementor (สี ฟอนต์ ฯลฯ) ถูกแก้ใน WordPress ด้วย</p> : null}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="destructive" size="sm" disabled={busy} onClick={onForce}>เขียนทับ</Button>
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={onCancel}>ยกเลิก push</Button>
      </div>
    </div>
  );
}

export function ReportView({ report, kind, projectId }: { report: DeployReport; kind: string; projectId: string }) {
  return (
    <div className="grid gap-3">
      <div className="overflow-x-auto rounded-2xl border border-gray-100">
        <table className="w-full text-left text-[13px]">
          <thead className="bg-gray-50 text-xs text-gray-500">
            <tr><th className="px-3 py-2 font-medium">หน้า</th><th className="px-3 py-2 font-medium">ผล</th><th className="px-3 py-2 font-medium">ลิงก์</th></tr>
          </thead>
          <tbody>
            {report.pages.map((p) => {
              const href = safeHref(p.url);
              return (
                <tr key={p.pageId} className="border-t border-gray-100">
                  <td className="px-3 py-2">{p.title}</td>
                  <td className="px-3 py-2">{actionLabel(p.action)}</td>
                  <td className="px-3 py-2">
                    {href ? (
                      <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-brand-blue hover:underline">
                        เปิดหน้า<ExternalLink className="h-3 w-3" />
                      </a>
                    ) : "-"}
                  </td>
                </tr>
              );
            })}
            {report.pages.length === 0 ? <tr><td colSpan={3} className="px-3 py-3 text-gray-500">ไม่มีหน้าในรายงาน</td></tr> : null}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap gap-1.5 text-xs">
        {report.seo ? <Chip tone="info">SEO เขียนแล้ว {report.seo.written} · ข้าม {report.seo.skipped}</Chip> : <Chip tone="muted">ไม่มีข้อมูล SEO</Chip>}
        <Chip tone={report.unpublished > 0 ? "warn" : "muted"}>ยังไม่เผยแพร่ {report.unpublished} หน้า</Chip>
        {report.kitChanged ? <Chip tone="info">ตั้งค่าไซต์ Elementor ถูกอัปเดต</Chip> : null}
      </div>
      {report.warnings.length > 0 ? (
        <ul className="grid gap-1 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[13px] text-amber-900">
          {report.warnings.map((w, i) => <li key={`${w.code}-${i}`}>{warningText(w.code, w.message)} <span className="font-mono text-xs text-amber-700">({w.code})</span></li>)}
        </ul>
      ) : null}
      {kind === "FINAL" ? (
        <Link href={`/website-builder/projects/${projectId}/handover`} className="inline-flex w-fit items-center gap-1 text-[13px] font-medium text-brand-blue hover:underline">
          ไปขั้นส่งมอบ<ChevronRight className="h-4 w-4" />
        </Link>
      ) : null}
    </div>
  );
}

export function HistoryList({ items, selectedId, onSelect }: { items: DeploymentDto[]; selectedId: string | null; onSelect: (id: string) => void }) {
  return (
    <Panel title="ประวัติการ push">
      {items.length === 0 ? <p className="text-[13px] text-gray-500">ยังไม่เคย push</p> : (
        <ul className="grid gap-2">
          {items.map((h) => (
            <li key={h.id}>
              <button
                type="button"
                onClick={() => onSelect(h.id)}
                className={`flex w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl border p-3 text-left text-[13px] transition-colors hover:border-brand-blue ${h.id === selectedId ? "border-brand-blue" : "border-gray-100"}`}
              >
                <span className="inline-flex items-center gap-1 font-medium text-brand-navy">{h.kind === "ROLLBACK" ? <Undo2 className="h-3.5 w-3.5" /> : null}{KIND_LABEL[h.kind] ?? h.kind}</span>
                <DeployStatusChip status={h.status} />
                <span className="text-xs text-gray-500">เริ่ม {fmtDateTime(h.startedAt ?? h.createdAt)}</span>
                <span className="text-xs text-gray-500">จบ {fmtDateTime(h.finishedAt)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
