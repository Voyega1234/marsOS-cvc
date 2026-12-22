/**
 * Mars Report: the whole report on one A4 portrait page. Drawn by code with real fonts and the report's own numbers,
 * never by an image model. The styles are inline because the app's stylesheet is not generated from this folder.
 */
import { SOURCES } from "../sources";
import { compareLabel, labels, originLine, periodLabel, reportTitle, unverifiedLine, type Tr } from "../text";
import type { BlockText, MarsReport, SourceId, SourceResult, Tone } from "../types";
import { logoMarkup } from "./brand";
import { clamp, esc, fmt } from "./charts";

export const POSTER_W = 1240;
export const POSTER_H = 1754;

export interface PosterNumber { label: string; value: string; change: string; tone: Tone; source: SourceId }

type Facts = Record<string, unknown>;
const at = (f: Facts, path: string): number | null => {
  let v: unknown = f;
  for (const k of path.split(".")) v = v && typeof v === "object" ? (v as Facts)[k] : undefined;
  return typeof v === "number" && Number.isFinite(v) ? v : null;
};

interface Spec { label: string; path: string; unit?: string; digits?: number; /** in the facts, or in the data when it starts with "data." */ change?: string; /** no change is shown when this is empty: there was nothing before */ was?: string; changeUnit?: string; lowerIsBetter?: boolean; /** more is neither good nor bad */ plain?: boolean }

/** In order of importance inside each source */
const SPECS: Record<SourceId, Spec[]> = {
  gsc: [
    { label: "คลิกจาก Google", path: "totals.clicks", change: "changePct.clicks", changeUnit: "%" },
    { label: "การแสดงผล", path: "totals.impressions", change: "changePct.impressions", changeUnit: "%" },
    { label: "CTR", path: "totals.ctrPct", unit: "%", digits: 2, change: "data.overview.deltaPct.ctr", changeUnit: "%", was: "previousTotals.ctrPct" },
    { label: "อันดับเฉลี่ย", path: "totals.avgPositionLowerIsBetter", digits: 1, change: "data.overview.deltaPct.position", changeUnit: "%", was: "previousTotals.avgPositionLowerIsBetter", lowerIsBetter: true },
  ],
  "brand-radar": [
    { label: "AI พูดถึงแบรนด์", path: "totals.mentionRatePct", unit: "%", digits: 1, change: "changeInPercentagePoints.mentionRate", changeUnit: " จุด" },
    { label: "AI อ้างอิงเว็บ", path: "totals.citationRatePct", unit: "%", digits: 1, change: "changeInPercentagePoints.citationRate", changeUnit: " จุด" },
    { label: "Visibility", path: "totals.visibilityPct", unit: "%", digits: 1, change: "changeInPercentagePoints.visibility", changeUnit: " จุด" },
  ],
  "line-tracking": [
    { label: "Lead จาก LINE", path: "totals.leads", change: "changePct.leads", changeUnit: "%" },
    { label: "ยอดปิดการขาย", path: "totals.purchases", change: "changePct.purchases", changeUnit: "%" },
    { label: "รายได้", path: "totals.revenue", change: "changePct.revenue", changeUnit: "%" },
  ],
  articles: [
    { label: "บทความที่ทำ", path: "totals.articles", change: "changePct.articles", changeUnit: "%" },
    { label: "ขึ้นเว็บแล้ว", path: "totals.pushedToWebsite", change: "changePct.pushedToWebsite", changeUnit: "%" },
  ],
  backlinks: [
    { label: "Backlink ที่ขึ้นแล้ว", path: "totals.published", change: "changePct.published", changeUnit: "%" },
    { label: "งบที่ใช้", path: "totals.spend", unit: " บาท", change: "changePct.spend", changeUnit: "%", plain: true },
  ],
  "website-monitor": [
    { label: "Uptime", path: "uptimePct", unit: "%", digits: 2, change: "change.uptimePctPoints", changeUnit: " จุด" },
    { label: "เวลาตอบกลับ", path: "avgMs", unit: " ms", change: "change.avgMsPct", changeUnit: "%", lowerIsBetter: true },
  ],
  "local-seo": [
    { label: "อันดับเฉลี่ยบน Maps", path: "overall.avgRank_lowerIsBetter", digits: 1, change: "overall.avgRankChange_negativeIsImprovement", changeUnit: "", lowerIsBetter: true },
    { label: "คะแนนรีวิว", path: "rating", digits: 1 },
  ],
};

