import Link from "next/link";
import { Check, Circle } from "lucide-react";
import { cn } from "@/lib/utils";
import type { StepView } from "@/lib/website-builder/steps";

const STATE_LABEL = { done: "เสร็จแล้ว", current: "ขั้นตอนปัจจุบัน", todo: "ยังไม่เริ่ม" } as const;

/** Vertical list of the workflow steps; the state of each comes from real project data (see computeProjectSteps). */
export default function ProjectSteps({ steps }: { steps: StepView[] }) {
  return (
    <ol className="grid gap-1">
      {steps.map((s, i) => {
        const body = (
          <>
            <span
              className={cn(
                "mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold",
                s.state === "done" && "bg-emerald-50 text-emerald-700",
                s.state === "current" && "bg-brand-blue text-white",
                s.state === "todo" && "bg-gray-100 text-gray-400",
              )}
            >
              {s.state === "done" ? <Check className="h-3.5 w-3.5" aria-hidden /> : s.state === "current" ? i + 1 : <Circle className="h-3 w-3" aria-hidden />}
            </span>
            <span className="min-w-0 flex-1">
              <span className={cn("block text-sm font-medium", s.state === "todo" ? "text-gray-500" : "text-brand-navy")}>{s.label}</span>
              <span className="block text-xs text-gray-500">{s.hint}</span>
            </span>
            <span className={cn("shrink-0 text-xs", s.state === "current" ? "font-medium text-brand-blue" : "text-gray-400")}>{STATE_LABEL[s.state]}</span>
          </>
        );
        return (
          <li key={s.key}>
            {s.href ? (
              <Link href={s.href} className="flex items-start gap-3 rounded-2xl px-3 py-2 hover:bg-brand-mist/60">{body}</Link>
            ) : (
              <div className="flex items-start gap-3 rounded-2xl px-3 py-2">{body}</div>
            )}
          </li>
        );
      })}
    </ol>
  );
}
