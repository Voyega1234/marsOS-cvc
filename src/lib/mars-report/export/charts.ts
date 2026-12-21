/**
 * Mars Report: the drawings on the pages of the PDF, as plain HTML and SVG text. Drawn for paper from the numbers in the
 * report, so they are sharp and read at a glance, which a picture of the app's own cards is not. No server imports.
 */
export const C = {
  navy: "#1E293B", ink: "#1E293B", body: "#334155", muted: "#475569", faint: "#64748B",
  grid: "#E2E8F0", line: "#CBD5E1", wash: "#F1F5F9", blue: "#2563EB", past: "#94A3B8",
  good: "#047857", bad: "#B91C1C",
  /** identity of up to four series, in this order (checked for colour blindness and contrast) */
  series: ["#2563EB", "#D97706", "#0D9488", "#9333EA"],
} as const;

export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
export const fmt = (n: number, digits = 0) => n.toLocaleString("en-US", { maximumFractionDigits: digits });
export const clamp = (lines: number) => `display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:${lines};overflow:hidden`;
export const ONE_LINE = "white-space:nowrap;overflow:hidden;text-overflow:ellipsis";

/** A number short enough for an axis: 12,000 is "12K" */
export function short(n: number): string {
  const a = Math.abs(n);
  if (a >= 1_000_000) return `${fmt(n / 1_000_000, 1)}M`;
  if (a >= 10_000) return `${fmt(n / 1_000, a % 1000 ? 1 : 0)}K`;
  return fmt(n, a < 10 ? 2 : 0);
}

/** Round axis steps that cover the values: at most five lines */
export function ticks(min: number, max: number): number[] {
  if (!(max > min)) max = min + 1;
  const raw = (max - min) / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw * 0.999)!;
  const out: number[] = [];
  for (let v = Math.floor(min / step) * step; ; v += step) {
    out.push(Math.round(v * 1e6) / 1e6);
    if (v >= max - step * 1e-6) return out;
  }
}

export const chartTitle = (s: string) => `<p style="margin:0;font-size:17px;line-height:1.5;font-weight:600;color:${C.ink}">${esc(s)}</p>`;

export interface Key { name: string; color: string; dash?: boolean }
export const legend = (keys: Key[]) => `<div style="display:flex;flex-wrap:wrap;gap:2px 20px">${keys.map((k) => `<span style="display:inline-flex;align-items:center;gap:8px;font-size:14px;line-height:1.6;color:${C.muted}"><span style="flex:none;width:18px;height:${k.dash ? 0 : 4}px;${k.dash ? `border-top:2px dashed ${k.color}` : `border-radius:2px;background:${k.color}`}"></span>${esc(k.name)}</span>`).join("")}</div>`;

/** Which of `n` positions get a label, so that labels never touch */
const every = (n: number, room: number) => Math.max(1, Math.ceil(n / Math.max(1, room)));

