/**
 * Seeding: the export table of the posts list, as CSV and as plain rows (for the Google Sheet copy). Pure.
 * CSV: UTF-8 BOM so Excel reads Thai, CRLF line ends, every cell quoted.
 */
import { PLATFORM_LABEL, SEEDING_SIGNAL_LABEL, WORK_STATUS_LABEL, type PostDTO } from "./types";

const HEADER = [
  "คะแนน",
  "อันดับดีสุด",
  "Keyword",
  "Platform",
  "หัวข้อ",
  "ลิงก์",
  "จำนวนคน comment",
  "คู่แข่งที่ถูกพูดถึง",
  "น่าจะมี seeding",
  "ข้อความที่จะใช้ตอบ",
  "ลิงก์รูป",
  "ผู้รับผิดชอบ",
  "สถานะ",
  "หมายเหตุ",
  "ลิงก์เว็บเราในคำตอบ",
];

/** Titles and notes come from strangers: a cell that a spreadsheet could read as a formula gets a leading apostrophe. */
export function guardCell(v: string): string {
  const t = v.trimStart();
  if (/^[=+\-@]/.test(t) || /^[\t\r]/.test(v)) return "'" + v;
  return v;
}

function quote(v: string): string {
  return '"' + v.replace(/"/g, '""') + '"';
}

/** Where the status sits in a row, for the green rows of the Google Sheet copy. */
export const STATUS_CELL = 12;
/** Where the keywords sit in a row. */
export const KEYWORD_CELL = 2;
/** Where the note sits in a row. */
export const NOTE_CELL = 13;

/** Only a post the team chose (or already answered) may carry its reply, picture and our link out of the app. */
export function isChosen(p: PostDTO): boolean {
  return p.workStatus === "ready" || p.workStatus === "done";
}

/** Header first, then one row per post. Every cell that carries outside or user text is already guarded. */
export function exportRows(posts: PostDTO[], origin: string): string[][] {
  const rows: string[][] = [HEADER];
  for (const p of posts) {
    const best = p.ranks.length ? Math.min(...p.ranks.map((r) => r.rank)) : null;
    const score = p.answerable ? String(p.score) + (p.scoreProvisional ? " (เบื้องต้น)" : "") : "";
    const people =
      p.commentReadAt && p.commenters !== null && p.commenters !== undefined
        ? String(p.commenters)
        : p.commentHint !== null && p.commentHint !== undefined
          ? "~" + p.commentHint
          : "";
    const competitors = p.mentions.competitors.map((c) => `${c.name} (${c.count > 0 || !c.inPost ? c.count : "ในโพสต์"})`).join(" | ");
    const seeding = p.mentions.competitors
      .filter((c) => c.signals.length > 0)
      .map((c) => `${c.name}: ${c.signals.map((s) => SEEDING_SIGNAL_LABEL[s] ?? s).join(", ")}`)
      .join(" | ");
    const chosen = isChosen(p);
    const reply = !chosen ? "" : p.finalReply && p.finalReply.trim() ? p.finalReply : (p.suggestedReply ?? "");
    rows.push([
      score,
      best === null ? "" : String(best),
      guardCell(p.ranks.map((r) => `${r.keyword} (#${r.rank})`).join(" | ")),
      PLATFORM_LABEL[p.platform] ?? p.platform,
      guardCell(p.title),
      guardCell(p.url),
      people,
      guardCell(competitors),
      guardCell(seeding),
      guardCell(reply),
      chosen && p.imageId ? guardCell(`${origin}/api/seeding/images/${p.imageId}`) : "",
      guardCell(p.assignee ?? ""),
      WORK_STATUS_LABEL[p.workStatus] ?? p.workStatus,
      guardCell(p.note ?? ""),
      guardCell(chosen ? (p.replyLink ?? "") : ""),
    ]);
  }
  return rows;
}

export function rowsToCsv(rows: string[][]): string {
  return "﻿" + rows.map((r) => r.map(quote).join(",")).join("\r\n") + "\r\n";
}

export function postsToCsv(posts: PostDTO[], origin = ""): string {
  return rowsToCsv(exportRows(posts, origin));
}
