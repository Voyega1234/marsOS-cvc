"use client";

import { useState } from "react";
import { Area, AreaChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { CATEGORICAL, TONE_HEX, UnderlineTabs } from "@/components/ui/Widgets";
// Types only: the report module holds the AI prompt and must not be bundled for the browser.
import type { Granularity, SegmentTrendRow, TrendPoint } from "@/lib/line-tracking/chatInsightsReport";

/**
 * Trend card of the Chat Insights report (staff only): one chart with a headline number,
 * a switch between four views and a switch between day, week and month.
 * Everything it draws was worked out on the server; this file only chooses what to show.
 */

export type ChatTrendView = "customers" | "outcomes" | "rates" | "segments";

export interface ChatTrendSeries {
  granularity: Granularity;
  /** Counted from every chat of the chosen period. */
  points: TrendPoint[];
  /** Estimated share of each behaviour group, over the period of the saved AI report. Null when it cannot be drawn. */
  segments: SegmentTrendRow[] | null;
}

export interface ChatTrendHeadline {
  value: string;
  caption: string;
}

const GRANULARITY_ORDER: Granularity[] = ["day", "week", "month"];
const GRANULARITY_LABEL: Record<Granularity, string> = { day: "รายวัน", week: "รายสัปดาห์", month: "รายเดือน" };
const GRANULARITY_UNIT: Record<Granularity, string> = { day: "วัน", week: "สัปดาห์", month: "เดือน" };

const VIEWS: { key: ChatTrendView; label: string }[] = [
  { key: "customers", label: "ลูกค้าที่ทัก" },
  { key: "outcomes", label: "ผลของแชท" },
  { key: "rates", label: "อัตรา %" },
  { key: "segments", label: "กลุ่มพฤติกรรม" },
];

interface SeriesDef {
  key: string;
  name: string;
  color: string;
  /** Dash pattern, so that a line is told apart without relying on its colour. */
  dash?: string;
}

// Same colours as the outcome pills on the page; each line also has its own dash pattern.
const OUTCOME_SERIES: SeriesDef[] = [
  { key: "SOLD", name: "ปิดการขาย", color: TONE_HEX.green },
  { key: "GHOSTED", name: "ทักแล้วหาย", color: TONE_HEX.amber, dash: "6 4" },
  { key: "LOST", name: "ไม่ซื้อ (Lost)", color: TONE_HEX.red, dash: "2 4" },
  { key: "ACTIVE", name: "ยังคุยอยู่", color: TONE_HEX.blue, dash: "10 3 2 3" },
];

const RATE_SERIES: SeriesDef[] = [
  { key: "soldRate", name: "ปิดการขาย", color: TONE_HEX.green },
  { key: "ghostRate", name: "ทักแล้วหาย", color: TONE_HEX.amber, dash: "6 4" },
];

const CUSTOMER_SERIES: SeriesDef[] = [{ key: "total", name: "ลูกค้าที่ทัก", color: TONE_HEX.blue }];

type Row = { label: string; title: string; base: number } & Record<string, string | number | null>;

const TOOLTIP_STYLE = { borderRadius: 12, border: "1px solid var(--chart-grid)", fontSize: 12, background: "rgb(var(--surface))" };
const CURSOR = { stroke: "var(--chart-cursor)", strokeWidth: 1 };
const MARGIN_COUNT = { top: 8, right: 28, left: -16, bottom: 0 };
const MARGIN_PERCENT = { top: 8, right: 28, left: -4, bottom: 0 };

function fmtValue(value: string | number | null | undefined, percent: boolean): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  return percent ? `${value.toFixed(1)}%` : value.toLocaleString();
}

/** Short line in the series colour and dash pattern, for the legend and the tooltip. */
function Swatch({ def }: { def: SeriesDef }) {
  return (
    <svg width="22" height="8" viewBox="0 0 22 8" aria-hidden="true" className="shrink-0">
      <line x1="1" y1="4" x2="21" y2="4" stroke={def.color} strokeWidth={2} strokeDasharray={def.dash} strokeLinecap="round" />
    </svg>
  );
}

function TrendTooltip({
  active,
  payload,
  defs,
  percent,
  baseLabel,
}: {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: Row }>;
  defs: SeriesDef[];
  percent: boolean;
  baseLabel: string;
}) {
  const row = active ? payload?.[0]?.payload : undefined;
  if (!row) return null;
  return (
    <div className="px-3 py-2 shadow-sm" style={TOOLTIP_STYLE}>
      <div className="font-semibold text-brand-navy">{row.title}</div>
      <ul className="mt-1 space-y-0.5">
        {defs.map((d) => (
          <li key={d.key} className="flex items-center gap-2 text-gray-700">
            <Swatch def={d} />
            <span className="min-w-0 flex-1 break-words">{d.name}</span>
            <span className="shrink-0 font-semibold tabular-nums text-brand-navy">{fmtValue(row[d.key], percent)}</span>
          </li>
        ))}
      </ul>
      <div className="mt-1 text-gray-500">
        {baseLabel} {row.base.toLocaleString()}
      </div>
    </div>
  );
}

