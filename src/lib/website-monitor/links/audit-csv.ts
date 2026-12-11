/** Website Monitor site audit: CSV text for the export route. Pure. */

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
