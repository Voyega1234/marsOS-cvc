/**
 * Mars Report: the three downloads. Called straight from a click, with no `await` before it: the browser only allows
 * the Google permission window and the new tab during a click. The heavy builders load on demand.
 */
import { NEW_DOC_URL, NEW_SHEET_URL, isDriveExportConfigured, openTab, sendFileToGoogle } from "@/lib/google-docs-export";
import { reportTitle } from "../text";
import type { MarsReport } from "../types";
import type { Shots } from "./snapshot";

export type ExportKind = "html" | "doc" | "sheet";
export interface ExportNotice { message: string; detail?: string; action?: { label: string; url: string } }

/** The charts load on demand: wait until every section is on the page */
async function ready(article: HTMLElement): Promise<void> {
  const end = Date.now() + 20_000;
  while (article.querySelector("[data-loading]")) {
    if (Date.now() > end) throw new Error("กราฟในรายงานยังโหลดไม่เสร็จ ลองใหม่อีกครั้ง");
    await new Promise((r) => setTimeout(r, 150));
  }
}

async function standalone(article: HTMLElement, r: MarsReport): Promise<string> {
  await ready(article);
  return (await import("./standalone")).buildReportHtml(article, reportTitle(r));
}

async function shots(article: HTMLElement, r: MarsReport, o: { maxSlice: number; scale: number }): Promise<Shots> {
  const [{ takeShots }, html] = await Promise.all([import("./snapshot"), standalone(article, r)]);
  return takeShots(html, o);
}

async function docxFile(article: HTMLElement, r: MarsReport): Promise<Blob> {
  const { DOC_SLICE, buildReportDocx } = await import("./docx");
  return buildReportDocx(r, await shots(article, r, { maxSlice: DOC_SLICE, scale: 2 }));
}

async function xlsxFile(article: HTMLElement, r: MarsReport): Promise<Blob> {
  const { SHEET_SLICE, buildReportXlsx } = await import("./xlsx");
  return buildReportXlsx(r, await shots(article, r, { maxSlice: SHEET_SLICE, scale: 1.5 }));
}

async function save(blob: Blob, r: MarsReport, extension: string): Promise<void> {
  const { articleFileName, downloadBlob } = await import("@/lib/article-export");
  downloadBlob(blob, `${articleFileName(reportTitle(r))}.${extension}`);
}

export async function exportReport(kind: ExportKind, article: HTMLElement, r: MarsReport): Promise<ExportNotice> {
  if (kind === "html") {
    await save(new Blob([await standalone(article, r)], { type: "text/html;charset=utf-8" }), r, "html");
    return { message: "ดาวน์โหลดไฟล์ HTML แล้ว" };
  }
  if (isDriveExportConfigured()) {
    const { url, opened } = await sendFileToGoogle(kind, reportTitle(r), () => (kind === "doc" ? docxFile(article, r) : xlsxFile(article, r)));
    const name = kind === "doc" ? "Google Doc" : "Google Sheet";
    return { message: `สร้าง ${name} ใน Drive ของคุณแล้ว`, action: opened ? undefined : { label: `เปิด ${name}`, url } };
  }
  if (kind === "sheet") {
    await save(await xlsxFile(article, r), r, "xlsx");
    const opened = openTab(NEW_SHEET_URL);
    return { message: "ดาวน์โหลดไฟล์ .xlsx แล้ว", detail: "ใน Google Sheets เลือก ไฟล์ > นำเข้า > อัปโหลด แล้วเลือกไฟล์นี้", action: opened ? undefined : { label: "เปิด Google Sheets", url: NEW_SHEET_URL } };
  }
  await save(await docxFile(article, r), r, "docx");
  const opened = openTab(NEW_DOC_URL);
  return { message: "ดาวน์โหลดไฟล์ .docx แล้ว", detail: "ใน Google Docs เลือก ไฟล์ > เปิด > อัปโหลด แล้วเลือกไฟล์นี้", action: opened ? undefined : { label: "เปิด Google Docs", url: NEW_DOC_URL } };
}
