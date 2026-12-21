"use client";

import { memo, useRef, useState } from "react";
import { Check, ChevronDown, Download, FileCode2, FileSpreadsheet, FileText, Loader2, RefreshCw, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { fmtThb } from "@/lib/ai-cost-format";
import { preloadGoogleDocsExport } from "@/lib/google-docs-export";
import { exportReport, type ExportKind } from "@/lib/mars-report/export";
import { SOURCES } from "@/lib/mars-report/sources";
import type { ReportMsg } from "@/lib/mars-report/thread";
import { ReportView } from "./ReportView";

const KINDS: { kind: ExportKind; label: string; hint: string; icon: typeof FileText }[] = [
  { kind: "html", label: "HTML", hint: "หน้าตาเหมือนบนจอ เปิดได้ทุกเครื่อง", icon: FileCode2 },
  { kind: "doc", label: "Google Doc", hint: "กราฟและการ์ดเป็นภาพ ข้อความแก้ได้", icon: FileText },
  { kind: "sheet", label: "Google Sheet", hint: "รายงาน 1 แท็บ และข้อมูลครบทุกแถว", icon: FileSpreadsheet },
];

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

export const ReportCard = memo(function ReportCard({ msg, busy, onAnalyze, onRerun }: {
  msg: ReportMsg;
  busy: boolean;
  onAnalyze: (id: string) => void;
  onRerun: (id: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [exporting, setExporting] = useState<ExportKind | null>(null);
  const report = msg.report;
  const failed = msg.tasks.some((t) => msg.states[t.source]?.state === "error");

  // No `await` before exportReport: the browser allows the Google window only during the click
  function download(kind: ExportKind) {
    const article = box.current?.querySelector("article");
    if (!report || !article || exporting) return;
    const job = exportReport(kind, article, report);
    setExporting(kind);
    job.then(
      (n) => toast.success(n.message, { description: n.detail, duration: n.detail || n.action ? 15000 : undefined, action: n.action && { label: n.action.label, onClick: () => window.open(n.action!.url, "_blank", "noopener") } }),
      (e: unknown) => toast.error("ดาวน์โหลดรายงานไม่สำเร็จ", { description: e instanceof Error ? e.message : undefined }),
    ).finally(() => setExporting(null));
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
            {msg.phase !== "analyze" && !report.results.every((r) => r.empty) && (
              <button type="button" className="btn-secondary" disabled={busy} onClick={() => onAnalyze(msg.id)}><RefreshCw aria-hidden className="size-4" />{report.analysis ? "เขียนบทวิเคราะห์ใหม่" : "เขียนบทวิเคราะห์"}</button>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button" className="btn-primary disabled:opacity-60" disabled={msg.phase === "analyze" || exporting !== null} onPointerEnter={preloadGoogleDocsExport} onFocus={preloadGoogleDocsExport}>
                  {exporting ? <Loader2 aria-hidden className="size-4 animate-spin motion-reduce:animate-none" /> : <Download aria-hidden className="size-4" />}
                  {exporting ? "กำลังเตรียมไฟล์" : "ดาวน์โหลด"}
                  {!exporting && <ChevronDown aria-hidden className="size-4" />}
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-72 rounded-2xl p-1.5">
                {KINDS.map((k) => (
                  <DropdownMenuItem key={k.kind} onClick={() => download(k.kind)} className="gap-3 rounded-xl px-3 py-2.5">
                    <k.icon aria-hidden className="size-5 shrink-0 text-brand-blue" />
                    <span><span className="block text-sm font-medium">{k.label}</span><span className="block text-xs text-gray-500">{k.hint}</span></span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          <div ref={box}><ReportView report={report} /></div>
        </>
      )}
    </div>
  );
});
