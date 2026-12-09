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
import { rankBand, type RankBand } from "@/lib/local-seo/config";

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

/** Solid fill for a rank dot. Named Tailwind shades only, so both themes stay readable. */
export const RANK_DOT: Record<RankBand, string> = {
  top3: "bg-emerald-500 text-white",
  top10: "bg-amber-400 text-gray-900",
  top20: "bg-orange-500 text-white",
  out: "bg-red-500 text-white",
};

/** Soft fill for a rank cell inside a table. */
export const RANK_SOFT: Record<RankBand, string> = {
  top3: "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-200",
  top10: "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-200",
  top20: "bg-orange-100 text-orange-800 dark:bg-orange-500/20 dark:text-orange-200",
  out: "bg-red-100 text-red-800 dark:bg-red-500/20 dark:text-red-200",
};

/** The rank dot used on the map legend, in lists and in tables. Shows "–" when the business is not in the results. */
export function RankDot({ rank, size = "md", className }: { rank: number | null | undefined; size?: "sm" | "md" | "lg"; className?: string }) {
  const band = rankBand(rank);
  const box = size === "sm" ? "h-6 w-6 text-[11px]" : size === "lg" ? "h-10 w-10 text-sm" : "h-8 w-8 text-xs";
  return (
    <span
      title={rank == null ? "ไม่ติด" : `อันดับ ${rank}`}
      className={cn("inline-flex shrink-0 items-center justify-center rounded-full font-semibold tabular-nums", box, RANK_DOT[band], className)}
    >
      {rank == null ? "–" : rank > 99 ? "99+" : rank}
    </span>
  );
}

export function RankLegend({ className }: { className?: string }) {
  return (
    <div className={cn("flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-600 dark:text-gray-300", className)}>
      {RANK_BANDS.map((b) => (
        <span key={b} className="inline-flex items-center gap-1.5">
          <span aria-hidden className={cn("h-3 w-3 rounded-full", RANK_DOT[b])} />
          {RANK_LABEL[b]}
        </span>
      ))}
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
