"use client";

/**
 * Local SEO — helpers shared by every Local SEO screen.
 * The generic fetch / dialog helpers are the ones Website Monitor already uses; only what is specific to
 * Local SEO (rank colours, money, the "tables missing" notice) is defined here.
 */
import { Database } from "lucide-react";
import { EmptyState, PageHeader, Panel } from "@/components/ds";
import { cn } from "@/lib/utils";
import { fmtThb } from "@/lib/ai-cost-format";
import type { RankBand } from "@/lib/local-seo/config";

export {
  api,
  ApiError,
  errMsg,
  fmtDate,
  fmtDateTime,
  useApiData,
  Field,
  selectCls,
  LoadError,
  LoadingBlock,
  BackLink,
  ConfirmDialog,
  type FetchState,
} from "@/components/website-monitor/shared";

export const LS_API = "/api/local-seo";

/** Money is stored in USD and shown in baht everywhere in MarsOS. fmtThb takes USD and converts it itself. */
export function thb(usd: number | null | undefined): string {
  return fmtThb(usd ?? 0);
}

/** "3.2", or "–" when the business was not found at any point. */
export function fmtRank(rank: number | null | undefined, digits = 1): string {
  if (rank == null || !Number.isFinite(rank)) return "–";
  return Number.isInteger(rank) ? String(rank) : rank.toFixed(digits);
}

export const RANK_BANDS: RankBand[] = ["top3", "top10", "top20", "out"];

export const RANK_LABEL: Record<RankBand, string> = {
  top3: "อันดับ 1–3",
  top10: "อันดับ 4–10",
  top20: "อันดับ 11–20",
  out: "ไม่ติด 20 อันดับ",
};

/** Band colour: the legend swatches and the summary ring. Fixed shades with a fixed text colour, so both themes stay readable. */
export const RANK_DOT: Record<RankBand, string> = {
  top3: "bg-emerald-600 text-white",
  top10: "bg-amber-400 text-amber-950",
  top20: "bg-red-500 text-white",
  out: "bg-slate-600 text-white",
};

/** The same band colours as an SVG stroke (the ring on the scan summary card). */
export const RANK_STROKE: Record<RankBand, string> = {
  top3: "stroke-emerald-600",
  top10: "stroke-amber-400",
  top20: "stroke-red-500",
  out: "stroke-slate-400",
};

/** Soft fill for a rank cell inside a table. */
export const RANK_SOFT: Record<RankBand, string> = {
  top3: "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-200",
  top10: "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-200",
  top20: "bg-orange-100 text-orange-800 dark:bg-orange-500/20 dark:text-orange-200",
  out: "bg-red-100 text-red-800 dark:bg-red-500/20 dark:text-red-200",
};

/**
 * Finer colour steps inside the bands, so the grid reads as a heat map: green near the top, through yellow and orange, to dark red at 20.
 * A rank past 20 and "not found" share the grey of the last band.
 */
export const RANK_STEPS: Array<{ max: number; label: string; cls: string }> = [
  { max: 3, label: "1–3", cls: "bg-emerald-600 text-white" },
  { max: 5, label: "4–5", cls: "bg-lime-500 text-amber-950" },
  { max: 7, label: "6–7", cls: "bg-yellow-400 text-amber-950" },
  { max: 10, label: "8–10", cls: "bg-amber-500 text-amber-950" },
  { max: 14, label: "11–14", cls: "bg-orange-500 text-white" },
  { max: 17, label: "15–17", cls: "bg-red-500 text-white" },
  { max: 20, label: "18–20", cls: "bg-red-700 text-white" },
];

/** Fill + text classes for one rank, on the map and in every list. */
export function rankDotCls(rank: number | null | undefined): string {
  if (rank == null || !Number.isFinite(rank)) return RANK_DOT.out;
  return RANK_STEPS.find((s) => rank <= s.max)?.cls ?? RANK_DOT.out;
}

/** The rank dot used in lists and in tables. Shows "–" when the business is not in the results. */
export function RankDot({ rank, size = "md", className }: { rank: number | null | undefined; size?: "sm" | "md" | "lg"; className?: string }) {
  const box = size === "sm" ? "h-6 w-6 text-[11px]" : size === "lg" ? "h-10 w-10 text-sm" : "h-8 w-8 text-xs";
  return (
    <span
      title={rank == null ? "ไม่ติด" : `อันดับ ${rank}`}
      className={cn("inline-flex shrink-0 items-center justify-center rounded-full font-semibold tabular-nums", box, rankDotCls(rank), className)}
    >
      {rank == null ? "–" : rank > 99 ? "99+" : rank}
    </span>
  );
}

/** The colour scale under the map: one swatch per step of rankDotCls. */
export function RankLegend({ className }: { className?: string }) {
  return (
    <div className={cn("flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-600", className)}>
      <span>อันดับ</span>
      {RANK_STEPS.map((s) => (
        <span key={s.label} className="inline-flex items-center gap-1.5">
          <span aria-hidden className={cn("h-3 w-3 rounded-full", s.cls)} />
          {s.label}
        </span>
      ))}
      <span className="inline-flex items-center gap-1.5">
        <span aria-hidden className={cn("h-3 w-3 rounded-full", RANK_DOT.out)} />
        {RANK_LABEL.out}
      </span>
    </div>
  );
}

/** Shown instead of a page when the Local SEO tables are not in the database yet. */
export function StorageMissingNotice({ title }: { title: string }) {
  return (
    <div>
      <PageHeader eyebrow="Local SEO" title={title} />
      <Panel>
        <EmptyState
          icon={<Database className="h-6 w-6" />}
          title="ยังไม่ได้สร้างตารางของ Local SEO"
          description="เจ้าของระบบต้องรันไฟล์ scripts/sql/add-local-seo-tables.sql ใน Supabase SQL editor ก่อน แล้วโหลดหน้านี้ใหม่"
        />
      </Panel>
    </div>
  );
}
