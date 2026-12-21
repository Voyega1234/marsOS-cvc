/**
 * Mars Report as a slide file (also what Google Slides is made from): one slide per card of the screen. The write-up is
 * real text that can be edited, the module's own card is a picture, because Google Slides cannot draw the app's screens.
 */
import type PptxGenJS from "pptxgenjs";
import { SOURCES } from "../sources";
import { buildSlides, type Slide } from "../slides";
import { OUTSIDE_NOTICE, compareLabel, createdLabel, labels, originLine, periodLabel, priorityLabel, reportTitle, sentence, sourceLabel, unverifiedLine, type Tr } from "../text";
import type { MarsReport } from "../types";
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

/** Height of one card picture in CSS px of the page: the tallest a card can be and still fill the picture area of a slide */
export const SLIDE_SHOT = 560;
const HIGHLIGHTS_PER_SLIDE = 6;
const ACTIONS_PER_SLIDE = 6;
const OUTSIDE_PER_SLIDE = 5;

const TONE = {
  good: { fill: "ECFDF5", line: "A7F3D0", mark: "▲ " },
  bad: { fill: "FEF2F2", line: "FECACA", mark: "▼ " },
  neutral: { fill: "F8FAFC", line: "E2E8F0", mark: "" },
} as const;

/** Largest size that fits the box with the same proportions */
export function fitBox(w: number, h: number, boxW: number, boxH: number): { w: number; h: number } {
  const k = Math.min(boxW / w, boxH / h);
  return { w: w * k, h: h * k };
}

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

type Deck = InstanceType<typeof PptxGenJS>;
type Page = ReturnType<Deck["addSlide"]>;

function frame(prs: Deck, r: MarsReport, o: { label: string; title: string; n: number; total: number; cont?: boolean }): Page {
  const s = prs.addSlide();
  s.background = { color: "FFFFFF" };
  s.addText(`${o.label}  ·  ${r.subject}`, { x: MARGIN, y: 0.25, w: W - 2 * MARGIN - 1.5, h: 0.3, fontFace: FONT, fontSize: 11, color: GREY });
  s.addText(`${o.n} / ${o.total}`, { x: W - MARGIN - 1.5, y: 0.25, w: 1.5, h: 0.3, align: "right", fontFace: FONT, fontSize: 11, color: GREY });
  s.addShape("line", { x: MARGIN, y: 0.6, w: W - 2 * MARGIN, h: 0, line: { color: LINE, width: 0.75 } });
  s.addText(o.cont ? `${o.title} ${labels(r)("(ต่อ)")}` : o.title, { x: MARGIN, y: 0.7, w: W - 2 * MARGIN, h: 0.6, fontFace: FONT, fontSize: 24, bold: true, color: NAVY, valign: "middle" });
  return s;
}

function picture(s: Page, shot: Shot, box: { x: number; y: number; w: number; h: number }, alt: string) {
  const size = fitBox(shot.width, shot.height, box.w, box.h);
  s.addImage({ data: shot.dataUrl, x: box.x, y: box.y, w: size.w, h: size.h, altText: alt });
}

function writeUp(s: Page, tr: Tr, t: { headline: string; lines: string[]; watch: string[] }, box: { x: number; y: number; w: number; h: number }, compact: boolean) {
  const size = compact ? 12 : 14;
  const runs: { text: string; options: Record<string, unknown> }[] = [];
  if (t.headline) runs.push({ text: t.headline, options: { bold: true, fontSize: compact ? 15 : 17, color: NAVY, breakLine: true, paraSpaceAfter: 6 } });
  t.lines.forEach((l) => runs.push({ text: l, options: { fontSize: size, color: "334155", bullet: t.lines.length > 1, breakLine: true, paraSpaceAfter: 4 } }));
  if (t.watch.length) {
    runs.push({ text: tr("สิ่งที่ต้องติดตาม"), options: { bold: true, fontSize: size, color: NAVY, breakLine: true, paraSpaceBefore: 6 } });
    t.watch.forEach((w) => runs.push({ text: w, options: { fontSize: size, color: "334155", bullet: true, breakLine: true } }));
  }
  if (runs.length) s.addText(runs as never, { ...box, fontFace: FONT, valign: "top", fit: "shrink" });
}

