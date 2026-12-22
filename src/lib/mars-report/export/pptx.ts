/**
 * Mars Report as a slide file (also what Google Slides is made from): one slide per card of the screen. The write-up is
 * real text that can be edited, the module's own card is a picture, because Google Slides cannot draw the app's screens.
 */
import type PptxGenJS from "pptxgenjs";
import { SOURCES } from "../sources";
import { buildSlides, type Slide } from "../slides";
import { OUTSIDE_NOTICE, compareLabel, createdLabel, labels, originLine, periodLabel, priorityLabel, reportTitle, sentence, sourceLabel, unverifiedLine, type Tr } from "../text";
import type { MarsReport } from "../types";
import { isBeside, pairs, placeRow, spread, textLines, type Box } from "./layout";
import type { Shot, Shots } from "./snapshot";

const FONT = "Sarabun";
const NAVY = "1E293B";
const GREY = "64748B";
const BLUE = "2563EB";
const LINE = "CBD5E1";

/** Slide size in inches (16:9) */
const W = 13.333;
const H = 7.5;
const MARGIN = 0.5;

/** Height of a card on one slide, in CSS px of the page. A narrow card is shown larger, so more of it still reads well. */
export const SLIDE_SHOT = (width: number) => (width <= 800 ? 600 : 540);
/** Inches per CSS px: a small card is not blown up to fill a slide */
const MOST = 0.0125;
const HIGHLIGHTS_PER_SLIDE = 6;
const ACTIONS_PER_SLIDE = 6;
const OUTSIDE_PER_SLIDE = 5;

const TONE = {
  good: { fill: "ECFDF5", line: "A7F3D0", mark: "▲ " },
  bad: { fill: "FEF2F2", line: "FECACA", mark: "▼ " },
  neutral: { fill: "F8FAFC", line: "E2E8F0", mark: "" },
} as const;

type Deck = InstanceType<typeof PptxGenJS>;
type Page = ReturnType<Deck["addSlide"]>;

/** One slide of the file. They are collected first and drawn after, so that "3 / 20" is the real number of slides. */
interface Sheet { label: string; title: string; cont?: boolean; draw: (s: Page) => void }

/** The MarsOS logo, top-right corner. Square picture. */
const LOGO = 0.36;
function logoAt(s: Page, logo: string | null | undefined, size = LOGO, y = 0.22) {
  if (logo) s.addImage({ data: logo, x: W - MARGIN - size, y, w: size, h: size, altText: "MarsOS" });
}

function frame(prs: Deck, r: MarsReport, o: Sheet, n: number, total: number, logo?: string | null): void {
  const s = prs.addSlide();
  s.background = { color: "FFFFFF" };
  s.addText(`${o.label}  ·  ${r.subject}`, { x: MARGIN, y: 0.25, w: W - 2 * MARGIN - 2, h: 0.3, margin: 0, fontFace: FONT, fontSize: 11, color: GREY });
  pageNumber(s, n, total);
  logoAt(s, logo);
  s.addShape("line", { x: MARGIN, y: 0.6, w: W - 2 * MARGIN, h: 0, line: { color: LINE, width: 0.75 } });
  s.addText(o.cont ? `${o.title} ${labels(r)("(ต่อ)")}` : o.title, { x: MARGIN, y: 0.7, w: W - 2 * MARGIN, h: 0.6, margin: 0, fontFace: FONT, fontSize: 24, bold: true, color: NAVY, valign: "middle" });
  o.draw(s);
}

const pageNumber = (s: Page, n: number, total: number) =>
  s.addText(`${n} / ${total}`, { x: W - MARGIN - LOGO - 1.65, y: 0.25, w: 1.5, h: 0.3, margin: 0, align: "right", fontFace: FONT, fontSize: 11, color: GREY });

function pictures(s: Page, shots: Shot[], box: Box, alt: string) {
  placeRow(shots, box, 0.25, MOST).forEach((at, i) => s.addImage({ data: shots[i].dataUrl, ...at, altText: alt }));
}

interface Words { headline: string; lines: string[]; watch: string[] }

/** Inches a text needs. Google Slides does not shrink text to its box, so the size has to be right in the file. */
export const textHeight = (text: string, size: number, width: number): number => (textLines(text, size / 72, width) * size * 1.4) / 72;

function wordsHeight(t: Words, size: number, width: number, watchTitle: string): number {
  const inner = width - 0.2;
  return (t.headline ? textHeight(t.headline, size + 3, width) + 0.09 : 0)
    + [...t.lines, ...t.watch].reduce((n, l) => n + textHeight(l, size, inner) + 0.06, 0)
    + (t.watch.length ? textHeight(watchTitle, size, width) + 0.09 : 0);
}

const sizeFor = (t: Words, from: number, box: { w: number; h: number }, watchTitle: string) => {
  let size = from;
  while (size > 9 && wordsHeight(t, size, box.w, watchTitle) > box.h) size -= 0.5;
  return size;
};

