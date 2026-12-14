"use client";

import { Panel, StackedBar, chartColor } from "@/components/ds";
import {
  AUDIT_LEVEL_LABEL,
  type AuditLevel, type AuditReportResponse, type AuditRunDto, type AuditSummary,
} from "@/lib/website-monitor/links/audit-types";
import { Delta, LevelDot, fmtNum } from "./audit-shared";
import SeoHealth from "./SeoHealth";

const LEVELS: { level: AuditLevel; key: "errors" | "warnings" | "notices"; color: string }[] = [
  { level: "error", key: "errors", color: chartColor(6) },
  { level: "warning", key: "warnings", color: chartColor(5) },
  { level: "notice", key: "notices", color: chartColor(1) },
];

/** SEO Health block (score, figures, top issues) followed by the issues distribution and the URLs panels. */
export default function HealthSection({ run, previous, history, summary, onOpenRule, onSeeAll }: {
  run: AuditRunDto;
  previous: AuditRunDto | null;
  history: AuditReportResponse["history"];
  summary: AuditSummary;
  onOpenRule: (rule: string) => void;
  onSeeAll: () => void;
}) {
  const cleanUrls = Math.max(0, run.internalUrls - run.urlsWithErrors);

  return (
    <div className="space-y-4">
      <SeoHealth run={run} previous={previous} history={history} summary={summary} onOpenRule={onOpenRule} onSeeAll={onSeeAll} />
      <div className="grid gap-4 lg:grid-cols-2">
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
    </div>
  );
}
