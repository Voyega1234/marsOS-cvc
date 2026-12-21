"use client";

import { memo, useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Download, Loader2, RefreshCw, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { fmtThb } from "@/lib/ai-cost-format";
import { preloadGoogleDocsExport } from "@/lib/google-docs-export";
import { exportReport, type ExportKind } from "@/lib/mars-report/export";
import { OUTPUTS, outputById, type OutputId } from "@/lib/mars-report/skills";
import { SOURCES } from "@/lib/mars-report/sources";
import type { ReportMsg } from "@/lib/mars-report/thread";
import type { ReportModel } from "@/lib/mars-report/types";
import { PlanCard, type PlanChoice } from "./PlanCard";
import { ReportView } from "./ReportView";
import { OutputIcon } from "./SkillPicker";

interface FileState { state: "wait" | "busy" | "done" | "error"; detail?: string; action?: { label: string; url: string } }

/** A picture of the charts needs a tab that is on the screen: a hidden tab does not finish drawing them */
const whenVisible = () => new Promise<void>((done) => {
  if (!document.hidden) return done();
  const check = () => {
    if (document.hidden) return;
    document.removeEventListener("visibilitychange", check);
    done();
  };
  document.addEventListener("visibilitychange", check);
});

/** The files made from the plan, one line each */
function Files({ ids, files, busy, onRetry }: { ids: OutputId[]; files: Partial<Record<OutputId, FileState>>; busy: boolean; onRetry: (id: OutputId) => void }) {
  return (
    <ul aria-live="polite" aria-label="ไฟล์ที่สร้าง" className="divide-y divide-border rounded-2xl border border-border">
      {ids.map((id) => {
        const f = files[id] ?? { state: "wait" as const };
        return (
          <li key={id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3">
            <OutputIcon id={id} className="text-brand-blue" />
            <span className="min-w-0 flex-1 text-sm">
              <span className="font-medium text-brand-navy">{outputById(id).label}</span>{" "}
              <span className={f.state === "error" ? "text-red-700" : "text-gray-600"}>
                {f.state === "wait" ? "รอสร้าง" : f.state === "busy" ? "กำลังสร้าง" : f.state === "done" ? "ดาวน์โหลดแล้ว" : `สร้างไม่สำเร็จ${f.detail ? `: ${f.detail}` : ""}`}
              </span>
              {f.state === "done" && f.detail && <span className="block text-xs leading-5 text-gray-500">{f.detail}</span>}
            </span>
            {f.state === "busy" && <Loader2 aria-hidden className="size-4 animate-spin text-brand-blue motion-reduce:animate-none" />}
            {f.state === "error" && <button type="button" className="btn-secondary" disabled={busy} onClick={() => onRetry(id)}>ลองอีกครั้ง</button>}
            {f.state === "done" && f.action && <a className="btn-secondary" href={f.action.url} target="_blank" rel="noopener noreferrer">{f.action.label}</a>}
          </li>
        );
      })}
    </ul>
  );
}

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

export const ReportCard = memo(function ReportCard({ msg, busy, model, onStart, onAnalyze, onRerun }: {
  msg: ReportMsg;
  busy: boolean;
  /** the chosen model, for the price on the plan */
  model: ReportModel | null;
  onStart: (id: string, choice: PlanChoice) => void;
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

  // The files picked on the plan, once the analysis is in. `make` is never kept, so an old report does not download by itself
  const [files, setFiles] = useState<Partial<Record<OutputId, FileState>>>({});
  const made = useRef("");
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  async function create(id: OutputId) {
    const article = box.current?.querySelector("article");
    if (!article || !report) return;
    setExporting(id);
    setFiles((f) => ({ ...f, [id]: { state: "busy" } }));
    let result: FileState;
    try {
      const n = await exportReport(id, article, report, { auto: true });
      result = { state: "done", detail: n.detail, action: n.action };
    } catch (e) {
      result = { state: "error", detail: e instanceof Error ? e.message : undefined };
    }
    setFiles((f) => ({ ...f, [id]: result }));
    setExporting(null);
  }
  const ready = msg.phase === "done" && !!report?.analysis;
  useEffect(() => {
    const make = msg.make;
    if (!ready || !make?.outputs.length || made.current === make.id) return;
    made.current = make.id;
    void (async () => {
      setExporting(make.outputs[0]);
      await whenVisible();
      await new Promise((r) => setTimeout(r, 1500)); // the charts finish their opening animation
      for (const id of make.outputs) {
        await whenVisible();
        if (!mounted.current) return;
        await create(id);
      }
    })();
    // Runs once for one press of the start button
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, msg.make]);

  if (report && msg.phase === "plan") {
    return (
      <div className="space-y-5">
        {failed && <Progress msg={msg} />}
        {msg.notes.length > 0 && <ul className="space-y-1 text-sm text-gray-500">{msg.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>}
        <PlanCard msg={msg} model={model} onStart={onStart} />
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
            {msg.phase !== "analyze" && !report.results.every((r) => r.empty) && (
              <button type="button" className="btn-secondary" disabled={busy || exporting !== null} onClick={() => onAnalyze(msg.id)}><RefreshCw aria-hidden className="size-4" />{report.analysis ? "เขียนบทวิเคราะห์ใหม่" : "เขียนบทวิเคราะห์"}</button>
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
                {OUTPUTS.map((k) => (
                  <DropdownMenuItem key={k.id} onClick={() => download(k.id)} className="gap-3 rounded-xl px-3 py-2.5">
                    <OutputIcon id={k.id} className="text-brand-blue" />
                    <span><span className="block text-sm font-medium">{k.label}</span><span className="block text-xs text-gray-500">{k.hint}</span></span>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          {!!msg.make?.outputs.length && (ready ? <Files ids={msg.make.outputs} files={files} busy={exporting !== null} onRetry={(id) => void create(id)} />
            : msg.phase === "done" && <p className="text-sm text-gray-600">ยังไม่ได้สร้างไฟล์ เพราะยังไม่มีบทวิเคราะห์ กดเขียนบทวิเคราะห์อีกครั้ง แล้วไฟล์จะสร้างให้เอง</p>)}
          <div ref={box}><ReportView report={report} /></div>
        </>
      )}
    </div>
  );
});