function writeUp(s: Page, tr: Tr, t: Words, box: Box, from: number) {
  const watchTitle = tr("สิ่งที่ต้องติดตาม");
  const size = sizeFor(t, from, box, watchTitle);
  const dot = { indent: 11 };
  const runs: { text: string; options: Record<string, unknown> }[] = [];
  if (t.headline) runs.push({ text: t.headline, options: { bold: true, fontSize: size + 3, color: NAVY, breakLine: true, paraSpaceAfter: 6 } });
  t.lines.forEach((l) => runs.push({ text: l, options: { fontSize: size, color: "334155", bullet: t.lines.length > 1 && dot, breakLine: true, paraSpaceAfter: 4 } }));
  if (t.watch.length) {
    runs.push({ text: watchTitle, options: { bold: true, fontSize: size, color: NAVY, breakLine: true, paraSpaceBefore: 6 } });
    t.watch.forEach((w) => runs.push({ text: w, options: { fontSize: size, color: "334155", bullet: dot, breakLine: true } }));
  }
  if (runs.length) s.addText(runs as never, { ...box, margin: 0, fontFace: FONT, valign: "top" });
}

const FULL: Box = { x: MARGIN, y: 1.45, w: W - 2 * MARGIN, h: 5.4 };
const BESIDE: Box = { x: 4.6, y: 1.45, w: W - MARGIN - 4.6, h: 5.4 };

function blockSheets(r: MarsReport, slide: Extract<Slide, { kind: "block" }>, shots: Shots): Sheet[] {
  const label = SOURCES[slide.source].label;
  const t = slide.text;
  const tr = labels(r);
  const title = tr(slide.block.title);
  const alt = `${label} ${title}`;
  const written = !!t && (t.headline !== "" || t.lines.length > 0 || t.watch.length > 0);
  const cards = shots[slide.block.id] ?? [];
  const notes = slide.notes.map((n) => `${tr("หมายเหตุ")}: ${sentence(r, n)}`).join("\n");
  const note = (s: Page) => { if (notes) s.addText(notes, { x: MARGIN, y: 6.95, w: W - 2 * MARGIN, h: 0.4, margin: 0, fontFace: FONT, fontSize: 9, color: GREY, valign: "top" }); };

  // With a write-up the first picture shares its slide with the text; what follows has the slide to itself
  const [first, ...rest] = cards;
  const pages = pairs(written ? rest : cards).map((row) => (s: Page) => pictures(s, row, FULL, alt));
  if (written) {
    const strip = Math.min(2.2, Math.max(0.8, wordsHeight(t!, 12, FULL.w, tr("สิ่งที่ต้องติดตาม"))));
    const below: Box = { ...FULL, y: FULL.y + strip + 0.15, h: FULL.h - strip - 0.15 };
    pages.unshift((s) => {
      if (!first) return writeUp(s, tr, t!, FULL, 16);
      const beside = isBeside(first, BESIDE, below);
      writeUp(s, tr, t!, beside ? { ...FULL, w: BESIDE.x - 0.3 - MARGIN } : { ...FULL, h: strip }, beside ? 14 : 12);
      pictures(s, [first], beside ? BESIDE : below, alt);
    });
  }
  // The card could not be drawn and there is nothing to say: the notes still are
  if (!pages.length) pages.push(() => undefined);
  return pages.map((draw, i) => ({ label, title, cont: i > 0, draw: (s) => { draw(s); if (i === 0) note(s); } }));
}

