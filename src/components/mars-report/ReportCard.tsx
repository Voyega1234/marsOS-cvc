"use client";

import { memo, useRef, useState } from "react";
import { Check, ChevronDown, Download, Loader2, RefreshCw, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { fmtThb } from "@/lib/ai-cost-format";
import { preloadGoogleDocsExport } from "@/lib/google-docs-export";
import { exportReport, type ExportKind } from "@/lib/mars-report/export";
import { OUTPUTS, outlineIds } from "@/lib/mars-report/skills";
import { SOURCES } from "@/lib/mars-report/sources";
import type { PlanChange, ReportMsg } from "@/lib/mars-report/thread";
import type { ReportModel } from "@/lib/mars-report/types";
import { PlanCard } from "./PlanCard";
import { ReportFiles, nothingToMake } from "./ReportFiles";
import { OutputIcon } from "./ReportPicker";
import { ReportView } from "./ReportView";

function Progress({ msg }: { msg: ReportMsg }) {
  return (
    <ul aria-live="polite" className="space-y-2">
      {msg.tasks.map((t) => {
        const s = msg.states[t.source];
        const waiting = msg.phase === "collect" && (!s || s.state === "loading");
        return (
          <li key={t.source} className="flex items-start gap-2.5 text-sm">
            <span className="mt-0.5 grid size-4 shrink-0 place-items-center">
              {waiting ? <Loader2 aria-hidden className="size-4 animate-spin text-brand-blue motion-reduce:animate-none" />
                : s?.state === "done" ? <Check aria-hidden className="size-4 text-emerald-600" />
                : <TriangleAlert aria-hidden className="size-4 text-amber-600" />}
            </span>
            <span className="text-gray-600">
              <span className="font-medium text-brand-navy">{SOURCES[t.source].label}</span> {t.target.name}
              {s?.state === "error" && <span className="block text-amber-700">{s.error}</span>}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

export const ReportCard = memo(function ReportCard({ msg, busy, model, onDraft, onStart, onAnalyze, onRerun }: {
  msg: ReportMsg;
  busy: boolean;
  /** the chosen model, for the price on the plan */
  model: ReportModel | null;
  onDraft: (id: string, change: PlanChange) => void;
  onStart: (id: string) => void;
  onAnalyze: (id: string) => void;
  onRerun: (id: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [exporting, setExporting] = useState<ExportKind | null>(null);
  const [making, setMaking] = useState(false);
  const working = making || exporting !== null;
  const report = msg.report;
  const failed = msg.tasks.some((t) => msg.states[t.source]?.state === "error");

  // No `await` before exportReport: the browser allows the Google window only during the click
  function download(kind: ExportKind) {
    const article = box.current?.querySelector("article");
    if (!report || !article || working) return;
    const job = exportReport(kind, article, report);
    setExporting(kind);
    job.then(
      (n) => toast.success(n.message, { description: n.detail, duration: n.detail || n.action ? 15000 : undefined, action: n.action && { label: n.action.label, onClick: () => window.open(n.action!.url, "_blank", "noopener") } }),
      (e: unknown) => toast.error("ดาวน์โหลดรายงานไม่สำเร็จ", { description: e instanceof Error ? e.message : undefined }),
    ).finally(() => setExporting(null));
  }

  if (report && msg.phase === "plan") {
    return (
      <div className="space-y-5">
        {failed && <Progress msg={msg} />}
        {msg.notes.length > 0 && <ul className="space-y-1 text-sm text-gray-500">{msg.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>}
        <PlanCard msg={msg} model={model} onDraft={onDraft} onStart={onStart} />
      </div>
    );
  }

  // The first writing: the page stays closed until text and charts can appear together
  if (report && msg.phase === "analyze" && !report.analysis) {
    const slides = outlineIds(report).filter((id) => !report.hidden?.includes(id)).length;
    return (
      <div className="space-y-5">
        {failed && <Progress msg={msg} />}
        <div role="status" className="flex items-start gap-3 rounded-2xl border border-border px-4 py-4">
          <Loader2 aria-hidden className="mt-0.5 size-5 shrink-0 animate-spin text-brand-blue motion-reduce:animate-none" />
          <div className="min-w-0 text-sm">
            <p className="font-medium text-brand-navy">กำลังเขียนรายงาน {report.subject} {slides} สไลด์</p>
            <p className="mt-0.5 text-gray-600">{msg.web !== false && "ค้นข้อมูลภายนอกประกอบไปพร้อมกัน "}ปกติใช้ 1 ถึง 2 นาที เสร็จแล้วบทวิเคราะห์กับกราฟจะขึ้นพร้อมกัน</p>
          </div>
        </div>
        {!!msg.make?.outputs.length && <ReportFiles msg={msg} outputs={msg.make.outputs} run={msg.make.id} busy={busy} onWorking={setMaking} />}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {(!report || failed) && <Progress msg={msg} />}
      {!report && msg.phase === "stopped" && <p className="text-sm text-gray-600">หยุดก่อนรายงานเสร็จ</p>}
      {!report && msg.phase === "failed" && <p className="text-sm text-red-700">อ่านข้อมูลไม่ได้เลย จึงทำรายงานไม่ได้</p>}
      {!report && (msg.phase === "stopped" || msg.phase === "failed") && (
        <button type="button" className="btn-secondary" disabled={busy} onClick={() => onRerun(msg.id)}><RefreshCw aria-hidden className="size-4" />ลองอีกครั้ง</button>
      )}
      {msg.notes.length > 0 && <ul className="space-y-1 text-sm text-gray-500">{msg.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>}

      {report && (
        <>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <p className="min-w-0 flex-1 text-sm text-gray-600" aria-live="polite">
              {msg.phase === "analyze" ? <span className="inline-flex items-center gap-2"><Loader2 aria-hidden className="size-4 animate-spin text-brand-blue motion-reduce:animate-none" />กำลังเขียนบทวิเคราะห์</span>
                : report.analysis ? report.usage && <span title={`${report.usage.inputTokens.toLocaleString("en-US")} token เข้า, ${report.usage.outputTokens.toLocaleString("en-US")} token ออก`}>เขียนโดย {report.usage.model} ค่า AI {fmtThb(report.usage.costUsd)}</span>
                : <span className="text-amber-700">{report.analysisError ?? "ยังไม่มีบทวิเคราะห์"}</span>}
            </p>
            {msg.phase !== "analyze" && !nothingToMake(msg) && (
              <button type="button" className="btn-secondary" disabled={busy || working} onClick={() => onAnalyze(msg.id)}><RefreshCw aria-hidden className="size-4" />{report.analysis ? "เขียนบทวิเคราะห์ใหม่" : "เขียนบทวิเคราะห์"}</button>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button" className="btn-primary disabled:opacity-60" disabled={msg.phase === "analyze" || working} onPointerEnter={preloadGoogleDocsExport} onFocus={preloadGoogleDocsExport}>
                  {working ? <Loader2 aria-hidden className="size-4 animate-spin motion-reduce:animate-none" /> : <Download aria-hidden className="size-4" />}
                  {working ? "กำลังเตรียมไฟล์" : "ดาวน์โหลด"}
                  {!working && <ChevronDown aria-hidden className="size-4" />}
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-72 rounded-2xl p-1.5">
                {OUTPUTS.map((k) => (
                  <DropdownMenuItem key={k.id} onClick={() => download(k.id)} className="gap-3 rounded-xl px-3 py-2.5">
                    <OutputIcon id={k.id} className="text-brand-blue" />
                    <span><span className="block text-sm font-medium">{k.label}</span><span className="block text-xs text-gray-500">{k.hint}</span></span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          {!!msg.make?.outputs.length && <ReportFiles msg={msg} outputs={msg.make.outputs} run={msg.make.id} busy={busy} onWorking={setMaking} />}
          <div ref={box}><ReportView report={report} /></div>
        </>
      )}
    </div>
  );
});
