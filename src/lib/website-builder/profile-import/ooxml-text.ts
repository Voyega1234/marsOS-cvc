/**
 * Plain-text extraction from .docx / .pptx / .xlsx / .csv bytes. Pure: nothing is written to disk and no library
 * parses the archive except the module's own zip reader, which checks every size before and while inflating.
 * The file is hostile: the type comes from the bytes, every size is capped, DOCTYPE/ENTITY parts are refused,
 * formulas are never evaluated, and XML is read with a single linear scan (no backtracking regexes on file content).
 */
import { readZipEntries, readZipEntry, type ZipEntry } from "../zip-read";
import { WbError } from "../util";
import { IMPORT_LIMITS as L, type Extraction, type ImportSourceKind } from "./types";

const UNSUPPORTED = () => new WbError("รองรับเฉพาะไฟล์ Word (.docx), PowerPoint (.pptx), Excel (.xlsx) และ CSV", 415);
const BAD_XML = () => new WbError("ไฟล์มีโครงสร้างที่ไม่รองรับ", 422);
const BAD_FILE = () => new WbError("ไฟล์ไม่ถูกต้องหรือเสียหาย", 422);
const TOO_BIG_INSIDE = () => new WbError("ไฟล์ใหญ่เกินกำหนดหลังคลายการบีบอัด", 422);

// ---------- text helpers ----------

/** C0/C1 controls (except \n \t), BOM and bidi override characters. */
const STRIP_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F﻿‪-‮⁦-⁩]/g;
const FORMULA_RE = /^[=+\-@]\s*[A-Za-z]+\(/;

/** Normalises newlines and removes control characters. */
export function cleanText(s: string): string {
  return s.replace(/\r\n?/g, "\n").replace(STRIP_RE, "");
}

/** Cuts to the 40,000-char cap without splitting a surrogate pair. */
export function capText(text: string): { text: string; truncated: boolean } {
  if (text.length <= L.maxTextChars) return { text, truncated: false };
  let cut = text.slice(0, L.maxTextChars);
  const last = cut.charCodeAt(cut.length - 1);
  if (last >= 0xd800 && last <= 0xdbff) cut = cut.slice(0, -1);
  return { text: cut, truncated: true };
}

/** Basename only, control characters removed, at most 200 chars. Used only as a label. */
export function cleanFileName(raw: string | null | undefined): string {
  if (typeof raw !== "string") return "";
  const base = raw.split(/[\\/]/).pop() ?? "";
  return base.replace(STRIP_RE, "").replace(/[\n\r]/g, " ").trim().slice(0, L.maxLabelChars);
}

/** Only the five XML entities and numeric references to a safe code point; anything else stays literal. */
export function decodeEntities(s: string): string {
  if (s.indexOf("&") < 0) return s;
  return s.replace(/&(#x[0-9a-fA-F]{1,6}|#[0-9]{1,7}|amp|lt|gt|quot|apos);/g, (whole, body: string) => {
    switch (body) {
      case "amp":
        return "&";
      case "lt":
        return "<";
      case "gt":
        return ">";
      case "quot":
        return '"';
      case "apos":
        return "'";
    }
    const cp = body[1] === "x" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
    if (!Number.isFinite(cp) || cp > 0x10ffff) return whole;
    if (cp >= 0xd800 && cp <= 0xdfff) return whole;
    if (cp < 0x20 && cp !== 0x09 && cp !== 0x0a) return whole;
    if (cp >= 0x7f && cp <= 0x9f) return whole;
    if (cp === 0xfffe || cp === 0xffff || cp === 0xfeff) return whole;
    return String.fromCodePoint(cp);
  });
}

/** A cell that looks like a spreadsheet formula becomes empty; control characters go; length is capped. */
function safeCell(raw: string): string {
  const s = cleanText(raw).replace(/\n+/g, " ").trim();
  if (FORMULA_RE.test(s)) return "";
  return s.slice(0, L.maxCellChars);
}

// ---------- XML scanner ----------

type TagHandler = (name: string, closing: boolean, selfClosing: boolean, raw: string) => void;

/**
 * One linear pass over XML: calls onTag for every element tag and onText for the text between tags.
 * Comments are skipped, CDATA is passed as (escaped) text. Stops early when `stop()` is true.
 */
function walkXml(xml: string, onTag: TagHandler, onText: (t: string) => void, stop: () => boolean): void {
  const n = xml.length;
  let i = 0;
  while (i < n && !stop()) {
    const lt = xml.indexOf("<", i);
    if (lt < 0) {
      onText(xml.slice(i));
      return;
    }
    if (lt > i) onText(xml.slice(i, lt));
    if (xml.startsWith("<!--", lt)) {
      const e = xml.indexOf("-->", lt + 4);
      if (e < 0) return;
      i = e + 3;
      continue;
    }
    if (xml.startsWith("<![CDATA[", lt)) {
      const e = xml.indexOf("]]>", lt + 9);
      const end = e < 0 ? n : e;
      onText(xml.slice(lt + 9, end).replace(/&/g, "&amp;"));
      i = e < 0 ? n : e + 3;
      continue;
    }
    const gt = xml.indexOf(">", lt + 1);
    if (gt < 0) return;
    const raw = xml.slice(lt + 1, gt);
    i = gt + 1;
    const head = raw.length > 300 ? raw.slice(0, 300) : raw;
    const m = /^(\/?)([A-Za-z_][\w:.-]*)/.exec(head);
    if (!m) continue;
    onTag(m[2], m[1] === "/", raw.charCodeAt(raw.length - 1) === 47, raw);
  }
}

/** One attribute value from a tag's raw text (first 2,000 chars only). */
function attr(raw: string, name: string): string {
  const head = raw.length > 2000 ? raw.slice(0, 2000) : raw;
  const re = /([A-Za-z_][\w:.-]*)\s*=\s*"([^"]*)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(head))) if (m[1] === name) return m[2];
  return "";
}

