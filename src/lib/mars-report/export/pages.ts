/**
 * Mars Report: the pages of the PDF (A4, landscape). The frame, the numbers and the text are laid out for paper; the
 * cards are pictures of the ones on the screen, so the file shows the same report. Every page has a fixed height.
 */
import { buildSlides, type Slide } from "../slides";
import { OUTSIDE_NOTICE, compareLabel, createdLabel, labels, originLine, periodLabel, priorityLabel, reportTitle, sentence, sourceLabel, unverifiedLine } from "../text";
import type { MarsReport } from "../types";
import { logoMarkup } from "./brand";
import { C, KPI_H, clamp, esc, kpiRow } from "./charts";
import { isBeside, pairs, placeRow, spread, textLines, type Box } from "./layout";
import { posterNumbers } from "./poster";
import type { Shot, Shots } from "./snapshot";

export const SHEET_W = 1240;
export const SHEET_H = 877;
const SIDE = 64;
const BODY_W = SHEET_W - SIDE * 2;
const HEAD_H = 206;
const FOOT_H = 48;
const BODY_H = SHEET_H - HEAD_H - FOOT_H - 16;
/** Pages whose title is one short line need less room above the body */
const LOW_HEAD_H = 160;
const LOW_BODY_H = SHEET_H - LOW_HEAD_H - FOOT_H - 16;
/** Room for the text next to a card */
const TEXT_W = 372;
const GAP = 48;
/** A small card is not blown up to fill the page */
const MOST = 1.15;
/** Height of a card on one page, in CSS px of the screen. A narrow card is shown larger, so more of it still reads well. */
export const PDF_SHOT = (width: number) => (width <= 800 ? 630 : 500);
const PER_PAGE = { highlights: 6, outside: 4, actions: 6 };

const TONE_COLOR = { good: C.good, bad: C.bad, neutral: C.muted } as const;
const PRIORITY = { high: "#B91C1C", medium: "#92400E", low: C.muted } as const;

const p = (text: string, style: string) => `<p style="margin:0;${style}">${esc(text)}</p>`;

interface Sheet { label: string; title: string; sub?: string; body: string; /** the title is one short line */ low?: boolean }

