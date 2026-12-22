/**
 * Mars Report: the downloads. Called straight from a click, with no `await` before it: the browser only allows
 * the Google permission window and the new tab during a click. The heavy builders load on demand.
 */
import { NEW_DOC_URL, NEW_SHEET_URL, NEW_SLIDES_URL, hasDriveToken, isDriveExportConfigured, openTab, sendFileToGoogle } from "@/lib/google-docs-export";
import { blockById } from "../blocks";
import { languageById } from "../language";
import type { OutputId } from "../skills";
import { labels, reportTitle } from "../text";
import type { MarsReport } from "../types";
import type { PdfPicture } from "./pdf";
import type { Shot, ShotOptions, Shots } from "./snapshot";

export type ExportKind = OutputId;
export interface ExportNotice { message: string; detail?: string; action?: { label: string; url: string } }

/** The charts load on demand: wait until every section is on the page */
async function ready(article: HTMLElement): Promise<void> {
  const end = Date.now() + 20_000;
  while (article.querySelector("[data-loading]")) {
    if (Date.now() > end) throw new Error("กราฟในรายงานยังโหลดไม่เสร็จ ลองใหม่อีกครั้ง");
    await new Promise((r) => setTimeout(r, 150));
  }
}

/** The MarsOS logo for the top-right corner of the files; null leaves it out */
const logoFile = () => import("./brand").then((m) => m.loadMarsLogo());

async function standalone(article: HTMLElement, r: MarsReport): Promise<string> {
  await ready(article);
  return (await import("./standalone")).buildReportHtml(article, reportTitle(r), languageById(r.language).id);
}

async function shots(article: HTMLElement, r: MarsReport, o: ShotOptions): Promise<Shots> {
  const [{ takeShots }, html] = await Promise.all([import("./snapshot"), standalone(article, r)]);
  return takeShots(html, o);
}

async function docxFile(article: HTMLElement, r: MarsReport): Promise<Blob> {
  const [{ DOC_SLICE, buildReportDocx }, logo] = await Promise.all([import("./docx"), logoFile()]);
  return buildReportDocx(r, await shots(article, r, { maxSlice: DOC_SLICE, scale: 2, white: true }), logo?.data);
}

async function xlsxFile(article: HTMLElement, r: MarsReport): Promise<Blob> {
  const [{ SHEET_SLICE, buildReportXlsx }, logo] = await Promise.all([import("./xlsx"), logoFile()]);
  return buildReportXlsx(r, await shots(article, r, { maxSlice: SHEET_SLICE, scale: 1.5, white: true }), logo?.dataUrl);
}

async function pptxFile(article: HTMLElement, r: MarsReport): Promise<Blob> {
  const [{ SLIDE_SHOT, buildReportPptx }, logo] = await Promise.all([import("./pptx"), logoFile()]);
  return buildReportPptx(r, await shots(article, r, { maxSlice: SLIDE_SHOT, scale: 2, white: true }), logo?.dataUrl);
}

const jpegOf = (s: Shot): PdfPicture => ({ jpeg: new Uint8Array(s.data), pixelWidth: s.pixelWidth!, pixelHeight: s.pixelHeight!, width: s.width, height: s.height });

/** The PDF has the frame of a printed report (cover, running head, page numbers); the cards on its pages are the ones of the screen. */
async function pdfFile(article: HTMLElement, r: MarsReport): Promise<Blob> {
  const [{ takeElements }, { PAGE_H, PAGE_W, buildPdf }, { PDF_SHOT, pagesMarkup }, { buildReportHtml }, logo] = await Promise.all([import("./snapshot"), import("./pdf"), import("./pages"), import("./standalone"), logoFile(), ready(article)]);
  const lang = languageById(r.language).id;
  const cards = await shots(article, r, { maxSlice: PDF_SHOT, scale: 2, white: true });
  const page = document.createElement("article");
  page.innerHTML = pagesMarkup(r, cards, logo?.dataUrl);
  const sheets = (await takeElements(await buildReportHtml(page, reportTitle(r), lang), "[data-page]", { maxSlice: Infinity, scale: 2, jpeg: true, pad: 0 })).flat();
  if (!sheets.length) throw new Error("สร้างไฟล์ PDF ไม่สำเร็จ ลองใหม่อีกครั้ง");
  const pages = sheets.map((s) => [{ picture: jpegOf(s), x: 0, y: 0, w: PAGE_W, h: PAGE_H }]);
  return new Blob([buildPdf(pages, reportTitle(r), lang) as BlobPart], { type: "application/pdf" });
}