function blockSlides(prs: Deck, r: MarsReport, slide: Extract<Slide, { kind: "block" }>, total: number, shots: Shots) {
  const label = SOURCES[slide.source].label;
  const t = slide.text;
  const tr = labels(r);
  const title = tr(slide.block.title);
  const written = !!t && (t.headline !== "" || t.lines.length > 0 || t.watch.length > 0);
  const side = written && slide.block.layout === "side";
  const cards = shots[slide.block.id] ?? [];
  const alt = `${label} ${title}`;
  const notes = slide.notes.map((n) => `${tr("หมายเหตุ")}: ${sentence(r, n)}`).join("\n");

  // A slide with no picture (the card could not be drawn) still carries its write-up
  const parts: (Shot | null)[] = cards.length ? cards : [null];
  parts.forEach((shot, i) => {
    const s = frame(prs, r, { label, title, n: slide.n, total, cont: i > 0 });
    const first = i === 0;
    if (side && first) {
      writeUp(s, tr, t!, { x: MARGIN, y: 1.5, w: 4.3, h: 5.2 }, false);
      if (shot) picture(s, shot, { x: 5.1, y: 1.5, w: W - MARGIN - 5.1, h: 5.4 }, alt);
    } else if (written && first) {
      writeUp(s, tr, t!, { x: MARGIN, y: 1.4, w: W - 2 * MARGIN, h: 1.5 }, true);
      if (shot) picture(s, shot, { x: MARGIN, y: 3.0, w: W - 2 * MARGIN, h: 3.9 }, alt);
    } else if (shot) {
      picture(s, shot, { x: MARGIN, y: 1.45, w: W - 2 * MARGIN, h: 5.4 }, alt);
    }
    if (first && notes) s.addText(notes, { x: MARGIN, y: 6.95, w: W - 2 * MARGIN, h: 0.4, fontFace: FONT, fontSize: 9, color: GREY, valign: "top" });
  });
}