const AXIS = `font-size="13" fill="${C.faint}"`;
const svg = (w: number, h: number, body: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" style="display:block;max-width:none">${body}</svg>`;

function plot(w: number, h: number, steps: number[]) {
  const box = { x: 54, y: 10, w: w - 54 - 12, h: h - 10 - 28 };
  const lo = steps[0];
  const hi = steps[steps.length - 1];
  // 99.5 and 100 must not both be written "100": as many decimals as it takes
  const digits = [1, 2, 3, 4].find((d) => new Set(steps.map((s) => fmt(s, d))).size === steps.length) ?? 4;
  const name = new Set(steps.map(short)).size === steps.length ? short : (s: number) => fmt(s, digits);
  const y = (v: number) => box.y + box.h - ((v - lo) / (hi - lo)) * box.h;
  const grid = steps.map((s) => `<line x1="${box.x}" x2="${box.x + box.w}" y1="${y(s)}" y2="${y(s)}" stroke="${s === lo ? C.line : C.grid}"/><text x="${box.x - 10}" y="${y(s) + 4}" text-anchor="end" ${AXIS}>${name(s)}</text>`).join("");
  return { box, y, grid };
}

const xLabels = (labels: string[], x: (i: number) => number, y: number, room: number) => {
  const step = every(labels.length, room);
  return labels.map((l, i) => (i % step ? "" : `<text x="${x(i)}" y="${y}" text-anchor="middle" ${AXIS}>${esc(l)}</text>`)).join("");
};

export interface Series extends Key { values: (number | null)[] }

/** Lines over time on one axis. The first series is the one that matters and is drawn on top. */
export function lineChart(o: { w: number; h: number; labels: string[]; series: Series[]; /** does the axis start at the lowest value and not at 0? */ loose?: boolean; max?: number }): string {
  const all = o.series.flatMap((s) => s.values).filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  if (!all.length) return "";
  // Nothing but the highest value there is (uptime of 100% every day) still needs an axis below it
  const low = Math.min(...all);
  const lo = !o.loose ? Math.min(0, low) : low === o.max ? low - 1 : low;
  const steps = ticks(lo, Math.max(...all)).filter((t, i, list) => o.max === undefined || t <= o.max || (i > 0 && list[i - 1] < o.max));
  const { box, y, grid } = plot(o.w, o.h, steps);
  const n = Math.max(o.labels.length, ...o.series.map((s) => s.values.length));
  const x = (i: number) => (n <= 1 ? box.x + box.w / 2 : box.x + 14 + (i / (n - 1)) * (box.w - 28));
  const draw = (s: Series, top: boolean) => {
    let path = "";
    let pen = false;
    const dots: string[] = [];
    s.values.forEach((v, i) => {
      if (v === null || !Number.isFinite(v)) { pen = false; return; }
      path += `${pen ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`;
      // A point with nothing on either side has no line to be seen by; few points are all marked
      const alone = (s.values[i - 1] ?? null) === null && (s.values[i + 1] ?? null) === null;
      if (alone || n <= 14) dots.push(`<circle cx="${x(i).toFixed(1)}" cy="${y(v).toFixed(1)}" r="4" fill="${s.color}" stroke="#FFFFFF" stroke-width="2"/>`);
      pen = true;
    });
    return `<path d="${path}" fill="none" stroke="${s.color}" stroke-width="${top ? 2.5 : 2}" stroke-linejoin="round" stroke-linecap="round"${s.dash ? ` stroke-dasharray="5 5"` : ""}/>${s.dash ? "" : dots.join("")}`;
  };
  return svg(o.w, o.h, `${grid}${xLabels(o.labels, x, o.h - 6, box.w / 76)}${o.series.map((s, i) => draw(s, i === 0)).reverse().join("")}`);
}

const roundTop = (x: number, y: number, w: number, h: number, r: number) => {
  const q = Math.min(r, w / 2, h);
  return `M${x} ${y + h}V${y + q}Q${x} ${y} ${x + q} ${y}H${x + w - q}Q${x + w} ${y} ${x + w} ${y + q}V${y + h}Z`;
};

/** Upright bars side by side on one axis */
export function columnChart(o: { w: number; h: number; labels: string[]; series: Series[]; /** write the value on each bar when there is room */ values?: boolean }): string {
  const all = o.series.flatMap((s) => s.values).filter((v): v is number => typeof v === "number" && Number.isFinite(v));
  if (!all.length) return "";
  const { box, y, grid } = plot(o.w, o.h, ticks(0, Math.max(...all)));
  const slot = box.w / o.labels.length;
  const bar = Math.max(2, Math.min(44, (slot * 0.68) / o.series.length));
  const x = (i: number) => box.x + slot * (i + 0.5);
  const marks = o.labels.map((_, i) => o.series.map((s, k) => {
    const v = s.values[i];
    if (!v) return "";
    const left = x(i) + (k - o.series.length / 2) * bar + 1;
    return `<path d="${roundTop(left, y(v), Math.max(1, bar - 2), box.y + box.h - y(v), 4)}" fill="${s.color}"/>${o.values && slot >= 34 * o.series.length ? `<text x="${left + bar / 2 - 1}" y="${y(v) - 6}" text-anchor="middle" font-size="13" fill="${C.muted}">${short(v)}</text>` : ""}`;
  }).join("")).join("");
  return svg(o.w, o.h, `${grid}${xLabels(o.labels, x, o.h - 6, box.w / 76)}${marks}`);
}

export interface Bar { label: string; value: number | null; /** what is written at the end of the bar */ text: string; color?: string; past?: number | null; strong?: boolean }

/** Bars lying down, one row each, for names. `past` adds a thin grey bar of the period before. */
export function barList(o: { w: number; rows: Bar[]; label: number; row: number; max?: number; value?: number }): string {
  const max = o.max ?? Math.max(1e-9, ...o.rows.flatMap((r) => [r.value ?? 0, r.past ?? 0]));
  const end = o.value ?? 84;
  const room = o.w - o.label - end - 24;
  const len = (v: number | null | undefined) => Math.max(v ? 3 : 0, Math.min(1, (v ?? 0) / max) * room);
  return `<div style="width:${o.w}px">${o.rows.map((r) => `<div style="display:flex;align-items:center;gap:12px;height:${o.row}px"><span style="flex:none;width:${o.label}px;font-size:15px;line-height:1.5;color:${C.body};font-weight:${r.strong ? 700 : 400};${ONE_LINE}">${esc(r.label)}</span><span style="flex:none;width:${room}px"><span style="display:block;width:${len(r.value).toFixed(1)}px;height:${Math.min(24, Math.round(o.row * 0.42))}px;border-radius:0 4px 4px 0;background:${r.color ?? C.blue}"></span>${r.past === undefined ? "" : `<span style="display:block;margin-top:2px;width:${len(r.past).toFixed(1)}px;height:6px;border-radius:0 3px 3px 0;background:${C.past}"></span>`}</span><span style="flex:none;width:${end}px;font-size:15px;line-height:1.5;font-weight:600;color:${C.ink};${ONE_LINE}">${esc(r.text)}</span></div>`).join("")}</div>`;
}

/** One row a name, the whole cut into parts */
export function stackList(o: { w: number; label: number; row: number; rows: { label: string; strong?: boolean; parts: { value: number; color: string }[]; text: string }[] }): string {
  const room = o.w - o.label - 84 - 24;
  return `<div style="width:${o.w}px">${o.rows.map((r) => {
    const sum = r.parts.reduce((n, p) => n + p.value, 0);
    return `<div style="display:flex;align-items:center;gap:12px;height:${o.row}px"><span style="flex:none;width:${o.label}px;font-size:15px;line-height:1.5;color:${C.body};font-weight:${r.strong ? 700 : 400};${ONE_LINE}">${esc(r.label)}</span><span style="flex:none;display:flex;gap:2px;width:${room}px;height:${Math.min(26, Math.max(18, Math.round(o.row * 0.4)))}px">${sum ? r.parts.filter((p) => p.value > 0).map((p) => `<span style="flex:${p.value} 1 0;min-width:3px;border-radius:3px;background:${p.color}"></span>`).join("") : `<span style="flex:1;border-radius:3px;background:${C.wash}"></span>`}</span><span style="flex:none;width:84px;font-size:15px;line-height:1.5;font-weight:600;color:${C.ink};${ONE_LINE}">${esc(r.text)}</span></div>`;
  }).join("")}</div>`;
}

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

export interface Column { title: string; /** share of the width */ grow?: number; right?: boolean }
export type Cell = string | number | null | { text: string; color?: string; bold?: boolean };

/** The height of a table head: a long column name takes two lines */
const HEAD = 48;

/** A table that fits: one line a row, long text is cut with dots */
export function tableHtml(o: { w: number; columns: Column[]; rows: Cell[][]; row?: number }): string {
  const total = o.columns.reduce((n, c) => n + (c.grow ?? 1), 0);
  const h = o.row ?? 38;
  const cell = (v: Cell, c: Column) => {
    const x = v !== null && typeof v === "object" ? v : { text: v === null || v === "" ? "–" : typeof v === "number" ? fmt(v, 2) : v };
    return `<td style="box-sizing:border-box;height:${h}px;padding:0 10px;border-bottom:1px solid ${C.grid};font-size:15px;line-height:1.5;text-align:${c.right ? "right" : "left"};color:${x.color ?? C.body};font-weight:${x.bold ? 600 : 400};${ONE_LINE}">${esc(x.text)}</td>`;
  };
  return `<table style="width:${o.w}px;table-layout:fixed;border-collapse:collapse;margin:0"><colgroup>${o.columns.map((c) => `<col style="width:${((c.grow ?? 1) / total) * 100}%">`).join("")}</colgroup><thead><tr>${o.columns.map((c) => `<th style="box-sizing:border-box;height:${HEAD}px;padding:0 10px 0 ${c.right ? 2 : 10}px;background:${C.wash};border-bottom:1px solid ${C.line};font-size:13.5px;line-height:1.45;font-weight:600;vertical-align:middle;text-align:${c.right ? "right" : "left"};color:${C.muted}"><span style="${clamp(2)}">${esc(c.title)}</span></th>`).join("")}</tr></thead><tbody>${o.rows.map((r) => `<tr>${r.map((v, i) => cell(v, o.columns[i])).join("")}</tr>`).join("")}</tbody></table>`;
}

/** Rows that fit under the head */
export const rowsIn = (h: number, row = 38) => Math.max(1, Math.floor((h - HEAD) / row));

/** The colour of a Google Maps rank: 1-3, 4-10, 11-20, not found */
export const RANK_BANDS = [
  { max: 3, color: "#047857", ink: "#FFFFFF", label: "1–3" },
  { max: 10, color: "#FCD34D", ink: "#1E293B", label: "4–10" },
  { max: 20, color: "#F97316", ink: "#1E293B", label: "11–20" },
  { max: Infinity, color: "#CBD5E1", ink: "#334155", label: "20+" },
];

/** The map of ranks as squares, with the rank written in each */
export function rankGrid(size: number, cells: { row: number; col: number; rank: number | null; /** false = this point has no result */ done?: boolean }[], side: number): string {
  const step = side / size;
  return svg(side, side, cells.map((c) => {
    const band = RANK_BANDS.find((b) => (c.rank ?? Infinity) <= b.max)!;
    const x = c.col * step;
    const y = c.row * step;
    if (c.done === false) return `<rect x="${x + 1.5}" y="${y + 1.5}" width="${step - 3}" height="${step - 3}" rx="4" fill="none" stroke="${C.line}" stroke-dasharray="3 3"/>`;
    const f = Math.max(9, Math.min(17, step * 0.42));
    return `<rect x="${x + 1}" y="${y + 1}" width="${step - 2}" height="${step - 2}" rx="4" fill="${band.color}"/><text x="${x + step / 2}" y="${y + step / 2 + f * 0.36}" text-anchor="middle" font-size="${f}" font-weight="600" fill="${band.ink}">${c.rank ?? "–"}</text>`;
  }).join(""));
}
