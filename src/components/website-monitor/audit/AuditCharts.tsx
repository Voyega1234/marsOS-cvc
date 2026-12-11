"use client";

import type { ReactNode } from "react";
import {
  Bar, BarChart as RBarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { BarChart, DonutChart, Panel, chartColor } from "@/components/ds";
import { TTFB_BANDS, type AuditSummary, type StatusCounts } from "@/lib/website-monitor/links/audit-types";
import { fmtNum } from "./audit-shared";

const STATUS_SERIES: { key: keyof StatusCounts; label: string; color: string }[] = [
  { key: "ok", label: "2XX ปกติ", color: chartColor(0) },
  { key: "redirect", label: "3XX redirect", color: chartColor(2) },
  { key: "clientError", label: "4XX", color: chartColor(5) },
  { key: "serverError", label: "5XX", color: chartColor(6) },
  { key: "noResponse", label: "ไม่ตอบ", color: chartColor(4) },
];

function depthLabel(d: number): string {
  if (d === -1) return "ไม่มีลิงก์เข้า";
  if (d >= 9) return "9+";
  return String(d);
}

function ChartPanel({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return <Panel title={title} subtitle={subtitle}>{children}</Panel>;
}

/** HTTP status codes by click depth: stacked bars, depth -1 = no chain of links reaches the URL. */
function DepthChart({ depth }: { depth: AuditSummary["depth"] }) {
  const data = depth.map((d) => ({ ...d, name: depthLabel(d.depth) }));
  if (data.length === 0) return <p className="py-6 text-center text-sm text-gray-500">ยังไม่มีข้อมูล</p>;
  return (
    <div role="img" aria-label="HTTP status code แยกตามความลึกของลิงก์" className="h-[260px] w-full min-w-0">
      <ResponsiveContainer width="100%" height="100%">
        <RBarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 5" vertical={false} />
          <XAxis dataKey="name" tick={{ fill: "var(--chart-axis)", fontSize: 11 }} stroke="var(--chart-grid)" interval={0} />
          <YAxis tick={{ fill: "var(--chart-axis)", fontSize: 11 }} stroke="var(--chart-grid)" allowDecimals={false} width={44} />
          <Tooltip
            cursor={{ fill: "var(--chart-track)" }}
            contentStyle={{ background: "var(--chart-surface)", border: "1px solid var(--chart-grid)", borderRadius: 12, fontSize: 12, color: "var(--chart-ink)" }}
            labelStyle={{ color: "var(--chart-ink)", fontWeight: 600 }}
            labelFormatter={(l) => `ความลึก ${String(l)}`}
          />
          <Legend wrapperStyle={{ fontSize: 11, color: "var(--chart-axis)" }} />
          {STATUS_SERIES.map((s) => (
            <Bar key={s.key} dataKey={s.key} name={s.label} stackId="status" fill={s.color} />
          ))}
        </RBarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** The six summary charts. One column on a phone, two on a wide screen. */
export default function AuditCharts({ summary }: { summary: AuditSummary }) {
  const ttfb = [
    { label: `เร็ว (< ${TTFB_BANDS.medium} ms)`, value: summary.ttfb.fast, color: chartColor(1) },
    { label: `ปานกลาง (${TTFB_BANDS.medium}-${TTFB_BANDS.slow - 1} ms)`, value: summary.ttfb.medium, color: chartColor(2) },
    { label: `ช้า (${TTFB_BANDS.slow}-${TTFB_BANDS.tooSlow} ms)`, value: summary.ttfb.slow, color: chartColor(5) },
    { label: `ช้ามาก (> ${TTFB_BANDS.tooSlow} ms)`, value: summary.ttfb.tooSlow, color: chartColor(6) },
  ];
  const kinds = [
    { label: "หน้าเว็บ (HTML)", value: summary.urlKinds.page },
    { label: "รูปภาพ", value: summary.urlKinds.image },
    { label: "CSS", value: summary.urlKinds.css },
    { label: "JavaScript", value: summary.urlKinds.js },
    { label: "อื่น ๆ", value: summary.urlKinds.other },
  ];
  const status = STATUS_SERIES.map((s) => ({ label: s.label, value: summary.status[s.key], color: s.color }));

  return (
    <div className="grid gap-4 md:grid-cols-2">
      <ChartPanel title="Time to first byte" subtitle="หน้า HTML ที่ตอบ 200 แยกตามเวลาที่เว็บเริ่มตอบ">
        <BarChart data={ttfb} horizontal formatValue={fmtNum} ariaLabel="Time to first byte" />
      </ChartPanel>

      <ChartPanel title="Crawled URLs by kind" subtitle="URL ภายในที่ตรวจแล้ว แยกตามชนิด">
        <BarChart data={kinds} horizontal formatValue={fmtNum} ariaLabel="URL แยกตามชนิด" />
      </ChartPanel>

      <ChartPanel title="Crawl status of links found" subtitle="ลิงก์ภายในที่เจอ: อ่านเนื้อหาแล้ว เทียบกับเช็กสถานะอย่างเดียว">
        <DonutChart
          size={170}
          centerValue={fmtNum(summary.links.found)}
          centerLabel="ลิงก์ที่เจอ"
          formatValue={fmtNum}
          segments={[
            { label: "Crawled", value: summary.links.crawled, color: chartColor(0) },
            { label: "Uncrawled", value: summary.links.uncrawled, color: chartColor(4) },
          ]}
          ariaLabel="สถานะการ crawl ของลิงก์ที่เจอ"
        />
      </ChartPanel>

      <ChartPanel title="HTTP status codes" subtitle="URL ภายในที่ตรวจแล้ว แยกตามคำตอบของเว็บ">
        <BarChart data={status} horizontal formatValue={fmtNum} ariaLabel="HTTP status code" />
      </ChartPanel>

      <ChartPanel title="HTTP status codes by depth" subtitle="แยกตามจำนวนคลิกจากหน้าแรก">
        <DepthChart depth={summary.depth} />
      </ChartPanel>

      <ChartPanel title="Indexable vs not indexable" subtitle="หน้า HTML ที่ตอบ 200">
        <DonutChart
          size={170}
          centerValue={fmtNum(summary.indexable.indexable + summary.indexable.notIndexable)}
          centerLabel="หน้า"
          formatValue={fmtNum}
          segments={[
            { label: "Indexable", value: summary.indexable.indexable, color: chartColor(0) },
            { label: "Not indexable", value: summary.indexable.notIndexable, color: chartColor(5) },
          ]}
          ariaLabel="หน้าที่ index ได้เทียบกับ index ไม่ได้"
        />
      </ChartPanel>
    </div>
  );
}