async function imagesFile(article: HTMLElement, r: MarsReport): Promise<Blob> {
  const [{ takeElements }, { writeZip }, { buildSlides }, html] = await Promise.all([import("./snapshot"), import("@/lib/website-builder/zip-write"), import("../slides"), standalone(article, r)]);
  const slides = (await takeElements(html, "[data-slide]", { maxSlice: Infinity, scale: 2 })).flat();
  const deck = buildSlides(r);
  const files = slides.map((s, i) => {
    const d = deck[i];
    return { path: `${String(i + 1).padStart(2, "0")}-${d?.kind === "block" ? d.block.id.replace(".", "-") : d?.kind ?? "slide"}.png`, bytes: new Uint8Array(s.data) };
  });
  // The warning about unverified numbers must travel with the pictures
  if (r.analysis?.unverified.length) {
    const notes = (await takeElements(html, "[data-report-note]", { maxSlice: Infinity, scale: 2 })).flat();
    notes.forEach((s, i) => files.push({ path: `${String(slides.length + i + 1).padStart(2, "0")}-note.png`, bytes: new Uint8Array(s.data) }));
  }
  return new Blob([writeZip(files) as BlobPart], { type: "application/zip" });
}

async function posterFile(article: HTMLElement, r: MarsReport): Promise<Blob> {
  const [{ takeElements, takeShots }, { buildReportHtml }, { posterCharts, posterMarkup }, html, logo] = await Promise.all([import("./snapshot"), import("./standalone"), import("./poster"), standalone(article, r), logoFile()]);
  const cards = await takeShots(html, { maxSlice: Infinity, scale: 2 });
  const charts = posterCharts(r, Object.keys(cards)).map((id) => ({ dataUrl: cards[id][0].dataUrl, title: labels(r)(blockById(id)!.title), text: r.analysis?.sections[blockById(id)!.source]?.blocks?.[id] }));
  const page = document.createElement("article");
  page.innerHTML = posterMarkup(r, charts, logo?.dataUrl);
  const [shot] = (await takeElements(await buildReportHtml(page, reportTitle(r), languageById(r.language).id), "[data-poster]", { maxSlice: Infinity, scale: 2, pad: 0 })).flat();
  if (!shot) throw new Error("สร้างโปสเตอร์ไม่สำเร็จ");
  return new Blob([shot.data], { type: "image/png" });
}

async function save(blob: Blob, r: MarsReport, extension: string): Promise<void> {
  const { articleFileName, downloadBlob } = await import("@/lib/article-export");
  downloadBlob(blob, `${articleFileName(reportTitle(r))}.${extension}`);
}

/** `auto` = not called from a click: the browser would block a window, so the file is saved and the tab is left to a button. */
export async function exportReport(kind: ExportKind, article: HTMLElement, r: MarsReport, o: { auto?: boolean } = {}): Promise<ExportNotice> {
  if (kind === "html") {
    await save(new Blob([await standalone(article, r)], { type: "text/html;charset=utf-8" }), r, "html");
    return { message: "ดาวน์โหลดไฟล์ HTML แล้ว" };
  }
  if (kind === "pdf") {
    await save(await pdfFile(article, r), r, "pdf");
    return { message: "ดาวน์โหลดไฟล์ PDF แล้ว" };
  }
  if (kind === "images") {
    await save(await imagesFile(article, r), r, "zip");
    return { message: "ดาวน์โหลดไฟล์ภาพแล้ว", detail: "แตกไฟล์ .zip จะได้ PNG สไลด์ละ 1 รูป" };
  }
  if (kind === "poster") {
    await save(await posterFile(article, r), r, "png");
    return { message: "ดาวน์โหลดโปสเตอร์แล้ว" };
  }
  if (isDriveExportConfigured() && (!o.auto || hasDriveToken())) {
    const { url, opened } = await sendFileToGoogle(kind, reportTitle(r), () => (kind === "doc" ? docxFile(article, r) : kind === "sheet" ? xlsxFile(article, r) : pptxFile(article, r)));
    const name = kind === "doc" ? "Google Doc" : kind === "sheet" ? "Google Sheet" : "Google Slides";
    return { message: `สร้าง ${name} ใน Drive ของคุณแล้ว`, action: opened ? undefined : { label: `เปิด ${name}`, url } };
  }
  if (kind === "sheet") {
    await save(await xlsxFile(article, r), r, "xlsx");
    const opened = !o.auto && openTab(NEW_SHEET_URL);
    return { message: "ดาวน์โหลดไฟล์ .xlsx แล้ว", detail: "ใน Google Sheets เลือก ไฟล์ > นำเข้า > อัปโหลด แล้วเลือกไฟล์นี้", action: opened ? undefined : { label: "เปิด Google Sheets", url: NEW_SHEET_URL } };
  }
  if (kind === "slides") {
    await save(await pptxFile(article, r), r, "pptx");
    const opened = !o.auto && openTab(NEW_SLIDES_URL);
    return { message: "ดาวน์โหลดไฟล์ .pptx แล้ว", detail: "ใน Google Slides เลือก ไฟล์ > นำเข้าสไลด์ > อัปโหลด แล้วเลือกไฟล์นี้", action: opened ? undefined : { label: "เปิด Google Slides", url: NEW_SLIDES_URL } };
  }
  await save(await docxFile(article, r), r, "docx");
  const opened = !o.auto && openTab(NEW_DOC_URL);
  return { message: "ดาวน์โหลดไฟล์ .docx แล้ว", detail: "ใน Google Docs เลือก ไฟล์ > เปิด > อัปโหลด แล้วเลือกไฟล์นี้", action: opened ? undefined : { label: "เปิด Google Docs", url: NEW_DOC_URL } };
}
