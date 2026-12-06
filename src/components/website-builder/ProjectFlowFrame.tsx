"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowLeft, ArrowRight, Check } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  FLOW_STAGES, firstOpenStage, flowStageLabel, nextStage, prevStage, stageForPath, stageHref,
  type FlowStageKey, type FlowStageView,
} from "@/lib/website-builder/flow-logic";

const PROGRESS_EVENT = "wb:progress";

/** Tells the stepper to reload the project progress. Safe to call anywhere in the browser. */
export function notifyProgress(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(PROGRESS_EVENT));
}

const BLANK: FlowStageView[] = FLOW_STAGES.map((s) => ({ key: s.key, number: s.number, label: s.label, done: false }));

export default function ProjectFlowFrame({ projectId, children }: { projectId: string; children: ReactNode }) {
  const pathname = usePathname() ?? "";
  const [stages, setStages] = useState<FlowStageView[] | null>(null);

  useEffect(() => {
    let alive = true;
    async function load() {
      try {
        const res = await fetch(`/api/website-builder/projects/${encodeURIComponent(projectId)}/progress`, { cache: "no-store" });
        if (!res.ok) return;
        const d = (await res.json()) as { stages?: FlowStageView[] };
        if (alive && Array.isArray(d.stages) && d.stages.length === FLOW_STAGES.length) setStages(d.stages);
      } catch {
        // Without data the stepper just shows no check marks.
      }
    }
    void load();
    const onEvent = () => void load();
    window.addEventListener(PROGRESS_EVENT, onEvent);
    return () => {
      alive = false;
      window.removeEventListener(PROGRESS_EVENT, onEvent);
    };
  }, [projectId, pathname]);

  const current = stageForPath(pathname, projectId);
  if (current?.isEditor) return <>{children}</>;

  const list = stages ?? BLANK;
  const prev = current ? prevStage(current.key) : null;
  const next = current ? nextStage(current.key) : null;
  const resume: FlowStageKey = firstOpenStage(list);

  return (
    <div className="grid min-w-0 gap-5">
      <nav aria-label="ขั้นตอนของโปรเจกต์" className="min-w-0 max-w-full overflow-x-auto rounded-2xl border border-gray-200 bg-white/70 p-2">
        <ol className="flex w-max min-w-full gap-1">
          {list.map((s) => {
            const isCurrent = current?.key === s.key;
            return (
              <li key={s.key} className="flex-1">
                <Link
                  href={stageHref(projectId, s.key)}
                  aria-current={isCurrent ? "step" : undefined}
                  className={cn(
                    "flex items-center gap-2 whitespace-nowrap rounded-xl px-3 py-2 text-[13px] font-medium",
                    isCurrent ? "bg-brand-blue text-white" : "text-brand-navy hover:bg-brand-mist/60",
                  )}
                >
                  <span
                    className={cn(
                      "flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold",
                      isCurrent ? "bg-white text-brand-blue" : s.done ? "bg-emerald-50 text-emerald-700" : "bg-gray-100 text-gray-500",
                    )}
                  >
                    {s.done ? <Check className="h-3 w-3" aria-hidden /> : s.number}
                  </span>
                  {s.label}
                  {s.done ? <span className="sr-only"> (เสร็จแล้ว)</span> : null}
                </Link>
              </li>
            );
          })}
        </ol>
      </nav>

      <div className="min-w-0">{children}</div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-200 pt-4">
        {current ? (
          <>
            {prev ? (
              <Link href={stageHref(projectId, prev)} className={buttonVariants({ variant: "outline" })}>
                <ArrowLeft className="mr-1.5 h-4 w-4" />ย้อนกลับ: {flowStageLabel(prev)}
              </Link>
            ) : <span />}
            {next ? (
              <Link href={stageHref(projectId, next)} className={buttonVariants()}>
                ถัดไป: {flowStageLabel(next)}<ArrowRight className="ml-1.5 h-4 w-4" />
              </Link>
            ) : null}
          </>
        ) : (
          <Link href={stageHref(projectId, resume)} className={cn(buttonVariants(), "ml-auto")}>
            ทำต่อ: {flowStageLabel(resume)}<ArrowRight className="ml-1.5 h-4 w-4" />
          </Link>
        )}
      </div>
    </div>
  );
}
