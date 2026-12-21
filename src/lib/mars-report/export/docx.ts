/** Mars Report as a Word file (also what Google Docs is made from): the app's own screens as pictures, text and tables editable. */
import {
  AlignmentType, BorderStyle, Document, Footer, HeadingLevel, ImageRun, LevelFormat, Packer, PageNumber, PageOrientation,
  Paragraph, ShadingType, Table, TableCell, TableRow, TextRun, VerticalAlign, WidthType,
} from "docx";
import { SOURCES } from "../sources";
import { buildSlides } from "../slides";
import { PRIORITY_LABEL, createdLabel, originLine, reportTitle, sourceLabel, unverifiedLine } from "../text";
import type { DataTable, MarsReport } from "../types";
import type { Shot, Shots } from "./snapshot";

const FONT = "Sarabun";
const NAVY = "1E293B";
const GREY = "64748B";
const LINE = "CBD5E1";
const PAGE_WIDTH = 16838 - 2 * 720; // twips inside the margins, A4 landscape
const IMAGE_WIDTH = Math.floor(PAGE_WIDTH / 15); // px at 96 dpi
const IMAGE_HEIGHT = 660;
const IMAGE_HEIGHT_WITH_TEXT = 440; // the write-up takes the top of the page
const TABLE_ROWS = 50;
const TONE = { good: "▲ ", bad: "▼ ", neutral: "" } as const;

/** Height of one picture, in CSS px of the page, that still fits on one sheet of paper */
export const DOC_SLICE = 710;

const line = { style: BorderStyle.SINGLE, size: 4, color: LINE };
const borders = { top: line, bottom: line, left: line, right: line };

const text = (t: string, o: { bold?: boolean; color?: string; size?: number } = {}) =>
  new TextRun({ text: t, bold: o.bold, color: o.color, size: o.size, sizeComplexScript: o.size, boldComplexScript: o.bold });
const para = (t: string, o: { bold?: boolean; color?: string; size?: number; after?: number } = {}) =>
  new Paragraph({ spacing: { after: o.after ?? 120, line: 324 }, children: [text(t, o)] });
const heading = (t: string, level: 1 | 2 | 3, pageBreakBefore = false) =>
  new Paragraph({ heading: [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3][level - 1], pageBreakBefore, children: [new TextRun({ text: t })] });
const bullet = (t: string) => new Paragraph({ numbering: { reference: "dot", level: 0 }, spacing: { after: 60, line: 312 }, children: [text(t)] });

function picture(s: Shot, name: string, maxHeight: number): Paragraph {
  const k = Math.min(IMAGE_WIDTH / s.width, maxHeight / s.height);
  return new Paragraph({
    alignment: AlignmentType.CENTER,
    spacing: { after: 80 },
    children: [new ImageRun({ type: "png", data: s.data, transformation: { width: Math.round(s.width * k), height: Math.round(s.height * k) }, altText: { name, title: name, description: name } })],
  });
}

function table(columns: string[], rows: (string | number | null)[][], widths?: number[]): Table {
  const weights = widths ?? columns.map((c, i) => Math.min(40, Math.max(8, c.length, ...rows.slice(0, 30).map((r) => String(r[i] ?? "").length))));
  const sum = weights.reduce((a, b) => a + b, 0);
  const sizes = weights.map((w) => Math.floor((w / sum) * PAGE_WIDTH));
  const cell = (v: string | number | null, i: number, head: boolean) =>
    new TableCell({
      width: { size: sizes[i], type: WidthType.DXA },
      borders,
      verticalAlign: head ? VerticalAlign.CENTER : VerticalAlign.TOP,
      margins: { top: 60, bottom: 60, left: 100, right: 100 },
      shading: head ? { type: ShadingType.CLEAR, fill: "F1F5F9", color: "auto" } : undefined,
      children: [new Paragraph({
        alignment: rows.some((r) => typeof r[i] === "number") ? AlignmentType.RIGHT : AlignmentType.LEFT,
        children: [text(typeof v === "number" ? v.toLocaleString("en-US", { maximumFractionDigits: 2 }) : v ?? "—", { bold: head, size: 18 })],
      })],
    });
  return new Table({
    width: { size: sizes.reduce((a, b) => a + b, 0), type: WidthType.DXA },
    columnWidths: sizes,
    rows: [
      new TableRow({ tableHeader: true, children: columns.map((c, i) => cell(c, i, true)) }),
      ...rows.map((r) => new TableRow({ cantSplit: true, children: columns.map((_, i) => cell(r[i] ?? null, i, false)) })),
    ],
  });
}