function cover(r: MarsReport, logo?: string | null): string {
  const tr = labels(r);
  const cell = (label: string, value: string) => `<div style="min-width:0"><p style="margin:0;font-size:15px;line-height:1.6;color:#94A3B8">${esc(label)}</p><p style="margin:4px 0 0;font-size:18px;line-height:1.55;color:#FFFFFF;${clamp(3)}">${esc(value)}</p></div>`;
  return `<section data-page style="position:relative;width:${SHEET_W}px;height:${SHEET_H}px;overflow:hidden;background:${C.navy};color:#FFFFFF;box-sizing:border-box;padding:88px ${SIDE + 24}px 72px">
    ${logoMarkup(logo, 72, `position:absolute;top:60px;right:${SIDE + 24}px`, true)}
    <div style="width:72px;height:6px;border-radius:3px;background:${C.blue}"></div>
    ${p(r.subject, `margin-top:44px;font-size:24px;line-height:1.5;color:#CBD5E1;${clamp(1)}`)}
    <h1 style="margin:10px 0 0;font-size:56px;line-height:1.35;font-weight:700;color:#FFFFFF;max-width:980px;${clamp(3)}">${esc(r.analysis?.title || reportTitle(r))}</h1>
    ${p(periodLabel(r), "margin-top:24px;font-size:24px;line-height:1.5;color:#FFFFFF")}
    <div style="position:absolute;left:${SIDE + 24}px;right:${SIDE + 24}px;bottom:72px;border-top:1px solid #334155;padding-top:26px;display:grid;grid-template-columns:1fr 1.5fr 1fr;gap:48px">
      ${cell(tr("เทียบกับ"), compareLabel(r))}${cell(tr("แหล่งข้อมูล"), r.results.map((x) => sourceLabel(x.source)).join(", "))}${cell(tr("จัดทำเมื่อ"), createdLabel(r))}
    </div></section>`;
}

function sheet(r: MarsReport, s: Sheet, n: number, total: number, logo?: string | null): string {
  const head = s.low ? LOW_HEAD_H : HEAD_H;
  return `<section data-page style="position:relative;width:${SHEET_W}px;height:${SHEET_H}px;overflow:hidden;background:#FFFFFF;color:${C.body};box-sizing:border-box">
    <div style="position:absolute;left:${SIDE}px;right:${SIDE}px;top:30px;height:44px;border-bottom:1px solid ${C.line};display:flex;align-items:center;gap:32px;font-size:15px;line-height:1.6"><span style="font-weight:600;color:${C.blue};white-space:nowrap">${esc(s.label)}</span><span style="margin-left:auto;min-width:0;color:${C.muted};white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(`${r.subject}  |  ${periodLabel(r)}`)}</span>${logoMarkup(logo, 32, "flex:none;margin-left:-12px")}</div>
    <div style="position:absolute;left:${SIDE}px;right:${SIDE}px;top:86px;height:${head - 86}px;overflow:hidden">
      ${s.sub ? p(s.sub, `font-size:16px;line-height:1.5;color:${C.muted};${clamp(1)}`) : ""}
      <h2 style="margin:0;font-size:27px;line-height:1.42;font-weight:700;color:${C.ink};${clamp(2)}">${esc(s.title)}</h2>
    </div>
    <div style="position:absolute;left:${SIDE}px;top:${head}px;width:${BODY_W}px;height:${s.low ? LOW_BODY_H : BODY_H}px;overflow:hidden">${s.body}</div>
    <div style="position:absolute;left:${SIDE}px;right:${SIDE}px;bottom:0;height:${FOOT_H}px;border-top:1px solid ${C.line};display:flex;justify-content:space-between;align-items:center;gap:32px;font-size:14px;line-height:1.5;color:${C.muted}"><span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(reportTitle(r))}</span><span style="white-space:nowrap">${n} / ${total}</span></div></section>`;
}

function summary(r: MarsReport, paragraphs: string[]): Sheet {
  const tr = labels(r);
  const numbers = posterNumbers(r, 8);
  const rows = spread(numbers, numbers.length === 5 ? 5 : 4);
  const kpis = rows.map((row) => kpiRow(row.length >= 4 ? BODY_W : Math.round((BODY_W * row.length) / 4), row)).join('<div style="height:24px"></div>');
  const left = LOW_BODY_H - rows.length * KPI_H - Math.max(0, rows.length - 1) * 24 - 34;
  // The type shrinks with the amount of text and stops at a readable size
  const chars = paragraphs.join("").length;
  const size = chars > 1100 ? 16 : chars > 700 ? 17 : 19;
  const lines = Math.max(2, Math.floor((left - 14 * (paragraphs.length - 1)) / Math.max(1, paragraphs.length) / (size * 1.7)));
  return {
    label: tr("สรุป"), title: tr(paragraphs.length ? "บทสรุปผู้บริหาร" : "ตัวเลขสำคัญ"), low: true,
    body: `${kpis}${paragraphs.length ? `<div style="margin-top:34px;max-width:1040px">${paragraphs.map((t, i) => p(t, `margin-top:${i ? 14 : 0}px;font-size:${size}px;line-height:1.7;color:${C.body};${clamp(lines)}`)).join("")}</div>` : ""}`,
  };
}

const pictures = (shots: Shot[], box: Box): string =>
  placeRow(shots, box, 24, MOST).map((at, i) => `<img alt="" src="${shots[i].dataUrl}" style="position:absolute;left:${at.x.toFixed(1)}px;top:${at.y.toFixed(1)}px;width:${at.w.toFixed(1)}px;height:${at.h.toFixed(1)}px;max-width:none">`).join("");

/** The write-up in columns above a card that is wider than it is high */
function strip(lines: string[], watch: string[], watchTitle: string): { html: string; height: number } {
  const size = 16;
  const row = 27;
  const columns: { title?: string; texts: string[] }[] = [...lines.map((l) => ({ texts: [l] })), ...(watch.length ? [{ title: watchTitle, texts: watch }] : [])];
  // More points than columns: the shortest column takes the next one
  while (columns.length > 4) {
    const last = columns.pop()!;
    const at = columns.reduce((best, c, i) => (c.texts.join("").length < columns[best].texts.join("").length ? i : best), 0);
    columns[at].texts.push(...(last.title ? [`${last.title}: ${last.texts.join(" ")}`] : last.texts));
  }
  const width = (BODY_W - 36 * (columns.length - 1)) / columns.length;
  const most = 7;
  const need = Math.max(...columns.map((c) => (c.title ? 1 : 0) + c.texts.reduce((n, t) => n + textLines(t, size, width), 0)));
  const rows = Math.min(most, need);
  const cell = (c: (typeof columns)[number]) => {
    const per = Math.max(2, Math.floor((rows - (c.title ? 1 : 0)) / c.texts.length));
    return `<div style="border-top:2px solid ${C.line};padding-top:10px;min-width:0">${c.title ? p(c.title, `font-size:15px;line-height:${row}px;font-weight:600;color:${C.ink}`) : ""}${c.texts.map((t) => p(t, `font-size:${size}px;line-height:${row}px;color:${C.body};${clamp(per)}`)).join("")}</div>`;
  };
  return { height: rows * row + 14, html: `<div style="height:${rows * row + 14}px;overflow:hidden;display:grid;grid-template-columns:repeat(${columns.length},minmax(0,1fr));gap:36px">${columns.map(cell).join("")}</div>` };
}

/** What a card without a write-up is, so that its page does not open with a bare title */
const ABOUT: Record<string, string> = { "brand-radar.latest": "ตัวอย่างคำตอบจริงที่ AI ตอบในรอบสแกนล่าสุด" };

function block(r: MarsReport, s: Extract<Slide, { kind: "block" }>, shots: Shots): Sheet[] {
  const tr = labels(r);
  const title = tr(s.block.title);
  const lines = s.text?.lines ?? [];
  const watch = s.text?.watch ?? [];
  const about = ABOUT[s.block.id];
  const label = sourceLabel(s.source);
  const head = { label, title: s.text?.headline || title, sub: s.text?.headline ? title : about && tr(about) };
  const cards = shots[s.block.id] ?? [];
  const more = (rest: Shot[], from: number): Sheet[] => pairs(rest).map((row, i) => ({
    label, title: i + from ? `${title} ${tr("(ต่อ)")}` : title, low: true, body: pictures(row, { x: 0, y: 0, w: BODY_W, h: LOW_BODY_H }),
  }));

  if (!lines.length && !watch.length) {
    if (!cards.length) return [{ ...head, body: p(tr("ไม่มีข้อมูล"), `font-size:18px;color:${C.muted}`) }];
    const [row, ...rest] = pairs(cards);
    return [{ ...head, body: pictures(row, { x: 0, y: 0, w: BODY_W, h: BODY_H }) }, ...more(rest.flat(), 1)];
  }

  const watchTitle = tr("สิ่งที่ต้องติดตาม");
  const [first, ...rest] = cards;
  const top = strip(lines, watch, watchTitle);
  const beside: Box = { x: TEXT_W + GAP, y: 0, w: BODY_W - TEXT_W - GAP, h: BODY_H };
  const below: Box = { x: 0, y: top.height + 18, w: BODY_W, h: BODY_H - top.height - 18 };
  if (first && !isBeside(first, beside, below)) return [{ ...head, body: top.html + pictures([first], below) }, ...more(rest, 1)];
  const parts = lines.length + watch.length;
  const per = Math.max(3, Math.min(9, Math.floor((BODY_H - parts * 26 - (watch.length ? 40 : 0)) / parts / 27)));
  const item = (t: string, i: number) => p(t, `${i ? `margin-top:12px;border-top:1px solid ${C.line};padding-top:12px;` : ""}font-size:16.5px;line-height:1.65;color:${C.body};${clamp(per)}`);
  const words = `${lines.map(item).join("")}${watch.length ? `<div style="margin-top:22px;background:${C.wash};border-radius:8px;padding:12px 16px">${p(watchTitle, `font-size:15px;line-height:1.6;font-weight:600;color:${C.ink}`)}${watch.map((t) => p(t, `font-size:15.5px;line-height:1.65;color:${C.body};${clamp(per)}`)).join("")}</div>` : ""}`;
  if (!first) return [{ ...head, body: words }];
  return [{ ...head, body: `<div style="width:${TEXT_W}px">${words}</div>${pictures([first], beside)}` }, ...more(rest, 1)];
}

function highlights(r: MarsReport, items: Extract<Slide, { kind: "highlights" }>["items"]): string {
  const rows = Math.ceil(items.length / 2);
  const h = Math.min(200, Math.floor((LOW_BODY_H - 24 * (rows - 1)) / rows));
  return `<div style="display:grid;grid-template-columns:1fr 1fr;gap:24px 48px">${items.map((x) => `<div style="height:${h}px;overflow:hidden;border-top:3px solid ${TONE_COLOR[x.tone] ?? C.muted};padding-top:12px">${p(x.title, `font-size:19px;line-height:1.5;font-weight:700;color:${C.ink};${clamp(2)}`)}${p(x.detail, `margin-top:6px;font-size:16px;line-height:1.65;color:${C.body};${clamp(Math.max(2, Math.floor((h - 78) / 27)))}`)}</div>`).join("")}</div>`;
}

function outside(r: MarsReport, items: NonNullable<MarsReport["outside"]>): string {
  const note = p(labels(r)(OUTSIDE_NOTICE), `font-size:15px;line-height:1.6;color:${C.muted}`);
  return `${note}<div style="margin-top:14px">${items.map((x) => `<div style="border-top:1px solid ${C.line};padding:14px 0 16px;display:grid;grid-template-columns:minmax(0,1fr) 260px;gap:40px"><div>${p(x.title, `font-size:18px;line-height:1.5;font-weight:700;color:${C.ink};${clamp(1)}`)}${p(x.detail, `margin-top:4px;font-size:16px;line-height:1.65;color:${C.body};${clamp(3)}`)}</div><div>${p(x.site, `font-size:15px;line-height:1.6;font-weight:600;color:${C.blue};${clamp(1)}`)}<p style="margin:0;font-size:13px;line-height:1.5;color:${C.muted};overflow-wrap:anywhere;${clamp(3)}">${esc(x.url)}</p></div></div>`).join("")}</div>`;
}

function actions(r: MarsReport, items: Extract<Slide, { kind: "actions" }>["items"], from: number): string {
  const tr = labels(r);
  const grid = "display:grid;grid-template-columns:36px 110px minmax(0,1fr) minmax(0,1.25fr) 170px;gap:24px";
  return `<div style="${grid};padding-bottom:10px;border-bottom:2px solid ${C.ink};font-size:14.5px;line-height:1.6;font-weight:600;color:${C.muted}"><span></span><span>${esc(tr("ความสำคัญ"))}</span><span>${esc(tr("สิ่งที่ต้องทำ"))}</span><span>${esc(tr("เหตุผล"))}</span><span>${esc(tr("ข้อมูลจาก"))}</span></div>${items.map((a, i) => `<div style="${grid};padding:${items.length > 5 ? 9 : 15}px 0;border-bottom:1px solid ${C.line}"><span style="font-size:18px;line-height:1.5;font-weight:700;color:${C.blue}">${from + i + 1}</span><span style="font-size:15.5px;line-height:1.7;font-weight:600;color:${PRIORITY[a.priority] ?? C.muted}">${esc(priorityLabel(r, a.priority))}</span>${p(a.title, `font-size:17px;line-height:1.55;font-weight:600;color:${C.ink};${clamp(3)}`)}${p(a.reason, `font-size:15.5px;line-height:1.65;color:${C.body};${clamp(3)}`)}<span style="font-size:15px;line-height:1.7;color:${C.muted}">${esc(sourceLabel(a.source))}</span></div>`).join("")}`;
}

function about(r: MarsReport): Sheet {
  const tr = labels(r);
  const warning = unverifiedLine(r);
  const rows = r.results.map((x) => {
    const lines = [...(x.empty ? [x.emptyReason ? sentence(r, x.emptyReason) : tr("ไม่มีข้อมูล")] : []), ...x.notes.map((n) => sentence(r, n))];
    return `<div style="border-top:1px solid ${C.line};padding:${r.results.length > 5 ? 8 : 12}px 0;display:grid;grid-template-columns:230px minmax(0,1fr);gap:32px"><div>${p(sourceLabel(x.source), `font-size:16px;line-height:1.6;font-weight:600;color:${C.ink}`)}${p(x.target.name, `font-size:14px;line-height:1.6;color:${C.muted};${clamp(1)}`)}</div><div>${lines.length ? lines.slice(0, r.results.length > 5 ? 2 : 4).map((l) => p(l, `font-size:15px;line-height:1.65;color:${C.body};${clamp(2)}`)).join("") : p(periodLabel(r), `font-size:15px;line-height:1.65;color:${C.body}`)}</div></div>`;
  }).join("");
  return {
    label: tr("หมายเหตุ"), title: tr("ข้อมูลและข้อสังเกต"), low: true,
    body: `${warning ? p(warning, `margin-bottom:20px;border-left:4px solid #D97706;background:#FFFBEB;padding:12px 18px;font-size:15.5px;line-height:1.65;color:#78350F;${clamp(3)}`) : ""}${p(originLine(r), `margin-bottom:16px;font-size:16px;line-height:1.65;color:${C.body}`)}${rows}`,
  };
}

/** Markup of the whole document; each page is one `[data-page]` */
/** `logo` is a data URL of the MarsOS logo, put in the top-right corner of every page */
export function pagesMarkup(r: MarsReport, shots: Shots = {}, logo?: string | null): string {
  const tr = labels(r);
  const sheets: Sheet[] = [];
  const many = (n: number, i: number) => (n > 1 && i > 0 ? ` ${tr("(ต่อ)")}` : "");
  const slides = buildSlides(r);
  if (!slides.some((s) => s.kind === "summary") && posterNumbers(r, 1).length) sheets.push(summary(r, []));
  for (const s of slides) {
    if (s.kind === "summary") sheets.push(summary(r, s.paragraphs));
    else if (s.kind === "block") sheets.push(...block(r, s, shots));
    else if (s.kind === "highlights") spread(s.items, PER_PAGE.highlights).forEach((part, i, all) => sheets.push({ label: tr("สรุป"), title: tr("ประเด็นสำคัญ") + many(all.length, i), low: true, body: highlights(r, part) }));
    else if (s.kind === "outside") spread(s.items, PER_PAGE.outside).forEach((part, i, all) => sheets.push({ label: tr("ข้อมูลภายนอก"), title: tr("ข้อมูลภายนอกที่เกี่ยวข้อง") + many(all.length, i), low: true, body: outside(r, part) }));
    else if (s.kind === "actions") spread(s.items, PER_PAGE.actions).forEach((part, i, all) => sheets.push({ label: tr("สรุป"), title: tr("สิ่งที่ควรทำต่อ") + many(all.length, i), low: true, body: actions(r, part, all.slice(0, i).flat().length) }));
  }
  sheets.push(about(r));
  return cover(r, logo) + sheets.map((s, i) => sheet(r, s, i + 2, sheets.length + 1, logo)).join("");
}