function refuseDoctype(xml: string): void {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw BAD_XML();
}

// ---------- zip access ----------

function isZip(b: Uint8Array): boolean {
  return b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;
}

async function readPart(bytes: Uint8Array, e: ZipEntry, max: number): Promise<string> {
  let data: Uint8Array;
  try {
    data = await readZipEntry(bytes, e, max);
  } catch {
    throw TOO_BIG_INSIDE();
  }
  const xml = new TextDecoder("utf-8").decode(data);
  refuseDoctype(xml);
  return xml;
}

function checkDeclared(parts: ZipEntry[]): void {
  let sum = 0;
  for (const e of parts) sum += e.uncompressedSize;
  if (sum > L.maxZipDeclaredBytes) throw TOO_BIG_INSIDE();
}

/** Entries whose name matches `re` (one numeric capture group), in numeric order. */
function numbered(by: Map<string, ZipEntry>, re: RegExp): ZipEntry[] {
  const hits: { n: number; e: ZipEntry }[] = [];
  by.forEach((e, name) => {
    const m = re.exec(name);
    if (m) hits.push({ n: Number(m[1]), e });
  });
  hits.sort((a, b) => a.n - b.n);
  return hits.map((h) => h.e);
}

// ---------- finishing ----------

function finish(
  kind: ImportSourceKind,
  label: string,
  rawText: string,
  units: number,
  extra: { table?: string[][] | null; headings?: string[]; truncated?: boolean } = {},
): Extraction {
  const capped = capText(cleanText(rawText).trim());
  return {
    kind,
    label,
    url: null,
    text: capped.text,
    truncated: capped.truncated || extra.truncated === true,
    units,
    table: extra.table ?? null,
    headings: (extra.headings ?? []).slice(0, 500),
  };
}

function tableText(table: string[][]): string {
  return table
    .map((r) => {
      let end = r.length;
      while (end > 0 && r[end - 1] === "") end--;
      return r.slice(0, end).join(" | ");
    })
    .join("\n");
}

// ---------- docx ----------

const HEADING_STYLE_RE = /^(?:heading\s*\d{0,2}|title|subtitle)$/i;

