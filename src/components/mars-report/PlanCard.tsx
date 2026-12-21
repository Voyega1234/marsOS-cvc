"use client";

import { Check, Loader2 } from "lucide-react";
import { fmtThb } from "@/lib/ai-cost-format";
import { OUTPUTS, estimateCost, outlineIds, outlineOf, type OutputId } from "@/lib/mars-report/skills";
import { DEFAULT_LANGUAGE } from "@/lib/mars-report/language";
import { planChoice, type PlanChange, type ReportMsg } from "@/lib/mars-report/thread";
import type { ReportModel } from "@/lib/mars-report/types";
import { cn } from "@/lib/utils";
import { LanguageChoice, OutputIcon, toggle } from "./ReportPicker";

/** The plan, shown when the data is ready and before the AI writes: what goes in, and what it becomes. */
export function PlanCard({ msg, model, onDraft, onStart }: { msg: ReportMsg; model: ReportModel | null; onDraft: (id: string, change: PlanChange) => void; onStart: (id: string) => void }) {
  const report = msg.report!;
  const proposal = msg.proposal;
  // Untouched parts follow the AI's plan, which arrives a little later
  const { outputs: picked, hidden: left, focus: about } = planChoice(msg);
  const setOutputs = (outputs: OutputId[]) => onDraft(msg.id, { outputs });
  const setHidden = (hidden: string[]) => onDraft(msg.id, { hidden });
  const web = msg.web !== false;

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
        <input type="text" value={about} maxLength={300} onChange={(e) => onDraft(msg.id, { focus: e.target.value })} placeholder="เช่น สาเหตุที่คลิกลดลง" className="h-10 w-full rounded-xl border border-border bg-transparent px-3 text-sm text-brand-navy placeholder:text-gray-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue" />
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

      <div className="space-y-2">
        <p className="text-sm font-medium text-brand-navy">ภาษาของรายงาน</p>
        <LanguageChoice value={msg.language ?? DEFAULT_LANGUAGE} onChange={(language) => onDraft(msg.id, { language })} />
      </div>

      <label className="flex cursor-pointer items-start gap-2.5 text-sm">
        <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-brand-blue" checked={web} onChange={() => onDraft(msg.id, { web: !web })} />
        <span><span className="font-medium text-brand-navy">ค้นข้อมูลภายนอกประกอบ</span> <span className="text-gray-600">AI ค้นเว็บหาข่าวและแนวโน้มที่เกี่ยวข้อง แยกเป็นหัวข้อของตัวเองพร้อมลิงก์ที่มา</span></span>
      </label>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-gray-600">{kept === 0 ? "เลือกหัวข้ออย่างน้อย 1 ข้อ" : cost ? `ค่า AI เขียนบทวิเคราะห์ประมาณ ${fmtThb(cost.low)} ถึง ${fmtThb(cost.high)}${web ? " ไม่รวมค่าค้นข้อมูลภายนอก" : ""}` : ""}</p>
        <button type="button" className="btn-primary disabled:opacity-50" disabled={kept === 0} onClick={() => onStart(msg.id)}>เริ่มทำรายงาน</button>
      </div>
    </section>
  );
}
