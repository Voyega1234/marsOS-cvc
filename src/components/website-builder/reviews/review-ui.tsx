"use client";

import type { ReactNode } from "react";
import { Switch } from "@/components/ui/switch";

/** Switch + label (+ hint) row used by the review forms. */
export function ToggleRow({ id, checked, onChange, disabled, label, hint }: {
  id: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; label: ReactNode; hint?: ReactNode;
}) {
  return (
    <div className="flex items-start gap-3">
      <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onChange} className="mt-0.5" />
      <label htmlFor={id} className="grid cursor-pointer gap-0.5 text-[13px] text-brand-navy">
        <span>{label}</span>
        {hint ? <span className="text-xs text-gray-500">{hint}</span> : null}
      </label>
    </div>
  );
}

/** Inline error / notice box (the same text as the toast, so it stays on screen). */
export function Notice({ tone, children }: { tone: "warn" | "bad" | "info"; children: ReactNode }) {
  const cls =
    tone === "bad" ? "border-red-200 bg-red-50 text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200"
    : tone === "warn" ? "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200"
    : "border-sky-200 bg-sky-50 text-sky-900 dark:border-sky-900 dark:bg-sky-950 dark:text-sky-200";
  return <div role={tone === "bad" ? "alert" : undefined} className={`rounded-xl border px-3 py-2 text-[13px] ${cls}`}>{children}</div>;
}
