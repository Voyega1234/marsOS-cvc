"use client";

import { AreaChart, Chip, EmptyState, KpiTile, Panel } from "@/components/ds";
import { formatDuration, formatUptime } from "@/lib/website-monitor/format";
import type { SourceResult } from "@/lib/mars-report/types";
import type { WebsiteMonitorData, WebsiteMonitorTotals } from "@/lib/mars-report/collect/website-monitor";
import { StatusChip, fmtDateTime } from "@/components/website-monitor/shared";

/** Day and month only: labels with a year run into each other on a month of points */
const shortDay = (day: string) => new Date(`${day}T12:00:00+07:00`).toLocaleDateString("th-TH", { day: "numeric", month: "short", timeZone: "Asia/Bangkok" });

/** Same layout as the Website Monitor detail page, fed from the report data instead of the API. */
export default function WebsiteMonitorSection({ result }: { result: SourceResult<WebsiteMonitorData> }) {
  const d = result.data;
  if (result.empty || !d) {
    return (
      <Panel>
        <EmptyState title="ไม่มีข้อมูล Website Monitor" description={result.emptyReason ?? "ไม่มีการตรวจในช่วงเวลานี้"} />
      </Panel>
    );
  }

  const { monitor: m, current, previous, daily, incidents } = d;
  const chartPoints = daily.map((x) => ({ label: shortDay(x.day), value: x.avgMs }));
  const hasChart = chartPoints.some((p) => p.value !== null);

  return (
    <div>
      <div className="grid gap-3 md:grid-cols-3">
        <KpiTile
          label="Current status"
          value={m.status === "UP" ? "Up" : m.status === "DOWN" ? "Down" : m.status === "PAUSED" ? "Paused" : "Pending"}
          hint={`since ${fmtDateTime(m.statusSince)}`}
          footer={<StatusChip status={m.status} />}
        />
        <KpiTile
          label="Uptime"
          value={formatUptime(current.uptime)}
          hint={`${result.period.label} · ${current.incidents} incidents · down ${formatDuration(current.downSec)}`}
          delta={uptimeDelta(current, previous)}
          deltaSuffix=" pt"
        />
        <KpiTile
          label="Average response"
          value={current.avgMs === null ? "–" : `${Math.round(current.avgMs)} ms`}
          hint={previous ? `${result.period.compareLabel}: ${previous.avgMs === null ? "–" : `${Math.round(previous.avgMs)} ms`}` : undefined}
          delta={pctDelta(current.avgMs, previous?.avgMs ?? null)}
          invertDelta
        />
      </div>

      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        <KpiTile
          label="Downtime"
          value={formatDuration(current.downSec)}
          hint={previous ? `${result.period.compareLabel}: ${formatDuration(previous.downSec)}` : undefined}
          delta={pctDelta(current.downSec, previous?.downSec ?? null)}
          invertDelta
        />
        <KpiTile
          label="Incidents"
          value={String(current.incidents)}
          hint={previous ? `${result.period.compareLabel}: ${previous.incidents}` : undefined}
          delta={pctDelta(current.incidents, previous?.incidents ?? null)}
          invertDelta
        />
        <KpiTile
          label="Last check"
          value={m.lastCheckedAt ? fmtDateTime(m.lastCheckedAt) : "–"}
          hint={`every ${Math.round(m.intervalSec / 60)} min`}
        />
      </div>

      <div className="mt-4 grid items-start gap-4">
        <Panel title="Response time">
          <div className="mt-3">
            {!hasChart ? (
              <p className="py-8 text-center text-sm text-gray-500">ยังไม่มีข้อมูลในช่วงนี้</p>
            ) : (
              <AreaChart
                ariaLabel="Response time"
                series={[{ name: "Response time", points: chartPoints }]}
                formatValue={(n) => `${Math.round(n)} ms`}
                height={240}
              />
            )}
            <div className="mt-3 grid grid-cols-3 gap-2 text-center">
              <Stat label="Average" value={current.avgMs} />
              <Stat label="Minimum" value={current.minMs} />
              <Stat label="Maximum" value={current.maxMs} />
            </div>
          </div>
        </Panel>

        <Panel title="Incidents">
          {incidents.length === 0 ? (
            <p className="mt-3 text-sm text-gray-500">ยังไม่มี incident</p>
          ) : (
            <ul className="mt-3 grid gap-2">
              {incidents.map((i) => (
                <li key={i.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl bg-brand-mist/60 px-3 py-2.5 text-sm">
                  <Chip tone={i.resolvedAt ? "ok" : "bad"} dot>{i.resolvedAt ? "Resolved" : "Ongoing"}</Chip>
                  <span className="min-w-0 flex-1 basis-48 break-words text-brand-navy">{i.causeDetail}</span>
                  <span className="text-xs text-gray-500">{fmtDateTime(i.startedAt)}</span>
                  <span className="text-xs font-medium tabular-nums text-brand-navy">{formatDuration(i.durationSec)}</span>
                </li>
              ))}
            </ul>
          )}
          {d.incidentsTruncated ? <p className="mt-2 text-xs text-gray-500">แสดง 200 รายการล่าสุดเท่านั้น</p> : null}
        </Panel>
      </div>
    </div>
  );
}

function uptimeDelta(cur: WebsiteMonitorTotals, prev: WebsiteMonitorTotals | null): number | null {
  if (!prev || cur.uptime === null || prev.uptime === null) return null;
  return cur.uptime - prev.uptime;
}

function pctDelta(cur: number | null, prev: number | null): number | null {
  if (cur === null || prev === null || prev === 0) return null;
  return ((cur - prev) / Math.abs(prev)) * 100;
}

function Stat({ label, value }: { label: string; value: number | null | undefined }) {
  return (
    <div className="rounded-2xl bg-brand-mist/50 px-2 py-3">
      <div className="text-lg font-semibold tabular-nums text-brand-navy">{value === null || value === undefined ? "–" : `${Math.round(value)} ms`}</div>
      <div className="text-xs text-gray-500">{label}</div>
    </div>
  );
}
