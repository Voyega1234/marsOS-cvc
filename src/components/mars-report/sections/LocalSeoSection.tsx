"use client";

import { useState } from "react";
import { Panel } from "@/components/ds";
import { CompetitorGapPanel } from "@/components/local-seo/CompetitorGapPanel";
import ScanSummaryCard from "@/components/local-seo/ScanSummaryCard";
import { RankDot, RankLegend } from "@/components/local-seo/shared";
import type { LocalSeoData, LocalSeoKeywordData } from "@/lib/mars-report/collect/local-seo";
import type { SectionProps } from "./types";

const MAX_GRIDS = 6;

/** The rank grid of one keyword in the same row/column layout as the scan (no map tiles: they cannot be exported). */
function RankGrid({ kw }: { kw: LocalSeoKeywordData }) {
  const { size, cells } = kw.grid;
  const byPos = new Map(cells.map((c) => [`${c.row}:${c.col}`, c]));
  const rows = Array.from({ length: size }, (_, r) => r);
  return (
    <div className="min-w-0">
      <div className="mb-1.5 flex items-baseline justify-between gap-2 text-sm">
        <span className="min-w-0 truncate font-medium text-brand-navy" title={kw.keyword}>{kw.keyword}</span>
        <span className="shrink-0 text-xs text-gray-500">ติด {kw.summary.found}/{kw.summary.points} จุด</span>
      </div>
      <div className="inline-grid gap-1" style={{ gridTemplateColumns: `repeat(${size}, minmax(0, 1fr))` }} role="img" aria-label={`ตารางอันดับของคำค้น ${kw.keyword}`}>
        {rows.flatMap((r) =>
          rows.map((c) => {
            const cell = byPos.get(`${r}:${c}`);
            return cell && cell.status === "DONE" ? (
              <RankDot key={`${r}:${c}`} rank={cell.rank} size="sm" />
            ) : (
              <span key={`${r}:${c}`} aria-hidden className="inline-block h-6 w-6 rounded-full border border-dashed border-gray-300" />
            );
          }),
        )}
      </div>
    </div>
  );
}

/** The summary card has its own keyword picker: the chosen keyword is state of this block only */
function Summary({ data }: { data: LocalSeoData }) {
  const [activeId, setActiveId] = useState<string | null>(data.keywords[0]?.keywordId ?? null);
  const active = data.keywords.find((k) => k.keywordId === activeId) ?? data.keywords[0] ?? null;
  return (
    // The card's Export menu points at the live API, which makes no sense inside a report: hide it.
    <ScanSummaryCard
      className="[&_button[aria-haspopup]]:hidden"
      name={data.location.name}
      rating={data.location.rating}
      votesCount={data.location.votesCount}
      keywords={data.keywords.map((k) => ({ id: k.keywordId, keyword: k.keyword, avgRank: k.summary.avgRank }))}
      activeKeywordId={active?.keywordId ?? null}
      onKeyword={setActiveId}
      scans={[]}
      activeScanId={data.scan.id}
      onScan={() => undefined}
      summary={active?.summary ?? data.overall}
      prevAvgRank={active ? active.prevAvgRank : data.prevOverallAvgRank}
      exportScanId={data.scan.id}
    />
  );
}

export default function LocalSeoSection({ result, block }: SectionProps<LocalSeoData>) {
  const data = result.data;
  if (!data) return null;
  if (block === "summary") return <Summary data={data} />;
  if (block === "grids") {
    const shown = data.keywords.slice(0, MAX_GRIDS);
    return (
      <Panel
        title="ตารางอันดับบน Google Maps"
        subtitle={`สแกน ${data.scan.gridSize}×${data.scan.gridSize} จุด รัศมี ${data.scan.radiusKm} กม. · เลขน้อยดีกว่า`}
      >
        <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
          {shown.map((k) => (
            <RankGrid key={k.keywordId} kw={k} />
          ))}
        </div>
        {data.keywords.length > MAX_GRIDS ? (
          <p className="mt-3 text-xs text-gray-500">แสดง {MAX_GRIDS} จาก {data.keywords.length} คำค้น ดูครบในตารางแนบท้าย</p>
        ) : null}
        <RankLegend className="mt-4" />
      </Panel>
    );
  }
  if (block === "gap") return <CompetitorGapPanel competitors={data.competitors} />;
  return null;
}
