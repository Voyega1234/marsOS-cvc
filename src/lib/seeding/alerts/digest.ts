/**
 * Seeding > Google Alerts: the daily Slack summary and the Bangkok day it belongs to. Pure.
 * Slack mrkdwn as plain text: no blocks, no @mentions.
 */
import {
  ALERT_ITEMS_IN_DIGEST,
  ALERT_KIND_LABEL,
  ALERT_SOURCE_LABEL,
  type AlertKind,
  type AlertSource,
} from "./types";

const BANGKOK_OFFSET_MS = 7 * 60 * 60_000;
const MAX_LINK_TITLE = 120;

/** The day of a moment in Asia/Bangkok (UTC+7, no daylight saving), YYYY-MM-DD. */
export function bangkokDay(d: Date): string {
  return new Date(d.getTime() + BANGKOK_OFFSET_MS).toISOString().slice(0, 10);
}

/** The hour of a moment in Asia/Bangkok, 0-23. */
export function bangkokHour(d: Date): number {
  return new Date(d.getTime() + BANGKOK_OFFSET_MS).getUTCHours();
}

/**
 * Monday to Friday in Asia/Bangkok. The scheduled round runs on these days only (owner's rule, 2026-12-22).
 * Public holidays are not known here: a holiday that falls on a weekday counts as a working day.
 */
export function isBangkokWorkday(d: Date): boolean {
  const dow = new Date(d.getTime() + BANGKOK_OFFSET_MS).getUTCDay();
  return dow >= 1 && dow <= 5;
}

export function slackEscape(s: string): string {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export interface DigestItem {
  term: string;
  kind: AlertKind;
  url: string;
  title: string;
  domain: string;
  source: AlertSource;
}

export interface DigestInput {
  projectName: string;
  /** Asia/Bangkok day, YYYY-MM-DD. */
  day: string;
  items: DigestItem[];
  /** All new items, including the ones that do not fit in the message. */
  total: number;
  brandHits: number;
  pageUrl: string | null;
}

/** A title that is safe inside <url|title>: no "|", no angle brackets, one line. */
function linkTitle(s: string): string {
  const t = String(s ?? "").replace(/\s+/g, " ").replace(/[|<>]/g, " ").replace(/\s+/g, " ").trim();
  const cut = t.length > MAX_LINK_TITLE ? t.slice(0, MAX_LINK_TITLE - 1).trimEnd() + "…" : t;
  return slackEscape(cut) || "(ไม่มีชื่อ)";
}

function linkUrl(u: string): string {
  return String(u ?? "").trim().replace(/\s/g, "%20").replace(/\|/g, "%7C").replace(/</g, "%3C").replace(/>/g, "%3E");
}

export function digestText(input: DigestInput): string {
  const lines: string[] = [];
  lines.push(`*Google Alerts: ${slackEscape(input.projectName)}* · ${input.day}`);
  lines.push(`พบ content ใหม่ ${input.total} รายการ${input.brandHits > 0 ? ` (เอ่ยถึงแบรนด์ ${input.brandHits} รายการ)` : ""}`);

  const shown = input.items.slice(0, ALERT_ITEMS_IN_DIGEST);
  const groups = new Map<string, { kind: AlertKind; term: string; items: DigestItem[] }>();
  for (const it of shown) {
    const key = `${it.kind}:${it.term}`;
    const g = groups.get(key) ?? { kind: it.kind, term: it.term, items: [] };
    g.items.push(it);
    groups.set(key, g);
  }
  Array.from(groups.values()).forEach((g) => {
    lines.push("");
    lines.push(`*${ALERT_KIND_LABEL[g.kind]}: ${slackEscape(g.term)}* (${g.items.length})`);
    for (const it of g.items) {
      lines.push(`• <${linkUrl(it.url)}|${linkTitle(it.title)}> · ${slackEscape(it.domain)} · ${ALERT_SOURCE_LABEL[it.source]}`);
    }
  });

  const more = input.total - shown.length;
  if (more > 0) {
    lines.push("");
    lines.push(`และอีก ${more} รายการ`);
  }
  if (input.pageUrl) {
    lines.push("");
    lines.push(`ดูทั้งหมด: ${input.pageUrl}`);
  }
  return lines.join("\n");
}