/** `logo` is a data URL of the MarsOS logo, put in the top-right corner of every slide */
export async function buildReportPptx(r: MarsReport, shots: Shots, logo?: string | null): Promise<Blob> {
  const mod = await import("pptxgenjs");
  const Pptx = (mod as unknown as { default?: typeof PptxGenJS }).default ?? (mod as unknown as typeof PptxGenJS);
  const prs = new Pptx();
  prs.defineLayout({ name: "REPORT", width: W, height: H });
  prs.layout = "REPORT";
  prs.title = reportTitle(r);
  prs.author = "MarsOS";

  const tr = labels(r);
  const sheets: Sheet[] = [];

  // Cover
  const cover = prs.addSlide();
  cover.background = { color: "FFFFFF" };
  cover.addShape("rect", { x: 0, y: 0, w: 0.25, h: H, fill: { color: BLUE }, line: { color: BLUE, width: 0 } });
  logoAt(cover, logo, 0.8, 0.7);
  cover.addText(r.subject, { x: 1, y: 2.0, w: W - 2, h: 0.5, fontFace: FONT, fontSize: 18, bold: true, color: BLUE });
  cover.addText(reportTitle(r), { x: 1, y: 2.5, w: W - 2, h: 1.6, fontFace: FONT, fontSize: 34, bold: true, color: NAVY, valign: "top", fit: "shrink" });
  cover.addText(`${tr("ช่วงเวลา")}: ${periodLabel(r)}\n${tr("เทียบกับ")}: ${compareLabel(r)}\n${tr("สร้างเมื่อ")}: ${createdLabel(r)}`, { x: 1, y: 4.4, w: W - 2, h: 1.3, fontFace: FONT, fontSize: 14, color: GREY, valign: "top", paraSpaceAfter: 4 });

  for (const slide of buildSlides(r).slice(1)) {
    if (slide.kind === "summary") {
      const box = { w: W - 2 * MARGIN - 1, h: 5.4 };
      const fontSize = sizeFor({ headline: "", lines: slide.paragraphs, watch: [] }, 18, box, "");
      sheets.push({ label: tr("สรุป"), title: tr("บทสรุปผู้บริหาร"), draw: (s) => s.addText(slide.paragraphs.map((p) => ({ text: p, options: { breakLine: true, paraSpaceAfter: 10 } })) as never, { x: MARGIN, y: 1.5, ...box, margin: 0, fontFace: FONT, fontSize, color: "334155", valign: "top" }) });
    } else if (slide.kind === "highlights") {
      spread(slide.items, HIGHLIGHTS_PER_SLIDE).forEach((group, page) => sheets.push({ label: tr("สรุป"), title: tr("ประเด็นสำคัญ"), cont: page > 0, draw: (s) => {
        const across = group.length === 2 || group.length === 4 ? 2 : 3;
        const cw = (W - 2 * MARGIN - 0.2 * (across - 1)) / across;
        group.forEach((h, i) => {
          const tone = TONE[h.tone];
          const x = MARGIN + (i % across) * (cw + 0.2);
          const y = 1.5 + Math.floor(i / across) * 2.75;
          s.addShape("roundRect", { x, y, w: cw, h: 2.55, fill: { color: tone.fill }, line: { color: tone.line, width: 1 }, rectRadius: 0.12 });
          const size = sizeFor({ headline: tone.mark + h.title, lines: [h.detail], watch: [] }, 13, { w: cw - 0.4, h: 2.25 }, "");
          s.addText([
            { text: `${tone.mark}${h.title}`, options: { bold: true, fontSize: size + 2, color: NAVY, breakLine: true, paraSpaceAfter: 6 } },
            { text: h.detail, options: { fontSize: size, color: "334155" } },
          ] as never, { x: x + 0.2, y: y + 0.15, w: cw - 0.4, h: 2.25, margin: 0, fontFace: FONT, valign: "top" });
        });
      } }));
    } else if (slide.kind === "block") {
      sheets.push(...blockSheets(r, slide, shots));
    } else if (slide.kind === "outside") {
      // Not from MarsOS: each point carries the link it was read from
      spread(slide.items, OUTSIDE_PER_SLIDE).forEach((group, page) => sheets.push({ label: tr("ข้อมูลภายนอก"), title: tr("ข้อมูลภายนอกที่เกี่ยวข้อง"), cont: page > 0, draw: (s) => {
        s.addText(tr(OUTSIDE_NOTICE), { x: MARGIN, y: 1.35, w: W - 2 * MARGIN, h: 0.35, margin: 0, fontFace: FONT, fontSize: 11, color: GREY });
        s.addText(group.flatMap((o) => [
          { text: o.title, options: { bold: true, fontSize: 15, color: NAVY, breakLine: true } },
          { text: o.detail, options: { fontSize: 13, color: "334155", breakLine: true } },
          { text: o.site || o.url, options: { fontSize: 11, color: BLUE, hyperlink: { url: o.url }, breakLine: true, paraSpaceAfter: 12 } },
        ]) as never, { x: MARGIN, y: 1.8, w: W - 2 * MARGIN, h: 5.1, margin: 0, fontFace: FONT, valign: "top", fit: "shrink" });
      } }));
    } else if (slide.kind === "actions") {
      spread(slide.items, ACTIONS_PER_SLIDE).forEach((group, page) => sheets.push({ label: tr("สรุป"), title: tr("สิ่งที่ควรทำต่อ"), cont: page > 0, draw: (s) => {
        const head = ["ความสำคัญ", "สิ่งที่ต้องทำ", "เหตุผล", "ข้อมูลจาก"].map((thai) => ({ text: tr(thai), options: { bold: true, fill: { color: "F1F5F9" }, color: NAVY } }));
        const rows = group.map((x) => [priorityLabel(r, x.priority), x.title, x.reason, sourceLabel(x.source)].map((text, i) => ({ text, options: { bold: i === 1, color: i === 1 ? NAVY : "334155" } })));
        s.addTable([head, ...rows] as never, { x: MARGIN, y: 1.5, w: W - 2 * MARGIN, colW: [1.3, 3.6, 5.6, 1.83], fontFace: FONT, fontSize: 12, border: { type: "solid", color: LINE, pt: 0.5 }, valign: "top", margin: 0.08 });
      } }));
    }
  }

  const total = sheets.length + 2;
  pageNumber(cover, 1, total);
  sheets.forEach((x, i) => frame(prs, r, x, i + 2, total, logo));

  const warning = unverifiedLine(r);
  const last = prs.addSlide();
  last.background = { color: "FFFFFF" };
  logoAt(last, logo);
  last.addText(`${warning ? `${warning}\n\n` : ""}${originLine(r)}`, { x: MARGIN, y: 2.5, w: W - 2 * MARGIN, h: 2.5, fontFace: FONT, fontSize: 12, color: warning ? "B45309" : GREY, valign: "top" });

  pageNumber(last, total, total);

  const out = await prs.write({ outputType: "blob" });
  return out as Blob;
}
