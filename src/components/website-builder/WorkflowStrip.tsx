import { Panel } from "@/components/ds";
import { WORKFLOW_STEPS } from "@/lib/website-builder/steps";

/** The module flow as plain numbered steps (text only, no links). */
export default function WorkflowStrip() {
  return (
    <Panel title="ขั้นตอนการทำงาน" subtitle="จากข้อมูลบริษัทลูกค้า ไปจนถึงส่งมอบเว็บไซต์">
      <ol className="grid gap-2 sm:grid-cols-2 xl:grid-cols-5">
        {WORKFLOW_STEPS.map((s, i) => (
          <li key={s.key} className="flex items-start gap-2.5 rounded-2xl bg-brand-mist/60 px-3 py-2.5">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white text-xs font-semibold text-brand-blue">
              {i + 1}
            </span>
            <span className="min-w-0 text-[13px] font-medium leading-snug text-brand-navy">{s.label}</span>
          </li>
        ))}
      </ol>
    </Panel>
  );
}
