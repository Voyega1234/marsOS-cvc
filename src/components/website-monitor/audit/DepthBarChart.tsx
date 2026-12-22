"use client";

import {
  Bar, BarChart as RBarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";

export type DepthBarRow = Record<string, number | string> & { name: string };

/**
 * The recharts part of the "HTTP status codes by depth" card. Kept in its own file so the Site Audit page
 * loads the chart library only when this chart is drawn (AuditCharts imports it through next/dynamic).
 */
export default function DepthBarChart({ data, series }: {
  data: DepthBarRow[];
  series: { key: string; label: string; color: string }[];
}) {
  return (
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
        {series.map((s) => (
          <Bar key={s.key} dataKey={s.key} name={s.label} stackId="status" fill={s.color} />
        ))}
      </RBarChart>
    </ResponsiveContainer>
  );
}
