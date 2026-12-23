/**
 * Seeding: the export table of the posts list, as CSV and as plain rows (for the Google Sheet copy). Pure.
 * CSV: UTF-8 BOM so Excel reads Thai, CRLF line ends, every cell quoted.
 */
import {
  DRAFT_STATUS_LABEL,
  PLATFORM_LABEL,
  SEEDING_SIGNAL_LABEL,
  WORK_STATUS_LABEL,
  draftText,
  type DraftDTO,
  type PostDTO,
} from "./types";

const HEADER = [
  "ประเภทงาน",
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

/** First cell of every row: a reply to someone else's post, or a new post of our own. */
export const KIND_REPLY = "ตอบ comment";
export const KIND_NEW_POST = "โพสต์ใหม่ (Lemon8)";

/** Where the status sits in a row, for the green rows of the Google Sheet copy. */
export const STATUS_CELL = 13;
/** Where the keywords sit in a row. */
export const KEYWORD_CELL = 3;
/** Where the note sits in a row. */
export const NOTE_CELL = 14;

/** Status labels that paint a row green in the Google Sheet copy: a reply or a new post the team chose. */
export const READY_LABELS: readonly string[] = [WORK_STATUS_LABEL.ready, DRAFT_STATUS_LABEL.ready];

/** Only a post the team chose (or already answered) may carry its reply, picture and our link out of the app. */
export function isChosen(p: Pick<PostDTO, "workStatus">): boolean {
  return p.workStatus === "ready" || p.workStatus === "done";
}

/**
 * Header first, then one row per post, then one row per new Lemon8 post.
 * Every cell that carries outside or user text is already guarded.
 */
export function exportRows(posts: PostDTO[], origin: string, drafts: DraftDTO[] = []): string[][] {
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
      KIND_REPLY,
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
  for (const d of drafts) rows.push(draftRow(d, origin));
  return rows;
}

/**
 * A new post has no score, rank, link or comments. Unlike a reply, its text and pictures are our own and are the whole
 * point of the row (owner, 2026-12-23), so they go out at any status except "skip".
 */
function draftRow(d: DraftDTO, origin: string): string[] {
  const chosen = d.workStatus !== "skip";
  const images = chosen ? d.imageIds.map((id) => `${origin}/api/seeding/images/${id}`).join("\n") : "";
  return [
    KIND_NEW_POST,
    "",
    "",
    guardCell(d.keyword),
    PLATFORM_LABEL.lemon8,
    guardCell(d.title),
    "",
    "",
    "",
    "",
    guardCell(chosen ? draftText(d) : ""),
    guardCell(images),
    guardCell(d.assignee ?? ""),
    DRAFT_STATUS_LABEL[d.workStatus] ?? d.workStatus,
    guardCell(d.note ?? ""),
    "",
  ];
}

export function rowsToCsv(rows: string[][]): string {
  return "﻿" + rows.map((r) => r.map(quote).join(",")).join("\r\n") + "\r\n";
}

export function postsToCsv(posts: PostDTO[], origin = "", drafts: DraftDTO[] = []): string {
  return rowsToCsv(exportRows(posts, origin, drafts));
}
