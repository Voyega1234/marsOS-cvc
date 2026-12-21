/**
 * Mars Report: wording shared by the page and the exported files, in the language of the report. Labels are written in
 * Thai in the code and looked up in `english.ts` for every other language.
 */
import { EN, englishRange, englishSentence } from "./english";
import { languageById, type LanguageId } from "./language";
import { SOURCES } from "./sources";
import type { AnalysisAction, DataTable, MarsReport } from "./types";

const PRIORITY_LABEL: Record<AnalysisAction["priority"], string> = { high: "สูง", medium: "กลาง", low: "ต่ำ" };

type Labelled = Pick<MarsReport, "language" | "period">;
export type Tr = (thai: string) => string;

const isThai = (language: LanguageId | undefined) => languageById(language).id === "th";

/** Fixed labels. A label with no translation stays in Thai. */
export const labels = (r: Pick<MarsReport, "language">): Tr => (isThai(r.language) ? (s) => s : (s) => EN[s] ?? s);

export const periodLabel = (r: Labelled) => (isThai(r.language) ? r.period.label : englishRange(r.period.from, r.period.to));
export const compareLabel = (r: Labelled) => (isThai(r.language) ? r.period.compareLabel : englishRange(r.period.compareFrom, r.period.compareTo));
export const priorityLabel = (r: Pick<MarsReport, "language">, p: AnalysisAction["priority"]) => labels(r)(PRIORITY_LABEL[p]);

/** Notes, empty reasons and other sentences the collectors write in Thai */
export function sentence(r: Labelled, thai: string): string {
  if (isThai(r.language)) return thai;
  return EN[thai] ?? englishSentence(thai, periodLabel(r), compareLabel(r)) ?? thai;
}

/** The columns whose cells come from a fixed list; every other cell is the customer's own data and is never touched */
const FIXED_CELLS = new Set(["สถานะ", "ประเภท", "ระบบ", "ร้านเรา", "สาเหตุ"]);

/** A data table with its title, columns and fixed values in the language of the report */
export function tableIn(r: Labelled, t: DataTable): DataTable {
  if (isThai(r.language)) return t;
  const tr = labels(r);
  const length = t.columns.map((c) => c === "ระยะเวลา");
  const fixed = t.columns.map((c, i) => FIXED_CELLS.has(c) || (i === 0 && t.key === "local-seo-keywords"));
  return { ...t, title: sentence(r, t.title), columns: t.columns.map(tr), rows: t.rows.map((row) => row.map((v, i) => (typeof v !== "string" ? v : fixed[i] ? tr(v) : length[i] ? v.replace(/นาที$/, "min").replace(/ชม\.$/, "hr") : v))) };
}

export function reportTitle(r: MarsReport): string {
  return r.analysis?.title || `${labels(r)("รายงาน")} ${r.subject} ${periodLabel(r)}`;
}

export function createdLabel(r: MarsReport): string {
  // The long Thai form writes "ค.ศ." before the year; the periods on the same page do not
  return new Date(r.createdAt).toLocaleString(languageById(r.language).locale, { dateStyle: "long", timeStyle: "short", timeZone: "Asia/Bangkok" }).replace("ค.ศ. ", "");
}

/** Where the numbers and the text come from: the last line of every version of the report */
export function originLine(r: MarsReport): string {
  const gsc = r.results.some((x) => x.source === "gsc");
  if (!isThai(r.language)) return `Numbers, charts and tables come straight from MarsOS${gsc ? " and Google Search Console" : ""}. ${r.analysis ? "The analysis was written by AI from the same numbers." : "This report has no AI analysis."}`;
  return `ตัวเลข กราฟ และตารางดึงตรงจากระบบ MarsOS${gsc ? " และ Google Search Console" : ""} ${r.analysis ? "ส่วนข้อความวิเคราะห์เขียนโดย AI จากตัวเลขชุดเดียวกัน" : "รายงานนี้ไม่มีบทวิเคราะห์จาก AI"}`;
}

export function unverifiedLine(r: MarsReport): string {
  const list = r.analysis?.unverified ?? [];
  if (!list.length) return "";
  return `${isThai(r.language) ? "ตัวเลขในบทวิเคราะห์ที่ไม่พบในข้อมูลจริง กรุณาตรวจก่อนใช้" : "Numbers in the analysis that are not in the data, please check before use"}: ${list.join(", ")}`;
}

/** Shown above everything that was found on the web */
export const OUTSIDE_NOTICE = "ค้นจากเว็บโดย AI ไม่ได้มาจากระบบ MarsOS กรุณาเปิดแหล่งที่มาก่อนนำไปอ้างอิง";

export const sourceLabel = (s: AnalysisAction["source"]) => (s ? SOURCES[s].label : "—");
