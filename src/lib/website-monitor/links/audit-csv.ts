/** Website Monitor site audit: CSV text for the export route. Pure. */
import { AUDIT_RULE_BY_ID } from "./audit-types";

export type CsvValue = string | number | boolean | null | undefined;

/**
 * One CSV cell. A text that starts with = + - @ (or a tab / carriage return) gets a single quote in front so a spreadsheet
 * never reads it as a formula. Numbers are written as they are (a negative number is not text).
 */
export function csvCell(v: CsvValue): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "";
  if (typeof v === "boolean") return v ? "true" : "false";
  let s = v;
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function csvLine(cells: CsvValue[]): string {
  return cells.map(csvCell).join(",");
}

/** UTF-8 BOM first so Excel opens Thai text correctly; lines end with CRLF. */
export function toCsv(header: string[], rows: CsvValue[][]): string {
  return `﻿${[csvLine(header), ...rows.map(csvLine)].join("\r\n")}\r\n`;
}

/** Header of the "issues" export; the last column is the one-line "what to do" of the rule. */
export const ISSUES_CSV_HEADER = ["level", "rule id", "rule title", "url", "detail", "first seen", "แนะนำให้ทำ"];

/** One row of the "issues" export. An id that is not a rule gets the id as title and an empty recommendation. */
export function issueCsvRow(i: { level: string; rule: string; url: string; detail: string | null; firstSeenAt: Date }): CsvValue[] {
  const def = AUDIT_RULE_BY_ID[i.rule];
  return [i.level, i.rule, def?.title ?? i.rule, i.url, i.detail, i.firstSeenAt.toISOString(), def?.fix ?? ""];
}
