/** Mars Report as a spreadsheet: first tab = the report with the app's own screens, then one tab per table with every row. */
import type { Workbook, Worksheet } from "exceljs";
import { SOURCES } from "../sources";
import { buildSlides } from "../slides";
import { OUTSIDE_NOTICE, compareLabel, createdLabel, labels, originLine, periodLabel, priorityLabel, reportTitle, sentence, sourceLabel, tableIn, unverifiedLine } from "../text";
import type { MarsReport } from "../types";
import type { Shots } from "./snapshot";

const WIDTHS = [14, 46, 70, 22]; // characters, columns A to D of the report tab
const CHARS = WIDTHS.reduce((a, b) => a + b, 0);
const IMAGE_WIDTH = 1060; // px, the four columns together
const ROW = 20; // px, height of an empty row
const NAVY = "FF1E293B";
const GREY = "FF64748B";
const FONT = "Sarabun";

/** Height of one picture in CSS px: small enough to keep every picture under the size Google Sheets accepts */
export const SHEET_SLICE = 830;

const clean = (s: string) => s.replace(/[[\]*?:/\\']/g, " ").replace(/\s+/g, " ").trim();

/** Valid and unique tab name: 31 characters, without the signs that Excel refuses. Too long: the source goes first, then the end of the site name, so the word that tells two tables apart stays. */
export function tabName(name: string, used: Set<string>): string {
  let base = clean(name) || "ข้อมูล";
  if (base.length > 31) base = clean(name.slice(name.indexOf(": ") + 1)) || base;
  if (base.length > 31) {
    const last = base.slice(base.lastIndexOf(" ") + 1);
    if (last.length < 16) base = `${base.slice(0, 30 - last.length).trim()} ${last}`;
  }
  for (let n = 1; ; n++) {
    const end = n === 1 ? "" : ` ${n}`;
    const out = base.slice(0, 31 - end.length).trim() + end;
    if (!used.has(out.toLowerCase())) {
      used.add(out.toLowerCase());
      return out;
    }
  }
}

/** Thai vowels and tone marks above and below take no width */
const width = (s: string) => s.replace(/[ัิ-ฺ็-๎]/g, "").length;
const lines = (s: string, chars: number) => s.split("\n").reduce((n, l) => n + Math.max(1, Math.ceil(width(l) / chars)), 0);

/** The MarsOS logo, px. It has a row of its own at the top, so it covers no text. */
const LOGO_PX = 40;

function reportTab(wb: Workbook, ws: Worksheet, r: MarsReport, shots: Shots, logo?: string | null) {
  ws.columns = WIDTHS.map((w) => ({ width: w }));
  let y = 1;
  if (logo) {
    ws.getRow(1).height = LOGO_PX * 0.75 + 8; // points
    // top-right: the right edge of column D, less the logo (a column is about 7 px a character)
    const lastCol = WIDTHS[WIDTHS.length - 1] * 7 + 5;
    ws.addImage(wb.addImage({ base64: logo, extension: "png" }), { tl: { col: WIDTHS.length - 1 + (lastCol - LOGO_PX) / lastCol, row: 0.1 }, ext: { width: LOGO_PX, height: LOGO_PX }, editAs: "oneCell" });
    y = 2;
  }
  const put = (t: string, o: { size?: number; bold?: boolean; color?: string } = {}) => {
    const size = o.size ?? 11;
    ws.mergeCells(y, 1, y, 4);
    const c = ws.getCell(y, 1);
    c.value = t;
    c.font = { name: FONT, size, bold: o.bold, color: { argb: o.color ?? "FF334155" } };
    c.alignment = { wrapText: true, vertical: "top" };
    ws.getRow(y).height = Math.min(400, lines(t, (CHARS * 11 * 0.95) / size) * size * 1.7 + 3);
    y++;
  };
  const gap = () => { y++; };
  const title = (t: string) => { gap(); put(t, { size: 15, bold: true, color: NAVY }); };
  const tr = labels(r);
  const a = r.analysis;

  put(r.subject, { bold: true, color: "FF2563EB" });
  put(reportTitle(r), { size: 20, bold: true, color: NAVY });
  put(`${tr("ช่วงเวลา")}: ${periodLabel(r)}   ${tr("เทียบกับ")}: ${compareLabel(r)}   ${tr("สร้างเมื่อ")}: ${createdLabel(r)}`, { color: GREY });
  for (const slide of buildSlides(r).slice(1)) {
    if (slide.kind === "summary") { title(tr("บทสรุปผู้บริหาร")); slide.paragraphs.forEach((p) => put(p)); }
    else if (slide.kind === "highlights") {
      title(tr("ประเด็นสำคัญ"));
      slide.items.forEach((h) => {
        put(`${h.tone === "good" ? "▲ " : h.tone === "bad" ? "▼ " : ""}${h.title}`, { bold: true, color: h.tone === "good" ? "FF047857" : h.tone === "bad" ? "FFB91C1C" : NAVY });
        put(h.detail);
      });
    } else if (slide.kind === "block") {
      // One card = one block of the tab: its title, its own write-up, then the picture
      title(`${SOURCES[slide.source].label}: ${tr(slide.block.title)}  (${slide.result.target.name})`);
      const t = slide.text;
      if (t?.headline) put(t.headline, { bold: true, color: NAVY });
      t?.lines.forEach((p) => put(t.lines.length > 1 ? `• ${p}` : p));
      for (const s of shots[slide.block.id] ?? []) {
        const h = Math.round((s.height * IMAGE_WIDTH) / s.width);
        ws.addImage(wb.addImage({ base64: s.dataUrl, extension: "png" }), { tl: { col: 0, row: y - 1 }, ext: { width: IMAGE_WIDTH, height: h }, editAs: "oneCell" });
        const rows = Math.ceil(h / ROW) + 1;
        for (let i = 0; i < rows; i++) ws.getRow(y + i).height = ROW * 0.75;
        y += rows;
      }
      if (t?.watch.length) { put(tr("สิ่งที่ต้องติดตาม"), { bold: true, color: NAVY }); t.watch.forEach((w) => put(`• ${w}`)); }
      slide.notes.forEach((n) => put(`${tr("หมายเหตุ")}: ${sentence(r, n)}`, { size: 9, color: GREY }));
    } else if (slide.kind === "outside") {
      title(tr("ข้อมูลภายนอกที่เกี่ยวข้อง"));
      put(tr(OUTSIDE_NOTICE), { size: 9, color: GREY });
      slide.items.forEach((o) => {
        put(o.title, { bold: true, color: NAVY });
        put(o.detail);
        put(o.url, { size: 9, color: "FF2563EB" });
        ws.getCell(y - 1, 1).value = { text: o.url, hyperlink: o.url };
      });
    }
  }
  if (a?.actions.length) {
    title(tr("สิ่งที่ควรทำต่อ"));
    const row = (v: string[], head: boolean) => {
      v.forEach((t, i) => {
        const c = ws.getCell(y, i + 1);
        c.value = t;
        c.font = { name: FONT, size: 11, bold: head, color: { argb: NAVY } };
        c.alignment = { wrapText: true, vertical: "top" };
        c.border = { bottom: { style: "thin", color: { argb: "FFCBD5E1" } } };
        if (head) c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF1F5F9" } };
      });
      ws.getRow(y).height = Math.max(...v.map((t, i) => lines(t, WIDTHS[i] * 0.95))) * 18.7 + 3;
      y++;
    };
    row(["ความสำคัญ", "สิ่งที่ต้องทำ", "เหตุผล", "ข้อมูลจาก"].map(tr), true);
    a.actions.forEach((x) => row([priorityLabel(r, x.priority), x.title, x.reason, sourceLabel(x.source)], false));
  }
  gap();
  if (unverifiedLine(r)) put(unverifiedLine(r), { color: "FFB45309" });
  put(originLine(r), { size: 9, color: GREY });
}

/** `logo` is a data URL of the MarsOS logo, put in the top-right corner of the report tab */
export async function buildReportXlsx(r: MarsReport, shots: Shots, logo?: string | null): Promise<Blob> {
  const mod = await import("exceljs");
  const ExcelJS = (mod as unknown as { default?: typeof mod }).default ?? mod;
  const wb = new ExcelJS.Workbook();
  wb.creator = "MarsOS";
  const used = new Set<string>();
  reportTab(wb, wb.addWorksheet(tabName(labels(r)("รายงาน"), used), { views: [{ showGridLines: false }], pageSetup: { orientation: "landscape", paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 } }), r, shots, logo);
  for (const x of r.results) {
    for (const raw of x.tables) {
      if (!raw.rows.length) continue;
      const t = tableIn(r, raw);
      const ws = wb.addWorksheet(tabName(t.title, used), { views: [{ state: "frozen", ySplit: 1 }] });
      ws.columns = t.columns.map((c, i) => ({ header: c, width: Math.min(60, Math.max(10, width(c) + 3, ...t.rows.slice(0, 100).map((row) => width(String(row[i] ?? "")) + 2))) }));
      t.rows.forEach((row) => ws.addRow(t.columns.map((_, i) => row[i] ?? null)));
      ws.eachRow((row) => { row.font = { name: FONT, size: 11 }; });
      const head = ws.getRow(1);
      head.font = { name: FONT, size: 11, bold: true, color: { argb: NAVY } };
      head.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF1F5F9" } };
      ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: t.columns.length } };
    }
  }
  const buffer = await wb.xlsx.writeBuffer();
  return new Blob([buffer as ArrayBuffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}