function appendix(t: DataTable): (Paragraph | Table)[] {
  const rows = t.rows.slice(0, TABLE_ROWS);
  const more = t.rows.length > rows.length ? `แสดง ${rows.length} จาก ${t.rows.length.toLocaleString("en-US")} แถว ครบทุกแถวในไฟล์ Google Sheet` : "";
  return [heading(t.title, 3), table(t.columns, rows), para(more, { color: GREY, size: 18, after: 200 })];
}

export async function buildReportDocx(r: MarsReport, shots: Shots): Promise<Blob> {
  const a = r.analysis;
  const out: (Paragraph | Table)[] = [
    para(r.subject, { color: "2563EB", bold: true, after: 40 }),
    heading(reportTitle(r), 1),
    table(["ช่วงเวลา", "เทียบกับ", "สร้างเมื่อ"], [[r.period.label, r.period.compareLabel, createdLabel(r)]], [1, 1, 1]),
    para("", { after: 60 }),
  ];
  // One slide of the screen = one page: its own write-up, then the module's card as a picture
  for (const slide of buildSlides(r).slice(1)) {
    if (slide.kind === "summary") out.push(heading("บทสรุปผู้บริหาร", 2, true), ...slide.paragraphs.map((p) => para(p)));
    else if (slide.kind === "highlights") {
      out.push(heading("ประเด็นสำคัญ", 2, true));
      for (const h of slide.items) out.push(para(`${TONE[h.tone]}${h.title}`, { bold: true, color: h.tone === "good" ? "047857" : h.tone === "bad" ? "B91C1C" : NAVY, after: 20 }), para(h.detail));
    } else if (slide.kind === "block") {
      const label = SOURCES[slide.source].label;
      const t = slide.text;
      const written = !!t && (t.headline !== "" || t.lines.length > 0 || t.watch.length > 0);
      out.push(heading(`${label}: ${slide.block.title}`, 2, true));
      out.push(para(`${slide.result.target.name}  ·  ${slide.n}`, { color: GREY, size: 18, after: 80 }));
      if (t?.headline) out.push(para(t.headline, { bold: true, color: NAVY }));
      if (t) t.lines.length === 1 ? out.push(para(t.lines[0])) : t.lines.forEach((l) => out.push(bullet(l)));
      if (t?.watch.length) out.push(para("สิ่งที่ต้องติดตาม", { bold: true, color: NAVY, after: 60 }), ...t.watch.map(bullet));
      (shots[slide.block.id] ?? []).forEach((s) => out.push(picture(s, `${label} ${slide.block.title}`, written ? IMAGE_HEIGHT_WITH_TEXT : IMAGE_HEIGHT)));
      slide.notes.forEach((n) => out.push(para(`หมายเหตุ: ${n}`, { color: GREY, size: 18, after: 40 })));
    } else if (slide.kind === "actions") {
      out.push(heading("สิ่งที่ควรทำต่อ", 2, true), table(["ความสำคัญ", "สิ่งที่ต้องทำ", "เหตุผล", "ข้อมูลจาก"], slide.items.map((x) => [PRIORITY_LABEL[x.priority], x.title, x.reason, sourceLabel(x.source)]), [10, 34, 60, 16]), para(""));
    }
  }
  if (unverifiedLine(r)) out.push(para(unverifiedLine(r), { color: "B45309" }));
  const tables = r.results.flatMap((x) => x.tables.filter((t) => t.rows.length > 0));
  if (tables.length) {
    out.push(heading("ภาคผนวก: ตารางข้อมูล", 2, true));
    tables.forEach((t) => out.push(...appendix(t)));
  }
  out.push(para(originLine(r), { color: GREY, size: 18 }));

  const style = (id: string, name: string, size: number, before: number) => ({
    id, name, basedOn: "Normal", next: "Normal", quickFormat: true,
    run: { font: FONT, bold: true, boldComplexScript: true, size, sizeComplexScript: size, color: NAVY },
    paragraph: { spacing: { before, after: 140 }, keepNext: true },
  });
  return Packer.toBlob(new Document({
    creator: "MarsOS",
    title: reportTitle(r),
    numbering: { config: [{ reference: "dot", levels: [{ level: 0, format: LevelFormat.BULLET, text: "•", alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 480, hanging: 240 } } } }] }] },
    styles: {
      default: { document: { run: { font: FONT, size: 22, sizeComplexScript: 22 } } },
      paragraphStyles: [style("Heading1", "Heading 1", 44, 0), style("Heading2", "Heading 2", 30, 320), style("Heading3", "Heading 3", 24, 240)],
    },
    sections: [{
      properties: { page: { size: { width: 11906, height: 16838, orientation: PageOrientation.LANDSCAPE }, margin: { top: 720, bottom: 720, left: 720, right: 720, header: 360, footer: 360 } } },
      footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [new TextRun({ children: [PageNumber.CURRENT, " / ", PageNumber.TOTAL_PAGES], size: 16, color: GREY })] })] }) },
      children: out,
    }],
  }));
}