function extractWordXml(xml: string): { lines: string[]; headings: string[]; truncated: boolean } {
  const lines: string[] = [];
  const headings: string[] = [];
  let parts: string[] = [];
  let style = "";
  let inT = false;
  let size = 0;
  let truncated = false;
  const flush = () => {
    const text = cleanText(parts.join("")).replace(/\n+/g, " ").trim();
    parts = [];
    if (text) {
      lines.push(text);
      size += text.length + 1;
      if (HEADING_STYLE_RE.test(style) && headings.length < 500) headings.push(text);
    }
    style = "";
    if (size > L.maxTextChars) truncated = true;
  };
  walkXml(
    xml,
    (name, closing, selfClosing, raw) => {
      if (name === "w:p") flush();
      else if (name === "w:pStyle" && !closing) style = attr(raw, "w:val");
      else if (name === "w:t") inT = !closing && !selfClosing;
      else if (name === "w:tab" && !closing) parts.push("\t");
      else if ((name === "w:br" || name === "w:cr") && !closing) parts.push(" ");
    },
    (t) => {
      if (inT) parts.push(decodeEntities(t));
    },
    () => truncated,
  );
  flush();
  return { lines, headings, truncated };
}

async function extractDocx(bytes: Uint8Array, by: Map<string, ZipEntry>, label: string): Promise<Extraction> {
  const entry = by.get("word/document.xml") as ZipEntry;
  checkDeclared([entry]);
  const xml = await readPart(bytes, entry, L.maxDocxXmlBytes);
  const r = extractWordXml(xml);
  return finish("docx", label, r.lines.join("\n"), r.lines.length, { headings: r.headings, truncated: r.truncated });
}

// ---------- pptx ----------

function extractSlideXml(xml: string): string[] {
  const lines: string[] = [];
  let parts: string[] = [];
  let inT = false;
  const flush = () => {
    const text = cleanText(parts.join("")).replace(/\n+/g, " ").trim();
    parts = [];
    if (text) lines.push(text);
  };
  walkXml(
    xml,
    (name, closing, selfClosing) => {
      if (name === "a:p") flush();
      else if (name === "a:t") inT = !closing && !selfClosing;
      else if ((name === "a:br" || name === "a:tab") && !closing) parts.push(" ");
    },
    (t) => {
      if (inT) parts.push(decodeEntities(t));
    },
    () => false,
  );
  flush();
  return lines;
}

async function extractPptx(bytes: Uint8Array, by: Map<string, ZipEntry>, label: string): Promise<Extraction> {
  const all = numbered(by, /^ppt\/slides\/slide(\d{1,5})\.xml$/);
  const slides = all.slice(0, L.maxSlides);
  checkDeclared(slides);
  const blocks: string[] = [];
  const headings: string[] = [];
  let size = 0;
  let truncated = all.length > slides.length;
  for (const e of slides) {
    const lines = extractSlideXml(await readPart(bytes, e, L.maxSlideXmlBytes));
    if (!lines.length) continue;
    headings.push(lines[0]);
    blocks.push(lines.join("\n"));
    size += blocks[blocks.length - 1].length + 2;
    if (size > L.maxTextChars) {
      truncated = true;
      break;
    }
  }
  return finish("pptx", label, blocks.join("\n\n"), blocks.length, { headings, truncated });
}

// ---------- xlsx ----------

function extractSharedStrings(xml: string): string[] {
  const out: string[] = [];
  let cur: string[] | null = null;
  let inT = false;
  let inPh = false;
  walkXml(
    xml,
    (name, closing, selfClosing) => {
      if (name === "si") {
        if (closing) {
          if (cur) out.push(cur.join(""));
          cur = null;
        } else if (!selfClosing) cur = [];
        else out.push("");
        inT = false;
        inPh = false;
      } else if (name === "rPh") inPh = !closing && !selfClosing;
      else if (name === "t") inT = !closing && !selfClosing;
    },
    (t) => {
      if (cur && inT && !inPh) cur.push(decodeEntities(t));
    },
    () => out.length >= L.maxSheetCells * 4,
  );
  return out.map((s) => safeCell(s));
}

