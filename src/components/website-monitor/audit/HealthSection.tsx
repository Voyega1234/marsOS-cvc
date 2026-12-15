"use client";

import { BarChart, Chip, Gauge, Panel, StackedBar, chartColor } from "@/components/ds";
import {
  AUDIT_LEVEL_LABEL, HEALTH_BAND_LABEL, healthBand,
  type AuditLevel, type AuditReportResponse, type AuditRunDto,
} from "@/lib/website-monitor/links/audit-types";
import { fmtDateTime } from "../shared";
import { BAND_TONE, Delta, LevelDot, fmtNum, fmtShortDate } from "./audit-shared";

const LEVELS: { level: AuditLevel; key: "errors" | "warnings" | "notices"; color: string }[] = [
  { level: "error", key: "errors", color: chartColor(6) },
  { level: "warning", key: "warnings", color: chartColor(5) },
  { level: "notice", key: "notices", color: chartColor(1) },
];

/** Health score gauge + history, issues distribution, and URLs with / without errors. */
export default function HealthSection({ run, previous, history }: { run: AuditRunDto; previous: AuditRunDto | null; history: AuditReportResponse["history"] }) {
  const band = healthBand(run.healthScore);
  const cleanUrls = Math.max(0, run.internalUrls - run.urlsWithErrors);
  const histBars = history.map((h) => ({ label: fmtShortDate(h.finishedAt), value: h.healthScore, hint: fmtDateTime(h.finishedAt) }));

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <Panel title="Health score" subtitle="สัดส่วน URL ในเว็บที่ไม่มี error">
        <Gauge
          value={run.healthScore}
          size={220}
          thresholds={{ warn: 71, bad: 31 }}
          caption="จาก 100"
          ariaLabel={`Health score ${run.healthScore} จาก 100`}
        />
        <div className="mt-3 flex flex-wrap items-center justify-center gap-2 text-xs text-gray-500">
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
        {histBars.length > 1 ? (
          <div className="mt-4">
            <div className="mb-1 text-xs font-medium text-gray-500">ย้อนหลัง {histBars.length} รอบ</div>
            <BarChart data={histBars} height={120} highlightIndex={histBars.length - 1} ariaLabel="Health score แต่ละรอบ" />
          </div>
        ) : null}
      </Panel>

      <Panel title="Issues distribution" subtitle={previous ? "ตัวเลขเทียบกับรอบก่อน" : undefined}>
        <StackedBar
          showLegend={false}
          segments={LEVELS.map((l) => ({ label: AUDIT_LEVEL_LABEL[l.level], value: run[l.key], color: l.color }))}
          ariaLabel="สัดส่วน Errors / Warnings / Notices"
        />
        <ul className="mt-4 divide-y divide-gray-100">
          {LEVELS.map((l) => (
            <li key={l.level} className="flex items-center gap-2 py-2.5 text-sm">
              <LevelDot level={l.level} />
              <span className="flex-1 text-gray-600">{AUDIT_LEVEL_LABEL[l.level]}</span>
              <span className="text-lg font-semibold tabular-nums text-brand-navy">{fmtNum(run[l.key])}</span>
              <span className="w-16 text-right">{previous ? <Delta value={run[l.key] - previous[l.key]} invert /> : null}</span>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-xs text-gray-500">
          ใหม่ {fmtNum(run.newIssues)} · แก้แล้ว {fmtNum(run.fixedIssues)} (เทียบรอบก่อน)
        </p>
      </Panel>

      <Panel title="URLs" subtitle="URL ภายในเว็บที่ตรวจในรอบนี้">
        <div className="flex items-end gap-2">
          <div className="text-3xl font-semibold tabular-nums text-brand-navy">{fmtNum(run.internalUrls)}</div>
          {previous ? <Delta value={run.internalUrls - previous.internalUrls} className="mb-1" /> : null}
        </div>
        <StackedBar
          className="mt-4"
          legendColumns={1}
          segments={[
            { label: "URL ที่ไม่มี error", value: cleanUrls, color: chartColor(0) },
            { label: "URL ที่มี error", value: run.urlsWithErrors, color: chartColor(6) },
          ]}
          ariaLabel="URL ที่ไม่มี error เทียบกับมี error"
        />
      </Panel>
    </div>
  );
}
