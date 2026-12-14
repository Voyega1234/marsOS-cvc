"use client";

import type { ReactNode } from "react";
import { ArrowDownRight, ArrowUpRight, Database, Minus } from "lucide-react";
import { EmptyState, Panel, type ChipTone } from "@/components/ds";
import { cn } from "@/lib/utils";
import { AUDIT_RULE_BY_ID, type AuditLevel, type HealthBand } from "@/lib/website-monitor/links/audit-types";
import { LINKS_SQL_FILE } from "@/lib/website-monitor/links/store";

export const nf = new Intl.NumberFormat("en-US");

export function fmtNum(n: number | null | undefined): string {
  return typeof n === "number" && Number.isFinite(n) ? nf.format(n) : "–";
}

/** Short day + month, for the history chart. Only call from client-rendered (post-fetch) output. */
export function fmtShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "–";
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

/** Thai name of a rule (the same label the issues table shows); falls back to the rule id. */
export function ruleTitle(rule: string): string {
  return AUDIT_RULE_BY_ID[rule]?.title ?? rule;
}

/** "&scanId=<id>" for a url that already has a query string, "" for the latest round. */
export function scanIdParam(scanId: string | null | undefined): string {
  return scanId ? `&scanId=${encodeURIComponent(scanId)}` : "";
}

export const LEVEL_ORDER: Record<AuditLevel, number> = { error: 0, warning: 1, notice: 2 };

const LEVEL_DOT: Record<AuditLevel, string> = {
  error: "bg-red-500",
  warning: "bg-amber-500",
  notice: "bg-sky-500",
};

export const LEVEL_NAME: Record<AuditLevel, string> = { error: "Error", warning: "Warning", notice: "Notice" };

/** Round marker for the level of an issue (solid fills keep their colour in dark mode). */
export function LevelDot({ level, className }: { level: AuditLevel; className?: string }) {
  return <span role="img" aria-label={LEVEL_NAME[level]} title={LEVEL_NAME[level]} className={cn("inline-block h-2.5 w-2.5 shrink-0 rounded-full", LEVEL_DOT[level], className)} />;
}

export const BAND_TONE: Record<HealthBand, ChipTone> = { weak: "bad", fair: "warn", good: "info", excellent: "ok" };

/**
 * Change of a number against the previous audit. A rise is bad for issue counts (invert = true)
 * and good for the health score (invert = false). Uses the kit's delta-* classes, which work in dark mode.
 */
export function Delta({ value, invert = false, className }: { value: number | null | undefined; invert?: boolean; className?: string }) {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const good = invert ? value < 0 : value > 0;
  const bad = invert ? value > 0 : value < 0;
  const cls = value === 0 ? "delta-flat" : good ? "delta-up" : bad ? "delta-down" : "delta-flat";
  const Icon = value === 0 ? Minus : value > 0 ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={cn(cls, className)}>
      <Icon className="h-3 w-3" aria-hidden />
      {value > 0 ? "+" : value < 0 ? "-" : ""}{nf.format(Math.abs(value))}
    </span>
  );
}

/** Shown when the wm_audit_* tables are not created yet (503 storageMissing or storageReady false). */
export function AuditStorageNotice({ title = "Site Audit" }: { title?: string }) {
  return (
    <Panel title={title}>
      <EmptyState
        icon={<Database className="h-6 w-6" />}
        title="ยังไม่ได้สร้างตารางของ Site Audit"
        description={`เจ้าของระบบต้องรันไฟล์ ${LINKS_SQL_FILE} ใน Supabase SQL editor ก่อน แล้วโหลดหน้านี้ใหม่`}
      />
    </Panel>
  );
}

export function ScrollTable({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("w-full overflow-x-auto", className)}>{children}</div>;
}