export function ChatInsightsCharts({
  series,
  defaultGranularity,
  headlines,
  segmentNames,
  periodLabel,
  reportPeriodLabel,
  coverage,
}: {
  /** One entry per time step that fits the chosen period. */
  series: ChatTrendSeries[];
  defaultGranularity: Granularity;
  headlines: Record<ChatTrendView, ChatTrendHeadline>;
  /** Behaviour groups of the saved AI report, in its order. Empty without a report. */
  segmentNames: string[];
  periodLabel: string;
  reportPeriodLabel: string | null;
  coverage: string | null;
}) {
  const [view, setView] = useState<ChatTrendView>("customers");
  const [picked, setPicked] = useState<Granularity>(defaultGranularity);

  const current =
    series.find((s) => s.granularity === picked) ?? series.find((s) => s.granularity === defaultGranularity) ?? series[0];
  if (!current) {
    return (
      <div className="flex h-[320px] items-center justify-center card p-5 text-sm text-gray-500">ยังไม่มีข้อมูล</div>
    );
  }
  const unit = GRANULARITY_UNIT[current.granularity];
  const percent = view === "rates" || view === "segments";

  const segmentDefs: SeriesDef[] = segmentNames
    .slice(0, CATEGORICAL.length)
    .map((name, i) => ({ key: `s${i}`, name, color: CATEGORICAL[i] }));
  const defs =
    view === "customers" ? CUSTOMER_SERIES : view === "outcomes" ? OUTCOME_SERIES : view === "rates" ? RATE_SERIES : segmentDefs;

  let rows: Row[] = [];
  if (view === "segments") {
    rows = (current.segments ?? []).map((r) => {
      const row: Row = { label: r.label, title: r.title, base: r.read };
      segmentDefs.forEach((d, i) => {
        row[d.key] = r.values[i] ?? null;
      });
      return row;
    });
  } else {
    rows = current.points.map((p) => ({
      label: p.label,
      title: p.title,
      base: p.total,
      total: p.total,
      SOLD: p.SOLD,
      GHOSTED: p.GHOSTED,
      LOST: p.LOST,
      ACTIVE: p.ACTIVE,
      soldRate: p.soldRate,
      ghostRate: p.ghostRate,
    }));
  }

  const hasData =
    defs.length > 0 && rows.some((row) => defs.some((d) => typeof row[d.key] === "number" && (row[d.key] as number) > 0));
  const emptyText =
    view !== "segments"
      ? "ยังไม่มีข้อมูล"
      : segmentNames.length === 0
        ? "ยังไม่มีรายงานจาก AI กด “วิเคราะห์ด้วย AI” ด้านบนเพื่อแบ่งกลุ่มพฤติกรรมลูกค้า"
        : current.segments === null
          ? `ช่วงของรายงานยาวเกินไปสำหรับ${GRANULARITY_LABEL[current.granularity]} เลือกช่วงที่หยาบกว่านี้`
          : `แต่ละ${unit}มีแชทที่ AI อ่านน้อยเกินไป เลือกช่วงที่หยาบกว่านี้`;
  const baseLabel = view === "segments" ? "แชทที่ AI อ่าน" : "ลูกค้าที่ทัก";
  const dot = (color: string) => (rows.length <= 31 ? { r: 3, fill: color, stroke: "var(--chart-surface)", strokeWidth: 2 } : false);

  const note =
    view === "customers"
      ? `นับลูกค้าที่ส่งข้อความในแต่ละ${unit} ลูกค้าที่ทักหลาย${unit}ถูกนับในทุก${unit}ที่ทัก`
      : view === "outcomes"
        ? `ลูกค้าที่ทักในแต่ละ${unit} แบ่งตามผลของแชท ณ วันนี้ ช่วงท้ายลูกค้ายังไม่ทันซื้อหรือเงียบ ตัวเลขจึงยังขยับได้`
        : view === "rates"
          ? `สัดส่วนของลูกค้าที่ทักในแต่ละ${unit} ที่ปิดการขายแล้ว หรือทักแล้วหาย (นับจากทุกแชท ไม่ได้มาจาก AI)`
          : `สัดส่วนโดยประมาณของแต่ละกลุ่ม ${coverage ?? ""}${reportPeriodLabel ? ` · ช่วงของรายงาน ${reportPeriodLabel}` : ""} · ${unit}ที่ AI อ่านน้อยกว่า 3 แชทเว้นว่างไว้ · ไม่รวมแชทที่ไม่เข้ากลุ่มใด`;

  const chip = (active: boolean, disabled: boolean) =>
    `rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
      disabled
        ? "cursor-not-allowed text-gray-300"
        : active
          ? "bg-white text-brand-navy shadow-sm"
          : "text-gray-500 hover:text-gray-700"
    }`;

  const xAxis = (
    <XAxis
      dataKey="label"
      tick={{ fontSize: 12, fill: "var(--chart-axis)" }}
      tickLine={false}
      axisLine={false}
      interval="preserveStartEnd"
      minTickGap={28}
    />
  );
  const tooltip = (
    <Tooltip
      cursor={CURSOR}
      content={(props) => (
        <TrendTooltip
          active={props.active}
          payload={props.payload as ReadonlyArray<{ payload?: Row }> | undefined}
          defs={defs}
          percent={percent}
          baseLabel={baseLabel}
        />
      )}
    />
  );

  return (
    <div className="flex h-full min-w-0 flex-col card p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-brand-navy">แนวโน้มแชทลูกค้า</h3>
          <p className="mt-0.5 break-words text-xs text-gray-500">{periodLabel}</p>
        </div>
        <div className="flex items-center gap-1 rounded-xl bg-gray-100 p-1" role="group" aria-label="ช่วงเวลาของกราฟ">
          {GRANULARITY_ORDER.map((g) => {
            const available = series.some((s) => s.granularity === g);
            return (
              <button
                key={g}
                type="button"
                disabled={!available}
                aria-pressed={current.granularity === g}
                title={available ? undefined : "ช่วงเวลาที่เลือกยาวเกินไปสำหรับมุมมองนี้"}
                onClick={() => setPicked(g)}
                className={chip(current.granularity === g, !available)}
              >
                {GRANULARITY_LABEL[g]}
              </button>
            );
          })}
        </div>
      </div>

      <div className="mt-3">
        <div className="text-3xl font-bold tracking-tight text-brand-navy">{headlines[view].value}</div>
        <div className="mt-0.5 break-words text-xs text-gray-500">{headlines[view].caption}</div>
      </div>

      <UnderlineTabs className="mt-3" tabs={VIEWS} active={view} onSelect={(key) => setView(key as ChatTrendView)} />

      {defs.length > 1 && hasData && (
        <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1">
          {defs.map((d) => (
            <li key={d.key} className="inline-flex min-w-0 items-center gap-1.5 text-xs text-gray-600">
              <Swatch def={d} />
              <span className="break-words">{d.name}</span>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-3 min-w-0">
        {!hasData ? (
          <div className="flex h-[240px] items-center justify-center px-6 text-center text-sm text-gray-500">{emptyText}</div>
        ) : view === "customers" ? (
          <ResponsiveContainer width="100%" height={240}>
            <AreaChart data={rows} margin={MARGIN_COUNT}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--chart-grid)" />
              {xAxis}
              <YAxis tick={{ fontSize: 12, fill: "var(--chart-axis)" }} tickLine={false} axisLine={false} allowDecimals={false} />
              {tooltip}
              <Area
                type="linear"
                dataKey="total"
                stroke={TONE_HEX.blue}
                strokeWidth={2}
                fill={TONE_HEX.blue}
                fillOpacity={0.1}
                dot={dot(TONE_HEX.blue)}
                activeDot={{ r: 5 }}
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        ) : (
          <ResponsiveContainer width="100%" height={240}>
            <LineChart data={rows} margin={percent ? MARGIN_PERCENT : MARGIN_COUNT}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--chart-grid)" />
              {xAxis}
              <YAxis
                tick={{ fontSize: 12, fill: "var(--chart-axis)" }}
                tickLine={false}
                axisLine={false}
                allowDecimals={false}
                domain={percent ? [0, (max: number) => Math.min(100, Math.max(10, Math.ceil(max / 10) * 10))] : [0, "auto"]}
                tickFormatter={percent ? (v: number) => `${v}%` : undefined}
              />
              {tooltip}
              {defs.map((d) => (
                <Line
                  key={d.key}
                  type="linear"
                  dataKey={d.key}
                  name={d.name}
                  stroke={d.color}
                  strokeWidth={2}
                  strokeDasharray={d.dash}
                  dot={dot(d.color)}
                  activeDot={{ r: 5 }}
                  connectNulls={false}
                  isAnimationActive={false}
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        )}
      </div>

      <p className="mt-2 break-words text-xs leading-relaxed text-gray-500">{note}</p>

      {hasData && (
        <details className="mt-2">
          <summary className="cursor-pointer text-xs font-medium text-brand-blue hover:underline">ดูตัวเลขเป็นตาราง</summary>
          <div className="mt-2 max-h-64 overflow-auto rounded-xl border border-gray-100">
            <table className="w-full min-w-max text-left text-xs">
              <thead className="sticky top-0 bg-gray-50 text-gray-500">
                <tr>
                  <th className="px-3 py-2 font-medium">{GRANULARITY_LABEL[current.granularity]}</th>
                  {defs.map((d) => (
                    <th key={d.key} className="px-3 py-2 text-right font-medium">
                      {d.name}
                    </th>
                  ))}
                  <th className="px-3 py-2 text-right font-medium">{baseLabel}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {rows.map((row, i) => (
                  <tr key={i}>
                    <td className="whitespace-nowrap px-3 py-1.5 text-gray-700">{row.title}</td>
                    {defs.map((d) => (
                      <td key={d.key} className="px-3 py-1.5 text-right tabular-nums text-brand-navy">
                        {fmtValue(row[d.key], percent)}
                      </td>
                    ))}
                    <td className="px-3 py-1.5 text-right tabular-nums text-gray-500">{row.base.toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </div>
  );
}
