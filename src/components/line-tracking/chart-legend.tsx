import { CATEGORICAL, OTHER_COLOR } from "@/components/ui/Widgets";

export const CHART_COLORS = [...CATEGORICAL, OTHER_COLOR];

export interface Slice {
  name: string;
  value: number;
}

/** Colour of slice i: the caller's own colour when given, else the palette in order. */
export const sliceColor = (i: number, colors?: string[]) => colors?.[i] ?? CHART_COLORS[Math.min(i, CHART_COLORS.length - 1)];

/** Small legend list to pair with the donut: name, share and value. `colors` as in DonutChart. */
export function ChartLegend({ data, colors, decimals = 0 }: { data: Slice[]; colors?: string[]; decimals?: number }) {
  const total = data.reduce((s, d) => s + d.value, 0) || 1;
  return (
    <ul className="divide-y divide-gray-100 text-sm">
      {data.map((d, i) => (
        <li key={d.name} className="flex items-center gap-2 py-1.5">
          <span
            className="h-2.5 w-2.5 shrink-0 rounded-[3px]"
            style={{ background: sliceColor(i, colors) }}
          />
          <span className="min-w-0 flex-1 truncate text-gray-700" title={d.name}>{d.name}</span>
          <span className="w-14 shrink-0 text-right tabular-nums text-gray-500">{((d.value / total) * 100).toFixed(decimals)}%</span>
          <span className="w-14 shrink-0 text-right font-medium tabular-nums text-gray-900">{d.value}</span>
        </li>
      ))}
    </ul>
  );
}
