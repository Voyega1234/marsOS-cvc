/**
 * Mars Report: colours and small pieces of markup that the pages made for paper (PDF and poster) share. No server imports.
 */
export const C = {
  navy: "#1E293B", ink: "#1E293B", body: "#334155", muted: "#475569",
  line: "#CBD5E1", wash: "#F1F5F9", blue: "#2563EB",
  good: "#047857", bad: "#B91C1C",
} as const;

export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
export const fmt = (n: number, digits = 0) => n.toLocaleString("en-US", { maximumFractionDigits: digits });
export const clamp = (lines: number) => `display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:${lines};overflow:hidden`;
export const ONE_LINE = "white-space:nowrap;overflow:hidden;text-overflow:ellipsis";

export interface Kpi { label: string; value: string; change?: string; tone?: "good" | "bad" | "neutral" }
const TONE = { good: C.good, bad: C.bad, neutral: C.muted };

/** Headline numbers in one row. The size follows the longest value, so none runs into the next. */
export function kpiRow(w: number, items: Kpi[]): string {
  const n = Math.max(1, items.length);
  const room = (w - 28 * (n - 1)) / n;
  const size = Math.max(20, Math.min(38, Math.floor(room / (0.58 * Math.max(4, ...items.map((k) => k.value.length))))));
  return `<div style="width:${w}px;display:grid;grid-template-columns:repeat(${n},minmax(0,1fr));gap:0 28px">${items.map((k) => `<div style="border-top:3px solid ${C.blue};padding-top:10px;min-width:0"><p style="margin:0;font-size:15px;line-height:1.5;color:${C.muted};${ONE_LINE}">${esc(k.label)}</p><p style="margin:0;font-size:${size}px;line-height:52px;font-weight:700;color:${C.ink};white-space:nowrap">${esc(k.value)}</p><p style="margin:0;height:24px;font-size:15px;line-height:1.6;font-weight:600;color:${TONE[k.tone ?? "neutral"]};${ONE_LINE}">${esc(k.change ?? "")}</p></div>`).join("")}</div>`;
}
/** The height of that row */
export const KPI_H = 112;
