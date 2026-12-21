"use client";

import { useState } from "react";
import { Check, Loader2 } from "lucide-react";
import { fmtThb } from "@/lib/ai-cost-format";
import { OUTPUTS, estimateCost, outlineIds, outlineOf, type OutputId } from "@/lib/mars-report/skills";
import type { ReportMsg } from "@/lib/mars-report/thread";
import type { ReportModel } from "@/lib/mars-report/types";
import { cn } from "@/lib/utils";
import { OutputIcon, toggle } from "./SkillPicker";

export interface PlanChoice { outputs: OutputId[]; hidden: string[]; focus: string }

/** The plan, shown when the data is ready and before the AI writes: what goes in, and what it becomes. */
export function PlanCard({ msg, model, onStart }: { msg: ReportMsg; model: ReportModel | null; onStart: (id: string, choice: PlanChoice) => void }) {
  const report = msg.report!;
  const proposal = msg.proposal;
  // null = not touched yet: follows the AI's plan, which arrives a little later
  const [outputs, setOutputs] = useState<OutputId[] | null>(msg.outputs?.length ? msg.outputs : null);
  const [hidden, setHidden] = useState<string[] | null>(null);
  const [focus, setFocus] = useState<string | null>(null);
  const picked = outputs ?? proposal?.outputs ?? [];
  const left = hidden ?? proposal?.hidden ?? [];
  const about = focus ?? proposal?.focus ?? "";

  const groups = outlineOf(report);
  const total = outlineIds(report).length;
  const kept = total - left.length;
  const cost = estimateCost(report, left, model);

  return (
    <section aria-label="แผนรายงาน" className="space-y-6 rounded-2xl border border-border p-4 sm:p-5">
      <header>
        <h2 className="text-lg font-semibold text-brand-navy">แผนรายงาน {report.subject}</h2>
        <p className="mt-0.5 text-sm text-gray-600">{report.period.label} เทียบกับ {report.period.compareLabel}</p>
      </header>

      <fieldset>
        <legend className="mb-2 text-sm font-medium text-brand-navy">หัวข้อในรายงาน <span className="font-normal text-gray-500">{kept} จาก {total} สไลด์</span></legend>
        <div className="grid gap-x-8 gap-y-4 sm:grid-cols-2">
          {groups.map((g) => {
            const ids = g.items.map((i) => i.id);
            const all = ids.every((id) => !left.includes(id));
            return (
              <div key={g.source} className="min-w-0">
                <div className="flex items-baseline justify-between gap-3 border-b border-border pb-1">
                  <p className="min-w-0 truncate text-sm text-gray-600"><span className="font-medium text-brand-navy">{g.source}</span> {g.target}</p>
                  {ids.length > 1 && <button type="button" className="shrink-0 text-xs text-brand-blue hover:underline" onClick={() => setHidden(all ? Array.from(new Set([...left, ...ids])) : left.filter((x) => !ids.includes(x)))}>{all ? "ไม่เอาทั้งหมด" : "เลือกทั้งหมด"}</button>}
                </div>
                {g.empty ? <p className="py-1.5 text-sm text-amber-700">{g.empty}</p> : g.items.map((i) => (
                  <label key={i.id} className="flex cursor-pointer items-start gap-2.5 py-1.5 text-sm">
                    <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-brand-blue" checked={!left.includes(i.id)} onChange={() => setHidden(toggle(left, i.id))} />
                    <span className={cn(left.includes(i.id) ? "text-gray-500 line-through" : "text-gray-700")}>{i.title}</span>
                  </label>
                ))}
              </div>
            );
          })}
        </div>
      </fieldset>

      <label className="block">
        <span className="mb-1.5 block text-sm font-medium text-brand-navy">ให้บทวิเคราะห์เน้นเรื่องอะไร <span className="font-normal text-gray-500">ไม่บังคับ</span></span>
        <input type="text" value={about} maxLength={300} onChange={(e) => setFocus(e.target.value)} placeholder="เช่น สาเหตุที่คลิกลดลง" className="h-10 w-full rounded-xl border border-border bg-transparent px-3 text-sm text-brand-navy placeholder:text-gray-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue" />
      </label>

      <fieldset>
        <legend className="mb-1 text-sm font-medium text-brand-navy">สร้างเป็นอะไร <span className="font-normal text-gray-500">เลือกได้หลายแบบ</span></legend>
        <p aria-live="polite" className="mb-2.5 flex items-start gap-2 text-sm text-gray-600">
          {proposal?.loading ? <><Loader2 aria-hidden className="mt-0.5 size-4 shrink-0 animate-spin text-brand-blue motion-reduce:animate-none" />AI กำลังเลือกรูปแบบที่เหมาะ เริ่มได้เลยไม่ต้องรอ</>
            : proposal && <span>แนะนำ {proposal.outputs.map((id) => OUTPUTS.find((o) => o.id === id)?.label).join(" และ ")}: {proposal.reason}</span>}
        </p>
        <div className="grid gap-2 sm:grid-cols-2">
          {OUTPUTS.map((o) => {
            const on = picked.includes(o.id);
            return (
              <button key={o.id} type="button" role="checkbox" aria-checked={on} onClick={() => setOutputs(toggle(picked, o.id))} className={cn("flex items-start gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors", on ? "border-brand-blue bg-accent" : "border-border hover:bg-accent/60")}>
                <OutputIcon id={o.id} className="mt-0.5 text-brand-blue" />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium text-brand-navy">{o.label}</span>
                  <span className="block text-xs leading-5 text-gray-600">{o.hint}</span>
                </span>
                <Check aria-hidden className={cn("mt-0.5 size-4 shrink-0 text-brand-blue", on ? "opacity-100" : "opacity-0")} />
              </button>
            );
          })}
        </div>
        {picked.length > 1 && <p className="mt-2 text-xs text-gray-500">เบราว์เซอร์อาจถามครั้งแรกว่าให้ดาวน์โหลดหลายไฟล์หรือไม่ ให้กดอนุญาต</p>}
      </fieldset>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-gray-600">{kept === 0 ? "เลือกหัวข้ออย่างน้อย 1 ข้อ" : cost ? `ค่า AI เขียนบทวิเคราะห์ประมาณ ${fmtThb(cost.low)} ถึง ${fmtThb(cost.high)}` : ""}</p>
        <button type="button" className="btn-primary disabled:opacity-50" disabled={kept === 0} onClick={() => onStart(msg.id, { outputs: picked, hidden: left, focus: about.trim() })}>เริ่มทำรายงาน</button>
      </div>
    </section>
  );
}