function numberOf(r: SourceResult, s: Spec, tr: Tr): PosterNumber | null {
  const v = at(r.facts, s.path);
  if (v === null) return null;
  const c = s.change && (!s.was || at(r.facts, s.was)) ? at(s.change.startsWith("data.") ? { data: r.data } : r.facts, s.change) : null;
  const shown = c === null ? "" : fmt(Math.abs(c), 1);
  const flat = c === null || shown === "0";
  const currency = r.source === "line-tracking" && s.path === "totals.revenue" && typeof r.facts.currency === "string" ? ` ${r.facts.currency}` : "";
  return {
    label: tr(s.label),
    value: `${fmt(v, s.digits)}${s.unit ? tr(s.unit) : currency}`,
    change: c === null ? "" : flat ? tr("เท่าเดิม") : `${c > 0 ? "+" : "-"}${shown}${s.changeUnit ? tr(s.changeUnit) : ""}`,
    tone: flat || s.plain ? "neutral" : (c! > 0) !== !!s.lowerIsBetter ? "good" : "bad",
    source: r.source,
  };
}

/** The headline numbers of one source, most important first */
export const sourceNumbers = (r: Pick<MarsReport, "language">, x: SourceResult): PosterNumber[] => {
  const tr = labels(r);
  const all = SPECS[x.source].flatMap((s) => numberOf(x, s, tr) ?? []);
  // Visibility counts answers that name the brand or link to it. With no other answers it repeats the first number
  return all.filter((k) => k.label !== tr("Visibility") || !all.some((o) => o !== k && o.value === k.value));
};

/** Up to six numbers, taken in turns so that every source of the report is on the poster. */
export function posterNumbers(r: MarsReport, max = 6): PosterNumber[] {
  const lists = r.results.filter((x) => !x.empty).map((x) => sourceNumbers(r, x));
  const out: PosterNumber[] = [];
  for (let i = 0; lists.some((l) => l.length > i); i++) for (const l of lists) if (l[i] && out.length < max) out.push(l[i]);
  // Numbers of one source next to each other
  return out.sort((a, b) => r.results.findIndex((x) => x.source === a.source) - r.results.findIndex((x) => x.source === b.source));
}

/** The one card of each source that says most at a glance */
const CHART: Record<SourceId, string[]> = {
  "brand-radar": ["brand-radar.overview", "brand-radar.competitors"],
  gsc: ["gsc.kpi-trend", "gsc.buckets"],
  articles: ["articles.charts"],
  backlinks: ["backlinks.spend"],
  "website-monitor": ["website-monitor.response"],
  "local-seo": ["local-seo.grids", "local-seo.summary"],
  "line-tracking": ["line-tracking.daily", "line-tracking.performance"],
};

/** Block ids to try, best first; at most one a source */
export const posterCharts = (r: MarsReport, available: string[]): string[] =>
  r.results.filter((x) => !x.empty).flatMap((x) => CHART[x.source].find((id) => available.includes(id) && !r.hidden?.includes(id)) ?? []).slice(0, 2);

const INK: Record<Tone, string> = { good: "#047857", bad: "#B91C1C", neutral: "#475569" };
const H2 = "margin:0 0 14px;font-size:24px;line-height:1.5;font-weight:600;color:#1E293B";

export interface PosterChart { dataUrl: string; title: string; /** what the AI wrote about this card */ text?: BlockText }