export async function buildReportPptx(r: MarsReport, shots: Shots): Promise<Blob> {
  const mod = await import("pptxgenjs");
  const Pptx = (mod as unknown as { default?: typeof PptxGenJS }).default ?? (mod as unknown as typeof PptxGenJS);
  const prs = new Pptx();
  prs.defineLayout({ name: "REPORT", width: W, height: H });
  prs.layout = "REPORT";
  prs.title = reportTitle(r);
  prs.author = "MarsOS";

  const slides = buildSlides(r);
  const total = slides.length;
  const tr = labels(r);

  // Cover
  const cover = prs.addSlide();
  cover.background = { color: "FFFFFF" };
  cover.addShape("rect", { x: 0, y: 0, w: 0.25, h: H, fill: { color: BLUE }, line: { color: BLUE, width: 0 } });
  cover.addText(r.subject, { x: 1, y: 2.0, w: W - 2, h: 0.5, fontFace: FONT, fontSize: 18, bold: true, color: BLUE });
  cover.addText(reportTitle(r), { x: 1, y: 2.5, w: W - 2, h: 1.6, fontFace: FONT, fontSize: 34, bold: true, color: NAVY, valign: "top", fit: "shrink" });
  cover.addText(`${tr("ช่วงเวลา")}: ${periodLabel(r)}\n${tr("เทียบกับ")}: ${compareLabel(r)}\n${tr("สร้างเมื่อ")}: ${createdLabel(r)}`, { x: 1, y: 4.4, w: W - 2, h: 1.3, fontFace: FONT, fontSize: 14, color: GREY, valign: "top", paraSpaceAfter: 4 });
  cover.addText(`1 / ${total}`, { x: W - MARGIN - 1.5, y: 0.25, w: 1.5, h: 0.3, align: "right", fontFace: FONT, fontSize: 11, color: GREY });

  for (const slide of slides.slice(1)) {
    if (slide.kind === "summary") {
      const s = frame(prs, r, { label: tr("สรุป"), title: tr("บทสรุปผู้บริหาร"), n: slide.n, total });
      s.addText(slide.paragraphs.map((p) => ({ text: p, options: { breakLine: true, paraSpaceAfter: 10 } })) as never, { x: MARGIN, y: 1.5, w: W - 2 * MARGIN - 1, h: 5.4, fontFace: FONT, fontSize: 16, color: "334155", valign: "top", fit: "shrink" });
    } else if (slide.kind === "highlights") {
      chunk(slide.items, HIGHLIGHTS_PER_SLIDE).forEach((group, page) => {
        const s = frame(prs, r, { label: tr("สรุป"), title: tr("ประเด็นสำคัญ"), n: slide.n, total, cont: page > 0 });
        const cw = (W - 2 * MARGIN - 0.4) / 3;
        group.forEach((h, i) => {
          const tone = TONE[h.tone];
          const x = MARGIN + (i % 3) * (cw + 0.2);
          const y = 1.5 + Math.floor(i / 3) * 2.75;
          s.addShape("roundRect", { x, y, w: cw, h: 2.55, fill: { color: tone.fill }, line: { color: tone.line, width: 1 }, rectRadius: 0.12 });
          s.addText([
            { text: `${tone.mark}${h.title}`, options: { bold: true, fontSize: 14, color: NAVY, breakLine: true, paraSpaceAfter: 6 } },
            { text: h.detail, options: { fontSize: 12, color: "334155" } },
          ] as never, { x: x + 0.15, y: y + 0.1, w: cw - 0.3, h: 2.35, fontFace: FONT, valign: "top", fit: "shrink" });
        });
      });
    } else if (slide.kind === "block") {
      blockSlides(prs, r, slide, total, shots);
    } else if (slide.kind === "outside") {
      // Not from MarsOS: each point carries the link it was read from
      chunk(slide.items, OUTSIDE_PER_SLIDE).forEach((group, page) => {
        const s = frame(prs, r, { label: tr("ข้อมูลภายนอก"), title: tr("ข้อมูลภายนอกที่เกี่ยวข้อง"), n: slide.n, total, cont: page > 0 });
        s.addText(tr(OUTSIDE_NOTICE), { x: MARGIN, y: 1.35, w: W - 2 * MARGIN, h: 0.35, fontFace: FONT, fontSize: 11, color: GREY });
        s.addText(group.flatMap((o) => [
          { text: o.title, options: { bold: true, fontSize: 15, color: NAVY, breakLine: true } },
          { text: o.detail, options: { fontSize: 13, color: "334155", breakLine: true } },
          { text: o.site || o.url, options: { fontSize: 11, color: BLUE, hyperlink: { url: o.url }, breakLine: true, paraSpaceAfter: 12 } },
        ]) as never, { x: MARGIN, y: 1.8, w: W - 2 * MARGIN, h: 5.1, fontFace: FONT, valign: "top", fit: "shrink" });
      });
    } else if (slide.kind === "actions") {
      chunk(slide.items, ACTIONS_PER_SLIDE).forEach((group, page) => {
        const s = frame(prs, r, { label: tr("สรุป"), title: tr("สิ่งที่ควรทำต่อ"), n: slide.n, total, cont: page > 0 });
        const head = ["ความสำคัญ", "สิ่งที่ต้องทำ", "เหตุผล", "ข้อมูลจาก"].map((thai) => ({ text: tr(thai), options: { bold: true, fill: { color: "F1F5F9" }, color: NAVY } }));
        const rows = group.map((x) => [priorityLabel(r, x.priority), x.title, x.reason, sourceLabel(x.source)].map((text, i) => ({ text, options: { bold: i === 1, color: i === 1 ? NAVY : "334155" } })));
        s.addTable([head, ...rows] as never, { x: MARGIN, y: 1.5, w: W - 2 * MARGIN, colW: [1.3, 3.6, 5.6, 1.83], fontFace: FONT, fontSize: 12, border: { type: "solid", color: LINE, pt: 0.5 }, valign: "top", margin: 0.08 });
      });
    }
  }

  const warning = unverifiedLine(r);
  const last = prs.addSlide();
  last.background = { color: "FFFFFF" };
  last.addText(`${warning ? `${warning}\n\n` : ""}${originLine(r)}`, { x: MARGIN, y: 2.5, w: W - 2 * MARGIN, h: 2.5, fontFace: FONT, fontSize: 12, color: warning ? "B45309" : GREY, valign: "top" });

  const out = await prs.write({ outputType: "blob" });
  return out as Blob;
}
