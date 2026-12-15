"use client";

import { ArrowDown, ArrowUp, ChevronDown, Download, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import type { RankBand } from "@/lib/local-seo/config";
import type { KeywordSummary } from "@/lib/local-seo/types";
import { LS_API, RANK_BANDS, RANK_LABEL, RANK_STROKE, fmtRank, rankDotCls } from "./shared";

export interface KeywordPill { id: string; keyword: string; avgRank: number | null }
export interface ScanChip { id: string; label: string; title?: string; avgRank: number | null }

function pct(n: number, d: number): string {
  return d > 0 ? `${Math.round((n / d) * 100)}%` : "–";
}

/** Small dot coloured like the map dot of that rank. */
function AvgDot({ rank }: { rank: number | null }) {
  return <span aria-hidden className={cn("h-2 w-2 shrink-0 rounded-full", rankDotCls(rank == null ? null : Math.round(rank)))} />;
}

/** A filled disc in the band colour, drawn with the same stroke class as the ring so the two always match. */
function BandSwatch({ band }: { band: RankBand }) {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden className="shrink-0">
      <circle cx="5" cy="5" r="2.5" fill="none" strokeWidth="5" className={RANK_STROKE[band]} />
    </svg>
  );
}

/** Ring split by rank band. */
function BandRing({ counts, size = 96, thickness = 13 }: { counts: Record<RankBand, number>; size?: number; thickness?: number }) {
  const total = RANK_BANDS.reduce((a, b) => a + counts[b], 0);
  const r = (size - thickness) / 2;
  const C = 2 * Math.PI * r;
  const shown = RANK_BANDS.filter((b) => counts[b] > 0).length;
  let acc = 0;
  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      role="img"
      aria-label={RANK_BANDS.map((b) => `${RANK_LABEL[b]} ${counts[b]} จุด`).join(", ")}
      className="block shrink-0 -rotate-90"
    >
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={thickness} className="stroke-gray-200" />
      {total > 0
        ? RANK_BANDS.map((b) => {
            if (counts[b] <= 0) return null;
            const len = (counts[b] / total) * C;
            const gap = shown > 1 && len > 5 ? 2.5 : 0;
            const off = acc;
            acc += len;
            return (
              <circle
                key={b}
                cx={size / 2}
                cy={size / 2}
                r={r}
                fill="none"
                strokeWidth={thickness}
                className={RANK_STROKE[b]}
                strokeDasharray={`${Math.max(0, len - gap).toFixed(2)} ${(C - len + gap).toFixed(2)}`}
                strokeDashoffset={(-off).toFixed(2)}
              />
            );
          })
        : null}
    </svg>
  );
}

/**
 * The summary card that floats over the rank map: shop, keyword picker, the latest scans, average rank with the change
 * from the scan before, the split by rank band and the export menu. Display only; every choice is handed back to LocationClient.
 */