function colIndex(letters: string): number {
  let n = 0;
  for (let i = 0; i < letters.length; i++) n = n * 26 + (letters.charCodeAt(i) - 64);
  return n - 1;
}

function extractSheet(xml: string, shared: string[]): { rows: string[][]; truncated: boolean } {
  const rows = new Map<number, string[]>();
  let rowIdx = 0;
  let nextCol = 0;
  let cell: { row: number; col: number; type: string } | null = null;
  let vText = "";
  let tText = "";
  let inV = false;
  let inT = false;
  let inPh = false;
  let inF = false;
  let cells = 0;
  let truncated = false;

  const finishCell = () => {
    if (!cell) return;
    const c = cell;
    cell = null;
    let value: string;
    switch (c.type) {
      case "s": {
        const idx = parseInt(vText.trim(), 10);
        value = Number.isInteger(idx) && idx >= 0 && idx < shared.length ? shared[idx] : "";
        break;
      }
      case "inlineStr":
        value = tText;
        break;
      case "str":
        value = vText;
        break;
      case "b":
        value = vText.trim() === "1" ? "TRUE" : "FALSE";
        break;
      case "e":
        value = "";
        break;
      default:
        value = vText.trim();
    }
    value = safeCell(value);
    if (!value) return;
    if (c.col >= L.maxSheetCols || c.row > 1_048_576) {
      truncated = true;
      return;
    }
    if (cells >= L.maxSheetCells) {
      truncated = true;
      return;
    }
    cells++;
    let r = rows.get(c.row);
    if (!r) rows.set(c.row, (r = []));
    r[c.col] = value;
  };

  walkXml(
    xml,
    (name, closing, selfClosing, raw) => {
      if (name === "row") {
        if (!closing) {
          const r = parseInt(attr(raw, "r"), 10);
          rowIdx = Number.isInteger(r) && r > 0 ? r : rowIdx + 1;
          nextCol = 0;
        }
      } else if (name === "c") {
        if (closing) {
          finishCell();
          return;
        }
        finishCell();
        const m = /^([A-Za-z]{1,3})(\d{1,7})$/.exec(attr(raw, "r"));
        const col = m ? colIndex(m[1].toUpperCase()) : nextCol;
        const row = m ? Number(m[2]) : rowIdx;
        nextCol = col + 1;
        cell = selfClosing ? null : { row, col, type: attr(raw, "t") };
        vText = "";
        tText = "";
        inV = false;
        inT = false;
        inPh = false;
        inF = false;
      } else if (name === "v") inV = !closing && !selfClosing;
      else if (name === "f") inF = !closing && !selfClosing;
      else if (name === "rPh") inPh = !closing && !selfClosing;
      else if (name === "t") inT = !closing && !selfClosing;
    },
    (t) => {
      if (!cell) return;
      if (inV && !inF) vText += decodeEntities(t);
      else if (inT && !inPh && !inF) tText += decodeEntities(t);
    },
    () => false,
  );
  finishCell();

  const keys = Array.from(rows.keys()).sort((a, b) => a - b);
  if (keys.length > L.maxSheetRows) truncated = true;
  const kept = keys.slice(0, L.maxSheetRows).map((k) => rows.get(k) as string[]);
  let ncols = 0;
  for (const r of kept) ncols = Math.max(ncols, r.length);
  const table = kept.map((r) => Array.from({ length: ncols }, (_, j) => r[j] ?? ""));
  return { rows: table, truncated };
}

async function extractXlsx(bytes: Uint8Array, by: Map<string, ZipEntry>, label: string): Promise<Extraction> {
  const sharedEntry = by.get("xl/sharedStrings.xml");
  const all = numbered(by, /^xl\/worksheets\/sheet(\d{1,5})\.xml$/);
  const sheets = all.slice(0, L.maxSheets);
  checkDeclared(sharedEntry ? [sharedEntry, ...sheets] : sheets);
  const shared = sharedEntry ? extractSharedStrings(await readPart(bytes, sharedEntry, L.maxSharedStringsBytes)) : [];
  let truncated = all.length > sheets.length;
  let first: string[][] | null = null;
  const blocks: string[] = [];
  let rowsCounted = 0;
  for (const e of sheets) {
    const r = extractSheet(await readPart(bytes, e, L.maxSheetXmlBytes), shared);
    if (r.truncated) truncated = true;
    if (!r.rows.length) continue;
    if (!first) first = r.rows;
    rowsCounted += r.rows.length;
    blocks.push(tableText(r.rows));
  }
  return finish("xlsx", label, blocks.join("\n\n"), rowsCounted, { table: first, truncated });
}