/** `logo` is a data URL of the MarsOS logo, put in the top-right corner */
export function posterMarkup(r: MarsReport, charts: PosterChart[], logo?: string | null): string {
  const a = r.analysis;
  const tr = labels(r);
  const numbers = posterNumbers(r);
  const cols = numbers.length <= 4 && numbers.length !== 3 ? Math.max(1, Math.min(numbers.length, 2)) : 3;
  const highlights = a?.highlights.slice(0, 3) ?? [];
  const actions = a?.actions.slice(0, 3) ?? [];
  const sources = r.results.filter((x) => !x.empty).map((x) => SOURCES[x.source].label).join("  ·  ");
  const warning = unverifiedLine(r);
  const list = (title: string, items: { title: string; detail: string; ink: string }[]) => items.length === 0 ? "" : `
<div style="flex:1 1 0;min-width:0">
  <h2 style="${H2}">${title}</h2>
  ${items.map((x, i) => `<div style="display:flex;gap:14px;padding:12px 0;border-top:1px solid #CBD5E1"><span style="flex:none;width:24px;font-size:20px;line-height:1.6;font-weight:700;color:${x.ink}">${i + 1}</span><div style="min-width:0"><p style="margin:0;font-size:19px;line-height:1.6;font-weight:600;color:#1E293B;${clamp(2)}">${esc(x.title)}</p><p style="margin:2px 0 0;font-size:16px;line-height:1.65;color:#475569;${clamp(3)}">${esc(x.detail)}</p></div></div>`).join("")}
</div>`;
  // Two charts share the height, so each is narrower than the page: what it says goes beside it. One chart gets the page and its text below
  const chart = (c: PosterChart) => {
    const text = c.text && (c.text.headline || c.text.points.length) ? c.text : null;
    const beside = text && charts.length > 1;
    const picture = `<figure style="flex:${beside ? "0 0 50%" : "1 1 0"};min-width:0;min-height:0;margin:0;display:flex;flex-direction:column"><figcaption style="flex:none;font-size:18px;line-height:1.6;font-weight:600;color:#1E293B">${esc(c.title)}</figcaption><img alt="" src="${c.dataUrl}" style="flex:1 1 0;min-height:0;width:100%;max-width:none;object-fit:contain;object-position:${beside ? "left" : "center"} top"></figure>`;
    const words = text ? `<div style="flex:${beside ? "1 1 0" : "none"};min-width:0;padding-top:${beside ? 32 : 0}px"><p style="margin:0;font-size:20px;line-height:1.6;font-weight:600;color:#1E293B;${clamp(3)}">${esc(text.headline)}</p>${text.points.slice(0, 2).map((x) => `<p style="margin:${beside ? 10 : 2}px 0 0;font-size:16px;line-height:1.65;color:#475569;${clamp(beside ? 3 : 1)}">${esc(x)}</p>`).join("")}</div>` : "";
    return `<div style="flex:1 1 0;min-height:0;display:flex;flex-direction:${beside ? "row" : "column"};gap:${beside ? 32 : 14}px">${picture}${words}</div>`;
  };
  return `<div data-poster style="box-sizing:border-box;width:${POSTER_W}px;height:${POSTER_H}px;display:flex;flex-direction:column;gap:34px;overflow:hidden;background:#FFFFFF;color:#1E293B">
<header style="position:relative;flex:none;box-sizing:border-box;padding:56px ${logo ? 160 : 64}px 44px 64px;background:#1E293B;color:#FFFFFF">
  ${logoMarkup(logo, 72, "position:absolute;top:48px;right:64px", true)}
  <p style="margin:0;font-size:22px;line-height:1.5;font-weight:500;color:#BFDBFE">${esc(r.subject)}</p>
  <h1 style="margin:8px 0 0;font-size:44px;line-height:1.45;font-weight:700;color:#FFFFFF;${clamp(3)}">${esc(reportTitle(r))}</h1>
  <p style="margin:16px 0 0;font-size:19px;line-height:1.6;color:#E2E8F0">${esc(periodLabel(r))}  ${tr("เทียบกับ")} ${esc(compareLabel(r))}</p>
  <p style="margin:2px 0 0;font-size:17px;line-height:1.6;color:#CBD5E1">${esc(sources)}</p>
</header>
${numbers.length ? `<section style="flex:none;padding:0 64px;display:grid;grid-template-columns:repeat(${cols},minmax(0,1fr));gap:22px 36px">
${numbers.map((n) => `<div style="border-top:3px solid #2563EB;padding-top:12px"><p style="margin:0;font-size:17px;line-height:1.5;color:#475569">${esc(n.label)}</p><p style="margin:0;font-size:46px;line-height:1.3;font-weight:700;color:#1E293B;white-space:nowrap">${esc(n.value)}</p><p style="margin:0;min-height:26px;font-size:17px;line-height:1.5;font-weight:600;color:${INK[n.tone]}">${esc(n.change)}</p></div>`).join("\n")}
</section>` : ""}
${charts.length ? `<section style="flex:1 1 0;min-height:0;padding:0 64px;display:flex;flex-direction:column;gap:18px">
${charts.map(chart).join("\n")}
</section>` : `<div style="flex:1 1 0"></div>`}
${highlights.length || actions.length ? `<section style="flex:none;padding:0 64px;display:flex;gap:48px">
${list(tr("ประเด็นสำคัญ"), highlights.map((h) => ({ title: h.title, detail: h.detail, ink: INK[h.tone] })))}
${list(tr("สิ่งที่ควรทำต่อ"), actions.map((x) => ({ title: x.title, detail: x.reason, ink: "#2563EB" })))}
</section>` : ""}
<footer style="flex:none;padding:18px 64px 32px;border-top:1px solid #CBD5E1;font-size:14px;line-height:1.7;color:#475569">
  ${warning ? `<p style="margin:0;color:#92400E">${esc(warning)}</p>` : ""}<p style="margin:0">${esc(originLine(r))}</p>
</footer>
</div>`;
}