export default function ScanSummaryCard({
  name, rating, votesCount, keywords, activeKeywordId, onKeyword, scans, activeScanId, onScan, summary, prevAvgRank, exportScanId, compact = false, className,
}: {
  name: string;
  rating: number | null;
  votesCount: number | null;
  keywords: KeywordPill[];
  activeKeywordId: string | null;
  onKeyword: (id: string) => void;
  /** Finished scans, oldest first, with the average rank of the active keyword. */
  scans: ScanChip[];
  activeScanId: string | null;
  onScan: (id: string) => void;
  summary: KeywordSummary | null;
  /** Average rank of the same keyword in the finished scan before this one. */
  prevAvgRank: number | null;
  exportScanId: string;
  /** Narrow card (floating over the map): the rank bands are listed one per row. */
  compact?: boolean;
  className?: string;
}) {
  const counts: Record<RankBand, number> | null = summary
    ? {
        top3: summary.top3,
        top10: summary.top10 - summary.top3,
        top20: summary.top20 - summary.top10,
        out: Math.max(0, summary.points - summary.top20),
      }
    : null;
  const delta = summary?.avgRank != null && prevAvgRank != null ? Math.round((prevAvgRank - summary.avgRank) * 10) / 10 : null;

  return (
    <section className={cn("rounded-3xl border border-white/80 bg-white/95 p-4 shadow-xl backdrop-blur-xl md:p-5", className)}>
      <h2 className="truncate text-lg font-semibold text-brand-navy" title={name}>{name}</h2>
      {rating != null ? (
        <p className="mt-0.5 inline-flex items-center gap-1 text-sm text-gray-600">
          <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
          <span className="font-medium text-brand-navy">{rating}</span>
          {votesCount != null ? <span>({votesCount.toLocaleString()})</span> : null}
        </p>
      ) : null}

      <div role="group" aria-label="Keyword" className="mt-3 flex flex-wrap gap-1.5">
        {keywords.map((k) => {
          const active = k.id === activeKeywordId;
          return (
            <button
              key={k.id}
              type="button"
              aria-pressed={active}
              onClick={() => onKeyword(k.id)}
              className={cn(
                "inline-flex max-w-full items-center gap-2 rounded-full px-3 py-1.5 text-sm transition",
                active ? "bg-brand-navy font-medium text-white" : "bg-gray-100 text-gray-700 hover:bg-gray-200",
              )}
            >
              <span className="truncate">{k.keyword}</span>
              <span className="inline-flex shrink-0 items-center gap-1 tabular-nums">
                <AvgDot rank={k.avgRank} />
                {fmtRank(k.avgRank)}
              </span>
            </button>
          );
        })}
      </div>

      {scans.length > 1 ? (
        <div role="group" aria-label="ผลสแกนครั้งล่าสุด" className="mt-2 flex gap-1.5 overflow-x-auto pb-0.5">
          {scans.map((s) => {
            const active = s.id === activeScanId;
            return (
              <button
                key={s.id}
                type="button"
                aria-pressed={active}
                title={s.title}
                onClick={() => onScan(s.id)}
                className={cn(
                  "min-w-[68px] flex-1 rounded-xl px-2 py-1.5 text-left text-xs transition",
                  active ? "bg-brand-navy text-white" : "bg-gray-100 text-gray-700 hover:bg-gray-200",
                )}
              >
                <span className="block truncate font-medium">{s.label}</span>
                <span className="mt-0.5 inline-flex items-center gap-1 tabular-nums">
                  <AvgDot rank={s.avgRank} />
                  {fmtRank(s.avgRank)}
                </span>
              </button>
            );
          })}
        </div>
      ) : null}

      {summary && counts ? (
        <>
          <div className="mt-4 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-xs text-gray-500" title="เฉพาะจุดที่ร้านติดอันดับ">อันดับเฉลี่ย</div>
              <div className="mt-0.5 flex items-baseline gap-2">
                <span className="text-5xl font-semibold leading-none tracking-tight text-brand-navy tabular-nums">{fmtRank(summary.avgRank)}</span>
                {delta != null && delta !== 0 ? (
                  <span
                    title={`สแกนครั้งก่อนเฉลี่ย ${fmtRank(prevAvgRank)}`}
                    className={cn("inline-flex items-center text-sm font-semibold tabular-nums", delta > 0 ? "text-emerald-600" : "text-red-600")}
                  >
                    {delta > 0 ? <ArrowUp className="h-3.5 w-3.5" /> : <ArrowDown className="h-3.5 w-3.5" />}
                    {Math.abs(delta).toFixed(1)}
                    <span className="sr-only">{delta > 0 ? "ดีขึ้นจากครั้งก่อน" : "แย่ลงจากครั้งก่อน"}</span>
                  </span>
                ) : null}
              </div>
              <div className="mt-2 text-xs text-gray-500">
                ดีที่สุด <span className="font-medium text-brand-navy tabular-nums">{fmtRank(summary.bestRank)}</span>
                {" · "}ติด {summary.found} จาก {summary.points} จุด
              </div>
            </div>
            <BandRing counts={counts} />
          </div>

          <dl className={cn("mt-4 grid gap-x-6 gap-y-1.5 text-sm", compact ? "grid-cols-1" : "grid-cols-1 sm:grid-cols-2")}>
            {RANK_BANDS.map((b) => (
              <div key={b} className="flex items-center gap-2">
                <BandSwatch band={b} />
                <dt className="min-w-0 flex-1 truncate text-gray-600" title={RANK_LABEL[b]}>{RANK_LABEL[b]}</dt>
                <dd className="flex shrink-0 items-baseline gap-1.5 tabular-nums">
                  <span className="font-semibold text-brand-navy">{counts[b]}</span>
                  <span className="w-9 text-right text-xs text-gray-500">{pct(counts[b], summary.points)}</span>
                </dd>
              </div>
            ))}
          </dl>
        </>
      ) : null}

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" className="mt-4 w-full">
            <Download className="mr-1.5 h-4 w-4" />
            Export
            <ChevronDown className="ml-1.5 h-4 w-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuItem asChild>
            <a href={`${LS_API}/export?scanId=${exportScanId}&format=csv`}>CSV</a>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <a href={`${LS_API}/export?scanId=${exportScanId}&format=xlsx`}>Excel</a>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </section>
  );
}