// ---------- csv ----------

/** RFC 4180 row splitter (parseCsv from zip-read keys rows by header, so raw rows need their own pass). */
function splitCsvRows(text: string): { rows: string[][]; truncated: boolean } {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let any = false;
  let truncated = false;
  const pushField = () => {
    if (row.length < L.maxCsvCols) row.push(safeCell(field));
    else truncated = true;
    field = "";
  };
  const pushRow = () => {
    pushField();
    if (row.some((c) => c !== "")) rows.push(row);
    row = [];
    any = false;
  };
  for (let i = 0; i < src.length && rows.length < L.maxCsvRows; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          if (field.length < L.maxCellChars * 2) field += '"';
          i++;
        } else inQuotes = false;
      } else if (field.length < L.maxCellChars * 2) field += ch;
      continue;
    }
    if (ch === '"' && field === "") {
      inQuotes = true;
      any = true;
    } else if (ch === ",") {
      pushField();
      any = true;
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      if (any || field !== "") pushRow();
      else row = [];
    } else {
      if (field.length < L.maxCellChars * 2) field += ch;
      any = true;
    }
  }
  if (rows.length >= L.maxCsvRows) truncated = true;
  else if (any || field !== "") pushRow();
  return { rows, truncated };
}

/** Builds an extraction from CSV text (an uploaded CSV or a Google Sheet export). */
export function extractCsvText(text: string, kind: "csv" | "google_sheet", label: string, inputTruncated = false): Extraction {
  const r = splitCsvRows(text);
  let ncols = 0;
  for (const row of r.rows) ncols = Math.max(ncols, row.length);
  const table = r.rows.map((row) => Array.from({ length: ncols }, (_, j) => row[j] ?? ""));
  return finish(kind, label, tableText(table), table.length, { table, truncated: r.truncated || inputTruncated });
}

function extractCsv(bytes: Uint8Array, label: string): Extraction {
  if (bytes.length > L.maxCsvBytes) throw new WbError("ไฟล์ CSV ใหญ่เกิน 1 MB", 413);
  if (bytes.indexOf(0) >= 0) throw UNSUPPORTED();
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw UNSUPPORTED();
  }
  return extractCsvText(text, "csv", label);
}

// ---------- entry point ----------

/** Reads a file by its BYTES (the name is only a label) and returns plain text. Throws WbError for anything unsupported. */
export async function extractFile(bytes: Uint8Array, fileName: string): Promise<Extraction> {
  const label = cleanFileName(fileName) || "file";
  if (!(bytes instanceof Uint8Array) || bytes.length === 0) throw new WbError("ไม่พบไฟล์ที่ส่งมา", 400);
  if (bytes.length > L.maxFileBytes) throw new WbError("ไฟล์ใหญ่เกิน 4 MB", 413);
  if (!isZip(bytes)) return extractCsv(bytes, label);

  let entries: ZipEntry[];
  try {
    entries = readZipEntries(bytes);
  } catch {
    throw BAD_FILE();
  }
  if (entries.length > L.maxZipEntries) throw new WbError("ไฟล์มีรายการภายในมากเกินไป", 422);
  const by = new Map<string, ZipEntry>();
  for (const e of entries) if (!by.has(e.name)) by.set(e.name, e);

  if (by.has("word/document.xml")) return extractDocx(bytes, by, label);
  if (by.has("ppt/presentation.xml")) return extractPptx(bytes, by, label);
  if (by.has("xl/workbook.xml")) return extractXlsx(bytes, by, label);
  throw UNSUPPORTED();
}
