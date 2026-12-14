"use client";

import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { BarChart, Chip, MeterBar, Panel } from "@/components/ds";
import {
  HEALTH_BAND_LABEL, healthBand,
  type AuditLevel, type AuditReportResponse, type AuditRunDto, type AuditSummary, type HealthBand,
} from "@/lib/website-monitor/links/audit-types";
import { fmtDateTime } from "../shared";
import { BAND_TONE, Delta, LEVEL_ORDER, LevelDot, fmtNum, fmtShortDate, ruleTitle } from "./audit-shared";

const BAND_METER: Record<HealthBand, "bad" | "warn" | "blue" | "ok"> = { weak: "bad", fair: "warn", good: "blue", excellent: "ok" };
const NO_DATA_HINT = "มีตั้งแต่สแกนรอบถัดไป";
const TOP_ISSUES = 5;

function Tile({ label, value, level, missing = false }: { label: string; value: string; level?: AuditLevel; missing?: boolean }) {
  return (
    <div className="min-w-0 rounded-2xl border border-gray-100 bg-brand-mist/30 px-3 py-2.5" title={missing ? NO_DATA_HINT : undefined}>
      <div className="flex items-center gap-1.5 text-xs text-gray-500">
        {level ? <LevelDot level={level} /> : null}
        <span className="truncate">{label}</span>
      </div>
      <div className="mt-1 text-xl font-semibold tabular-nums text-brand-navy">{value}</div>
    </div>
  );
}

/** A figure of summary.seo: "–" with a hint when the report was stored before the figure existed (or there is nothing to compare). */
function seoTile(label: string, v: number | null | undefined, unit?: string): ReactNode {
  const has = typeof v === "number" && Number.isFinite(v);
  return <Tile key={label} label={label} value={has ? `${fmtNum(v)}${unit ? ` ${unit}` : ""}` : "–"} missing={!has} />;
}

/** The "SEO Health" panel: score, figures of the round, score per round and the issues to fix first. */
export default function SeoHealth({ run, previous, history, summary, onOpenRule, onSeeAll }: {
  run: AuditRunDto;
  previous: AuditRunDto | null;
  history: AuditReportResponse["history"];
  summary: AuditSummary;
  onOpenRule: (rule: string) => void;
  onSeeAll: () => void;
}) {
  const band = healthBand(run.healthScore);
  const seo = summary.seo;
  const histBars = history.map((h) => ({ label: fmtShortDate(h.finishedAt), value: h.healthScore, hint: fmtDateTime(h.finishedAt) }));
  const top = summary.rules
    .filter((r) => r.crawled > 0)
    .sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level] || b.crawled - a.crawled);

  return (
    <Panel title="SEO Health" subtitle="สัดส่วน URL ในเว็บที่ไม่มี error และตัวเลขสำคัญของรอบสแกนนี้">
      <div className="grid gap-5 lg:grid-cols-2">
        <div>
          <div className="flex items-baseline gap-1.5">
            <span className="text-5xl font-semibold tabular-nums text-brand-navy">{fmtNum(run.healthScore)}</span>
            <span className="text-lg text-gray-500">/100</span>
          </div>
          <MeterBar className="mt-3" value={run.healthScore} max={100} tone={BAND_METER[band]} ariaLabel={`Health score ${run.healthScore} จาก 100`} />
          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-gray-500">
            <Chip tone={BAND_TONE[band]}>{HEALTH_BAND_LABEL[band]}</Chip>
            {previous ? (
              <>
                <Delta value={run.healthScore - previous.healthScore} />
                <span>จากรอบก่อน ({previous.healthScore})</span>
              </>
            ) : (
              <span>ยังไม่มีรอบก่อนให้เทียบ</span>
            )}
          </div>
        </div>
        <div>
          <div className="mb-1 text-xs font-medium text-gray-500">
            Health score แต่ละรอบสแกน{histBars.length > 1 ? ` (${histBars.length} รอบ)` : ""}
          </div>
          {histBars.length > 1 ? (
            <BarChart data={histBars} height={120} highlightIndex={histBars.length - 1} ariaLabel="Health score แต่ละรอบสแกน" />
          ) : (
            <p className="py-6 text-sm text-gray-500">มีผลสแกนรอบเดียว กราฟจะขึ้นเมื่อสแกนครบอย่างน้อย 2 รอบ</p>
          )}
        </div>
      </div>

      <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        {seoTile("หน้าที่สแกน", seo?.pages)}
        <Tile label="Critical" value={fmtNum(run.errors)} level="error" />
        <Tile label="Warnings" value={fmtNum(run.warnings)} level="warning" />
        <Tile label="Notices" value={fmtNum(run.notices)} level="notice" />
        <Tile label="ปัญหาใหม่" value={fmtNum(run.newIssues)} />
        <Tile label="แก้แล้ว" value={fmtNum(run.fixedIssues)} />
        {seoTile("หน้าเพิ่ม", seo?.pagesAdded)}
        {seoTile("หน้าที่หายไป", seo?.pagesRemoved)}
        <Tile label="URL ทั้งหมด" value={fmtNum(run.internalUrls)} />
        {seoTile("ความลึกสูงสุด", seo?.maxDepth, "คลิก")}
        {seoTile("เวลาตอบเฉลี่ย", typeof seo?.avgTtfbMs === "number" ? Math.round(seo.avgTtfbMs) : seo?.avgTtfbMs, "ms")}
      </div>

      <div className="mt-5">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-brand-navy">Top issues</h3>
          {top.length > 0 ? (
            <button type="button" onClick={onSeeAll} className="text-xs font-medium text-brand-blue hover:underline">ดูทั้งหมด</button>
          ) : null}
        </div>
        {top.length === 0 ? (
          <Chip tone="ok" className="px-3 py-1.5 text-sm">ไม่พบปัญหาในรอบนี้</Chip>
        ) : (
          <ul className="divide-y divide-gray-100 rounded-2xl border border-gray-100">
            {top.slice(0, TOP_ISSUES).map((r) => (
              <li key={r.rule}>
                <button
                  type="button"
                  onClick={() => onOpenRule(r.rule)}
                  className="flex w-full items-center gap-2.5 px-3 py-2.5 text-left text-sm transition-colors hover:bg-brand-mist/60"
                >
                  <LevelDot level={r.level} />
                  <span className="min-w-0 flex-1 font-medium text-brand-navy">{ruleTitle(r.rule)}</span>
                  <span className="shrink-0 font-semibold tabular-nums text-brand-navy">{fmtNum(r.crawled)} URL</span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-gray-400" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Panel>
  );
}
