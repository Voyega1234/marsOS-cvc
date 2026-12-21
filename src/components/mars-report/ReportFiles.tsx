"use client";

import { useEffect, useRef, useState } from "react";
import { Download, Loader2, RefreshCw } from "lucide-react";
import { exportReport } from "@/lib/mars-report/export";
import { outputById, type OutputId } from "@/lib/mars-report/skills";
import type { ReportMsg } from "@/lib/mars-report/thread";
import { OutputIcon } from "./ReportPicker";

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

/** One file at a time on the whole page: two at once would photograph the same charts together */
let queue: Promise<unknown> = Promise.resolve();

/** Every source is empty: there is nothing to put in a file */
export const nothingToMake = (msg: ReportMsg) => !!msg.report && msg.report.results.every((r) => r.empty);

/** The files made from a report on the page, one line each. */
export function ReportFiles({ msg, outputs, run, busy, onAnalyze, onWorking }: {
  /** the report they are made from */
  msg: ReportMsg;
  outputs: OutputId[];
  /** create them once, as soon as the analysis is there. A new id = once more. Missing = wait for a click */
  run?: string;
  busy: boolean;
  /** missing = the button is already next to this list */
  onAnalyze?: (id: string) => void;
  onWorking?: (working: boolean) => void;
}) {
  const [files, setFiles] = useState<Partial<Record<OutputId, FileState>>>({});
  const made = useRef("");
  const mounted = useRef(true);
  const now = useRef(msg);
  now.current = msg;
  const report = msg.report;
  const writing = msg.phase === "analyze" || msg.phase === "collect";
  const ready = !writing && !!report?.analysis;
  const working = Object.values(files).some((f) => f?.state === "busy" || f?.state === "wait");

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => { onWorking?.(working); }, [working, onWorking]);

  /** No `await` before exportReport on a click: the browser allows the Google window only during the click */
  function create(id: OutputId, auto: boolean): Promise<void> {
    const m = now.current;
    const article = document.getElementById(`msg-${m.id}`)?.querySelector("article");
    const set = (f: FileState) => setFiles((all) => ({ ...all, [id]: f }));
    if (!m.report || !article) {
      set({ state: "error", detail: "ไม่พบรายงานในหน้านี้" });
      return Promise.resolve();
    }
    const job = exportReport(id, article, m.report, { auto });
    set({ state: "busy" });
    return job.then((n) => set({ state: "done", detail: n.detail, action: n.action }), (e: unknown) => set({ state: "error", detail: e instanceof Error ? e.message : undefined }));
  }

  useEffect(() => {
    if (!run || !ready || !outputs.length || made.current === run) return;
    made.current = run;
    setFiles(Object.fromEntries(outputs.map((id) => [id, { state: "wait" }])));
    queue = queue.then(async () => {
      await whenVisible();
      await new Promise((r) => setTimeout(r, 1500)); // the charts finish their opening animation
      for (const id of outputs) {
        await whenVisible();
        if (!mounted.current) return;
        await create(id, true);
      }
    }).catch(() => {});
    // Runs once for one request
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, run]);

  if (nothingToMake(msg)) return <p className="text-sm text-amber-700">ช่วงนี้ไม่มีข้อมูล จึงไม่มีอะไรให้สร้างเป็นไฟล์</p>;
  if (!ready && !writing) {
    return (
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-border px-4 py-3">
        <p className="min-w-0 flex-1 text-sm text-gray-600">ยังไม่ได้สร้างไฟล์ เพราะรายงานยังไม่มีบทวิเคราะห์{run && " เขียนเสร็จแล้วไฟล์จะสร้างให้เอง"}</p>
        {onAnalyze && <button type="button" className="btn-secondary" disabled={busy} onClick={() => onAnalyze(msg.id)}><RefreshCw aria-hidden className="size-4" />เขียนบทวิเคราะห์</button>}
      </div>
    );
  }
  return (
    <ul aria-live="polite" aria-label="ไฟล์ที่สร้าง" className="divide-y divide-border rounded-2xl border border-border">
      {outputs.map((id) => {
        const f = files[id];
        const status = !f ? (writing && run ? "จะสร้างให้ทันทีที่บทวิเคราะห์เสร็จ" : "") : f.state === "wait" ? "รอสร้าง" : f.state === "busy" ? "กำลังสร้าง" : f.state === "done" ? "สร้างเสร็จและดาวน์โหลดแล้ว" : `สร้างไม่สำเร็จ${f.detail ? `: ${f.detail}` : ""}`;
        return (
          <li key={id} className="flex min-h-[3.75rem] flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5">
            <OutputIcon id={id} className="text-brand-blue" />
            <span className="min-w-0 flex-1 text-sm">
              <span className="font-medium text-brand-navy">{outputById(id).label}</span>{" "}
              <span className={f?.state === "error" ? "text-red-700" : "text-gray-600"}>{status}</span>
              {f?.state === "done" && f.detail && <span className="block text-xs leading-5 text-gray-500">{f.detail}</span>}
            </span>
            {f?.state === "busy" && <Loader2 aria-hidden className="size-4 animate-spin text-brand-blue motion-reduce:animate-none" />}
            {f?.state === "done" && f.action && <a className="btn-secondary" href={f.action.url} target="_blank" rel="noopener noreferrer">{f.action.label}</a>}
            {ready && (!f || f.state === "done" || f.state === "error") && (
              <button type="button" className="btn-secondary" disabled={working} onClick={() => void create(id, false)}>
                <Download aria-hidden className="size-4" />{!f ? "ดาวน์โหลด" : f.state === "done" ? "ดาวน์โหลดอีกครั้ง" : "ลองอีกครั้ง"}
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
