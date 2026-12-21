/**
 * Seeding: CSV export of the posts list. Pure.
 * UTF-8 BOM so Excel reads Thai, CRLF line ends, every cell quoted.
 */
import { PLATFORM_LABEL, WORK_STATUS_LABEL, type PostDTO } from "./types";

const HEADER = ["อันดับดีสุด", "Keyword", "Platform", "หัวข้อ", "ลิงก์", "จำนวน comment (จาก Google)", "ผู้รับผิดชอบ", "สถานะ", "หมายเหตุ"];

/** Titles and notes come from strangers: a cell that a spreadsheet could read as a formula gets a leading apostrophe. */
export function guardCell(v: string): string {
  const t = v.trimStart();
  if (/^[=+\-@]/.test(t) || /^[\t\r]/.test(v)) return "'" + v;
  return v;
}

function quote(v: string): string {
  return '"' + v.replace(/"/g, '""') + '"';
}

export function postsToCsv(posts: PostDTO[]): string {
  const rows: string[][] = [HEADER];
  for (const p of posts) {
    const best = p.ranks.length ? Math.min(...p.ranks.map((r) => r.rank)) : null;
    rows.push([
      best === null ? "" : String(best),
      guardCell(p.ranks.map((r) => `${r.keyword} (#${r.rank})`).join(" | ")),
      PLATFORM_LABEL[p.platform] ?? p.platform,
      guardCell(p.title),
      guardCell(p.url),
      p.commentHint === null || p.commentHint === undefined ? "" : String(p.commentHint),
      guardCell(p.assignee ?? ""),
      WORK_STATUS_LABEL[p.workStatus] ?? p.workStatus,
      guardCell(p.note ?? ""),
    ]);
  }
  return "﻿" + rows.map((r) => r.map(quote).join(",")).join("\r\n") + "\r\n";
}
