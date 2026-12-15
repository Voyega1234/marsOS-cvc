/**
 * Website Monitor: the Slack Block Kit layouts of the scan messages (site audit and broken links). Pure.
 *
 * Each builder returns tiers, richest layout first. The sender tries them in turn and falls back to the plain text of
 * audit-message.ts / message.ts, so every tier is a complete message on its own.
 *
 * The site audit message is one message of text and one table, in the form the owner chose (2026-12-15): the name of
 * the site, a grey line (the site and what the scan is compared with), a short summary in words with the five totals,
 * one narrow table of four columns, the notes of the table, the causes and what to do as a list in words, and the link
 * to the report. The rows of the table are the Broken Links, the new problems, the ones that were already there, the
 * ones that were fixed, and all problems by type, in that order, each row naming its group in the first column.
 * Its tiers:
 *   1. the text + one data table with every URL that fits
 *   2. the same with at most 3 URLs in a cell (the form Slack is known to accept; left out when it would be the same)
 *   3. the same as one legacy table, with rows of every group
 * The broken links message: header + cards (or fields) + one data table, then the same fallbacks.
 * A data table hides nothing it has room for: every URL of a row is listed until the message reaches Slack's size
 * limit for tables; only then a row says how many more there are, and a note links to the files with all of them.
 * Scan messages never tag anyone.
 */
import type { SlackBlock, SlackBlockTiers } from "../slack";
import { MAX_RULE_URLS, type AuditMessageInput, type AuditMessageRule, type AuditWeekPart } from "./audit-model";
import { auditCauseOf } from "./audit-cause";
import {
  PART_SHORT,
  PART_TAB,
  PART_TITLE,
  REPORT_TITLE,
  WEEK_PARTS,
  goneLine,
  isHealthy,
  reportUrl,
  ruleLines,
  sinceLine,
  weekTotals,
  type IssuesTab,
  type RuleLine,
} from "./audit-report";
import { AUDIT_RULE_BY_ID, type AuditLevel } from "./audit-types";
import { brokenAdvice, brokenCause, brokenStatusText } from "./labels";
import {
  esc,
  isTemplateTarget,
  openLink,
  shortPath,
  sortTargets,
  type BrokenLinksReport,
  type MessageTarget,
} from "./message";
import { pathOf } from "./url";

const MAX_CELL_CHARS = 300;
const MAX_HEADER_CHARS = 150;
const MAX_CARD_CHARS = 150;
const MAX_SECTION_CHARS = 3000;
const MAX_FIELD_CHARS = 2000;
const MAX_LINK_TEXT = 60;
/** A longer URL is written as text, not as a link: one row can then never use up the budget of its table. */
const MAX_LINK_URL_CHARS = 400;
/** A cell with this many URLs is the form Slack is known to accept (seen in the workspace on 2026-12-14). */
const SAFE_URLS_PER_CELL = 3;

/** Slack allows 20,000 characters of data tables in a message; the rest is headroom for how Slack counts them. */
const TABLES_BUDGET = 18500;
/** Data rows of one data table (Slack allows 200). */
const MAX_TABLE_ROWS = 150;
/**
 * The rows of all problems by type have no URL list: they are sized first, the other groups of the table share what
 * is left.
 */
const ALL_ROWS_BUDGET = { chars: 9000, rows: 60 };
/** Slack allows 10,000 characters of legacy tables in a message. */
const LEGACY_BUDGET = { chars: 9000, rows: 30 };

const HIDDEN_URLS_LEAD = "บางแถวแสดง URL ไม่ครบ เพราะ Slack จำกัดขนาดตารางต่อ 1 ข้อความ";
const NO_SOURCE_TEXT = "ไม่มีหน้าไหนลิงก์มา (พบจาก sitemap)";

type Cell = SlackBlock;

function cut(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

function fmt(n: number): string {
  return n.toLocaleString("en-US");
}

function isHttp(url: string): boolean {
  return url.startsWith("http://") || url.startsWith("https://");
}

// ---------- cells ----------

/** A table cell is never empty and never longer than MAX_CELL_CHARS. */
function rawText(s: string): Cell {
  const t = cut(s, MAX_CELL_CHARS);
  return { type: "raw_text", text: t.length > 0 ? t : "-" };
}

type RichPart = { kind: "link"; url: string; text: string } | { kind: "text"; text: string };

function richText(parts: RichPart[]): Cell {
  const elements: SlackBlock[] = [];
  for (const p of parts) {
    if (p.text.length === 0) continue;
    if (p.kind === "link" && isHttp(p.url) && p.url.length <= MAX_LINK_URL_CHARS) elements.push({ type: "link", url: p.url, text: cut(p.text, MAX_CELL_CHARS) });
    else elements.push({ type: "text", text: cut(p.text, MAX_CELL_CHARS) });
  }
  if (elements.length === 0) return rawText("-");
  return { type: "rich_text", elements: [{ type: "rich_text_section", elements }] };
}

function cellChars(c: Cell): number {
  if (c.type === "rich_text") {
    const sections = c.elements as { elements: { url?: string; text: string }[] }[];
    let n = 0;
    for (const sec of sections) for (const e of sec.elements) n += e.text.length + (e.url ? e.url.length : 0);
    return n;
  }
  return String(c.text ?? "").length;
}

function rowChars(row: Cell[]): number {
  let n = 0;
  for (const c of row) n += cellChars(c);
  return n;
}

// ---------- url labels ----------

function hostKey(host: string): string {
  return host.toLowerCase().replace(/^www\./, "");
}

function siteHostOf(url: string): string | null {
  try {
    return hostKey(new URL(url).host);
  } catch {
    return null;
  }
}

/** The path of a URL; host + path for a URL on another site. At most MAX_LINK_TEXT characters. */
function urlLabel(url: string, siteHost: string | null): string {
  let label: string;
  try {
    const u = new URL(url);
    const external = siteHost !== null && hostKey(u.host) !== siteHost;
    label = external ? `${u.host}${pathOf(url)}` : shortPath(url);
  } catch {
    label = url;
  }
  return label.length > MAX_LINK_TEXT ? `${label.slice(0, MAX_LINK_TEXT - 3)}...` : label;
}

// ---------- tables ----------

interface TableSpec {
  /** Name of the list in the "cut" note. */
  label: string;
  caption: string;
  header: Cell[];
  rows: Cell[][];
}

interface TableResult<B> {
  block: B | null;
  note: string | null;
}

function fitRows(spec: TableSpec, budget: { chars: number; rows: number }): { rows: Cell[][]; note: string | null } {
  let used = rowChars(spec.header);
  const kept: Cell[][] = [];
  for (const row of spec.rows) {
    if (kept.length >= budget.rows) break;
    const n = rowChars(row);
    // One row is always kept: a table needs at least one data row.
    if (kept.length > 0 && used + n > budget.chars) break;
    kept.push(row);
    used += n;
  }
  const note = kept.length < spec.rows.length ? `${spec.label}: แสดง ${kept.length} จาก ${spec.rows.length} รายการ ดูทั้งหมดในรายงาน` : null;
  return { rows: kept, note };
}

function legacyTable(spec: TableSpec, budget: { chars: number; rows: number }): TableResult<SlackBlock> {
  if (spec.rows.length === 0) return { block: null, note: null };
  const fit = fitRows(spec, budget);
  const plain = fit.rows.map((row) => row.map((c) => (c.type === "raw_number" ? rawText(String(c.text)) : c)));
  return { block: { type: "table", rows: [spec.header, ...plain] }, note: fit.note };
}

/**
 * The rows of several groups for one legacy table: one row per group in turns until the table is full, so a long
 * first group never leaves the groups after it without a row. The rows stay in the order of the groups.
 */
function legacyGroupsTable(label: string, header: Cell[], groups: Cell[][][], budget: { chars: number; rows: number }): TableResult<SlackBlock> {
  const total = groups.reduce((n, g) => n + g.length, 0);
  if (total === 0) return { block: null, note: null };
  let used = rowChars(header);
  let count = 0;
  const kept = groups.map(() => 0);
  const open = groups.map((g) => g.length > 0);
  while (open.some(Boolean)) {
    groups.forEach((g, i) => {
      if (!open[i]) return;
      const row = g[kept[i]];
      if (row === undefined || count >= budget.rows) {
        open[i] = false;
        return;
      }
      const n = rowChars(row);
      // One row is always kept: a table needs at least one data row.
      if (count > 0 && used + n > budget.chars) {
        open[i] = false;
        return;
      }
      kept[i] += 1;
      count += 1;
      used += n;
    });
  }
  const rows: Cell[][] = [];
  groups.forEach((g, i) => rows.push(...g.slice(0, kept[i])));
  const plain = rows.map((row) => row.map((c) => (c.type === "raw_number" ? rawText(String(c.text)) : c)));
  const note = count < total ? `${label}: แสดง ${count} จาก ${total} รายการ ดูทั้งหมดในรายงาน` : null;
  return { block: { type: "table", rows: [header, ...plain] }, note };
}

/** A table row whose URL cell can list any number of the row's URLs. */
interface FlexRow {
  /** The row with its first `k` URLs listed. */
  build: (k: number) => Cell[];
  /** URLs that can be listed; 0 for a row without a URL list. */
  avail: number;
  /** URLs the row stands for: more than `avail` when not all of them were loaded. */
  total: number;
}

interface FlexSpec {
  /** Name of the list in the "cut" note. */
  label: string;
  caption: string;
  header: Cell[];
  rows: FlexRow[];
}

interface Planned {
  rows: Cell[][];
  /** Says how many rows are shown when rows were left out. */
  note: string | null;
  /** A kept row lists fewer URLs than it stands for. */
  hiddenUrls: boolean;
}

function fixedSpec(spec: FlexSpec, urls: number): TableSpec {
  return { label: spec.label, caption: spec.caption, header: spec.header, rows: spec.rows.map((r) => r.build(Math.min(r.avail, urls))) };
}

/**
 * Shares one character budget between the data tables of a message, in two passes. Rows first, one row per table in
 * turns, each with up to SAFE_URLS_PER_CELL URLs, so a cell never lists fewer than the message did before the cells
 * were opened up. Then one more URL per row in turns (at most `maxUrls` in a cell) until nothing more fits. Tables
 * earlier in `specs` are served first in each turn. `maxRows`: data rows of all the tables together, for tables that
 * end up as the groups of one table.
 */
function planTables(specs: FlexSpec[], budget: number, maxUrls: number, maxRows: number = Number.MAX_SAFE_INTEGER): Planned[] {
  const cap = (r: FlexRow): number => Math.min(r.avail, maxUrls);
  const kept: { row: FlexRow; k: number; chars: number }[][] = specs.map(() => []);
  let left = budget;
  for (const s of specs) if (s.rows.length > 0) left -= rowChars(s.header);

  const open = specs.map((s) => s.rows.length > 0);
  let total = 0;
  while (open.some(Boolean)) {
    specs.forEach((s, i) => {
      if (!open[i]) return;
      const at = kept[i].length;
      if (at >= s.rows.length || at >= MAX_TABLE_ROWS || total >= maxRows) {
        open[i] = false;
        return;
      }
      const row = s.rows[at];
      const k = Math.min(SAFE_URLS_PER_CELL, cap(row));
      const chars = rowChars(row.build(k));
      // The first row is always kept: a table needs at least one data row.
      if (at > 0 && chars > left) {
        open[i] = false;
        return;
      }
      kept[i].push({ row, k, chars });
      left -= chars;
      total += 1;
    });
  }

  let grew = true;
  while (grew) {
    grew = false;
    for (const rows of kept) {
      for (const e of rows) {
        if (e.k >= cap(e.row)) continue;
        const chars = rowChars(e.row.build(e.k + 1));
        if (chars - e.chars > left) continue;
        left -= chars - e.chars;
        e.k += 1;
        e.chars = chars;
        grew = true;
      }
    }
  }

  return specs.map((s, i) => ({
    rows: kept[i].map((e) => e.row.build(e.k)),
    note: kept[i].length < s.rows.length ? `${s.label}: แสดง ${kept[i].length} จาก ${s.rows.length} รายการ ดูทั้งหมดในรายงาน` : null,
    hiddenUrls: kept[i].some((e) => e.row.avail > 0 && e.row.total > e.k),
  }));
}

function plannedTable(spec: FlexSpec, p: Planned): SlackBlock | null {
  if (p.rows.length === 0) return null;
  return { type: "data_table", caption: spec.caption, page_size: 10, rows: [spec.header, ...p.rows] };
}

function sameBlocks(a: SlackBlock[], b: SlackBlock[]): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

// ---------- shared blocks ----------

interface Figure {
  label: string;
  value: string;
}

function headerBlock(text: string): SlackBlock {
  return { type: "header", text: { type: "plain_text", text: cut(text, MAX_HEADER_CHARS), emoji: true } };
}

function fieldsSection(figures: Figure[]): SlackBlock {
  return {
    type: "section",
    fields: figures.slice(0, 10).map((f) => ({ type: "mrkdwn", text: cut(`*${f.label}*\n${f.value}`, MAX_FIELD_CHARS) })),
  };
}

function textSection(text: string): SlackBlock {
  return { type: "section", text: { type: "mrkdwn", text: cut(text, MAX_SECTION_CHARS) } };
}

function card(f: Figure): SlackBlock {
  return {
    type: "card",
    title: { type: "plain_text", text: cut(f.value, MAX_CARD_CHARS) },
    subtitle: { type: "plain_text", text: cut(f.label, MAX_CARD_CHARS) },
  };
}

/**
 * Rows of cards: at most five rows of three cards (Slack's limit for a layout). `fallback` is what a client that
 * cannot show the layout shows instead. The label is shown above the cards only when `labelVisible`.
 */
function cardLayout(rows: Figure[][], fallback: SlackBlock[], label: string = "สรุปผล", labelVisible: boolean = false): SlackBlock {
  return {
    type: "layout",
    label: cut(label, MAX_CARD_CHARS),
    is_label_visible: labelVisible,
    rows: rows
      .filter((row) => row.length > 0)
      .slice(0, 5)
      .map((row) => ({ items: row.slice(0, 3).map((f) => ({ block: card(f) })) })),
    fallback,
  };
}

function contextBlock(texts: string[]): SlackBlock | null {
  const elements = texts
    .filter((t) => t.length > 0)
    .slice(0, 10)
    .map((t) => ({ type: "mrkdwn", text: cut(t, MAX_SECTION_CHARS) }));
  return elements.length ? { type: "context", elements } : null;
}

function reportHost(appUrl: string): string {
  return appUrl.replace(/^https?:\/\//, "").replace(/\/+$/, "");
}

/**
 * Under the tables when a row lists fewer URLs than it stands for: why, and where every URL is. The files are the
 * CSV exports of the report page (they need a Mars login in the browser); `issues` has every URL that still has a
 * problem, `broken` every page that holds a broken link.
 */
function hiddenUrlsNote(monitorId: string, appUrl: string | null, files: { issues: boolean; broken: boolean }): string {
  const links: string[] = [];
  if (appUrl) {
    const base = `https://${reportHost(appUrl)}/api/website-monitor/links/${encodeURIComponent(monitorId)}/audit/export?type=`;
    if (files.issues) links.push(`<${base}issues|ไฟล์ทุก URL ที่ยังมีปัญหา (CSV)>`);
    if (files.broken) links.push(`<${base}broken-links|ไฟล์ Broken Links ทุกหน้า (CSV)>`);
  }
  return links.length ? `${HIDDEN_URLS_LEAD} ดูครบทุก URL: ${links.join(" · ")}` : `${HIDDEN_URLS_LEAD} ดูทั้งหมดในรายงาน`;
}

// ---------- broken links rows ----------

const BROKEN_LABEL = "Broken Links";
const BROKEN_CAPTION = "Broken Links (ต้องแก้ที่หน้าไหน)";
// The first column is the one that names the row.
const BROKEN_HEADER: Cell[] = [
  rawText("Broken Link"),
  rawText("สถานะ"),
  rawText("อยู่ในหน้า"),
  rawText("ใหม่"),
  rawText("สาเหตุ"),
  rawText("แนะนำให้ทำ"),
];

/** The first `k` pages that link to a broken URL, and how many more pages there are. */
function sourceCell(pages: string[], inlinkCount: number, k: number, siteHost: string | null): Cell {
  const shown = pages.slice(0, k);
  const parts: RichPart[] = [];
  shown.forEach((url, i) => {
    if (i > 0) parts.push({ kind: "text", text: ", " });
    parts.push({ kind: "link", url, text: urlLabel(url, siteHost) });
  });
  const more = inlinkCount - shown.length;
  if (more > 0) parts.push({ kind: "text", text: ` และอีก ${fmt(more)} หน้า` });
  return richText(parts);
}

/** A row of a broken link: `cells` puts the cell of the pages that hold the link among the other cells of the row. */
function brokenFlexRow(t: MessageTarget, siteHost: string | null, cells: (source: Cell) => Cell[]): FlexRow {
  const pages = t.sources.filter((s) => s.url).map((s) => s.url);
  if (pages.length === 0) return { build: () => cells(rawText(NO_SOURCE_TEXT)), avail: 0, total: 0 };
  // A link in the menu or the footer is on every page: one fix in the template, so the pages are not listed.
  if (isTemplateTarget(t)) return { build: () => cells(rawText(`เมนู/ส่วนท้ายของเว็บ (${t.inlinkCount} หน้า) แก้ที่ template ครั้งเดียว`)), avail: 0, total: 0 };
  return { build: (k) => cells(sourceCell(pages, t.inlinkCount, k, siteHost)), avail: pages.length, total: Math.max(t.inlinkCount, pages.length) };
}

function brokenRow(t: MessageTarget, siteHost: string | null): FlexRow {
  return brokenFlexRow(t, siteHost, (source) => [
    richText([{ kind: "link", url: t.url, text: urlLabel(t.url, siteHost) }]),
    rawText(brokenStatusText(t.httpStatus, t.error)),
    source,
    rawText(t.isNew ? "ใหม่" : "-"),
    rawText(brokenCause(t.httpStatus, t.error)),
    rawText(brokenAdvice(t.httpStatus, t.error)),
  ]);
}

function brokenSpec(targets: MessageTarget[], siteUrl: string): FlexSpec {
  const siteHost = siteHostOf(siteUrl);
  return {
    label: BROKEN_LABEL,
    caption: BROKEN_CAPTION,
    header: BROKEN_HEADER,
    rows: sortTargets(targets).map((t) => brokenRow(t, siteHost)),
  };
}

// ---------- site audit ----------

const LEVEL_LABEL: Record<AuditLevel, string> = { error: "Error", warning: "Warning", notice: "Notice" };

const AUDIT_TABLE_LABEL = "ตาราง";
const AUDIT_TABLE_CAPTION = "Broken Links และปัญหาแยกตามประเภทปัญหา";
/**
 * One table for the whole message, four columns so that Slack shows it without cutting much. The first column says
 * which of the five groups a row belongs to. The cause and what to do are not in the table: they are the list under it.
 */
const AUDIT_HEADER: Cell[] = [rawText("กลุ่ม"), rawText("ปัญหา / ลิงก์"), rawText("ระดับ / จำนวน"), rawText("URL ที่พบ / อยู่ในหน้า")];
const SEE_BROKEN_ROWS = "ดูแถวกลุ่ม Broken Links";
const HEALTHY_TEXT = "เว็บปกติ ไม่มีปัญหาที่ต้องแก้";
const NO_ROWS_TEXT = "ไม่พบ Broken Links และไม่พบปัญหา";
const OPEN_REPORT_TEXT = "เปิดรายงานใน Mars";
const DETAILS_TITLE = "สาเหตุและแนะนำให้ทำ";
const WATCH_TITLE = "ข้อควรระวัง: สาเหตุและแนะนำให้ทำ";
const ADVICE_LABEL = "แนะนำให้ทำ:";
/** The list of causes under the table: at most this many items and this many characters (a section allows 3,000). */
const MAX_DETAIL_ITEMS = 8;
const MAX_DETAILS_CHARS = 2800;

/** The first `k` URLs of a rule, and how many more there are. */
function urlCell(r: AuditMessageRule, k: number): Cell {
  const shown = r.urls.slice(0, k);
  if (shown.length === 0) return rawText("-");
  const parts: RichPart[] = [];
  shown.forEach((u, i) => {
    if (i > 0) parts.push({ kind: "text", text: ", " });
    parts.push({ kind: "link", url: u, text: urlLabel(u, null) });
  });
  if (r.count > shown.length) parts.push({ kind: "text", text: ` และอีก ${fmt(r.count - shown.length)}` });
  return richText(parts);
}

function levelCell(level: string, count: number): Cell {
  return rawText(`${LEVEL_LABEL[level as AuditLevel] ?? level} · ${fmt(count)} URL`);
}

/** Group "Broken Links": the link, its status (that it is new, and how many pages hold it), and which pages. */
function brokenGroupRow(t: MessageTarget, siteHost: string | null): FlexRow {
  const status = brokenStatusText(t.httpStatus, t.error);
  return brokenFlexRow(t, siteHost, (source) => [
    rawText(BROKEN_LABEL),
    richText([{ kind: "link", url: t.url, text: urlLabel(t.url, siteHost) }]),
    rawText(`${t.isNew ? `${status} · ใหม่` : status} · ${fmt(Math.max(0, t.inlinkCount))} หน้า`),
    source,
  ]);
}

/**
 * Groups "new", "already there" and "fixed": one rule of the part with its URLs. `seeBroken`: the pages of this rule
 * are in the rows of the Broken Links group, so they are not listed twice.
 */
function partRow(part: AuditWeekPart, r: AuditMessageRule, seeBroken: boolean): FlexRow {
  const def = AUDIT_RULE_BY_ID[r.rule];
  const lead: Cell[] = [rawText(PART_TITLE[part]), rawText(def?.title ?? r.rule), levelCell(r.level, r.count)];
  if (part !== "fixed" && seeBroken) return { build: () => [...lead, rawText(SEE_BROKEN_ROWS)], avail: 0, total: 0 };
  return { build: (k) => [...lead, urlCell(r, k)], avail: r.urls.length, total: Math.max(r.count, r.urls.length) };
}

/** Group "all problems": one row per type of problem that is open now, with how its number splits over the other groups. */
function allRow(l: RuleLine): Cell[] {
  const def = AUDIT_RULE_BY_ID[l.rule];
  return [
    rawText(REPORT_TITLE),
    rawText(def?.title ?? l.rule),
    levelCell(l.level, l.now),
    rawText(`${PART_SHORT.fresh} ${fmt(l.fresh)} · ${PART_SHORT.open} ${fmt(l.open)} · ${PART_SHORT.fixed} ${fmt(l.fixed)}`),
  ];
}

/**
 * The list in words under the table: why each thing that is open now happens and what to do about it. The broken
 * links first (one item per kind of failure), then the problems by type in the order of the table. Whole items only:
 * what does not fit is counted in a last line. Null when nothing is open.
 */
function detailsText(input: AuditMessageInput, broken: BrokenLinksReport | null, allUrl: string | null): string | null {
  const items: string[] = [];
  if (broken) {
    const kinds = new Map<string, { status: string; cause: string; advice: string; n: number }>();
    for (const t of sortTargets(broken.targets)) {
      const cause = brokenCause(t.httpStatus, t.error);
      const advice = brokenAdvice(t.httpStatus, t.error);
      const key = `${cause}\n${advice}`;
      const kind = kinds.get(key);
      if (kind) kind.n += 1;
      else kinds.set(key, { status: brokenStatusText(t.httpStatus, t.error), cause, advice, n: 1 });
    }
    for (const k of Array.from(kinds.values())) {
      items.push(`• *${BROKEN_LABEL} ${esc(k.status)}* (${fmt(k.n)} ลิงก์): ${esc(k.cause)} *${ADVICE_LABEL}* ${esc(k.advice)}`);
    }
  }
  for (const l of ruleLines(input.week)) {
    if (l.now <= 0) continue;
    const def = AUDIT_RULE_BY_ID[l.rule];
    const cause = auditCauseOf(l.rule);
    const fix = def?.fix;
    if (!cause && !fix) continue;
    const head = `• *${esc(def?.title ?? l.rule)}* (${LEVEL_LABEL[l.level] ?? l.level} · ${fmt(l.now)} URL):`;
    items.push([head, cause ? esc(cause) : "", fix ? `*${ADVICE_LABEL}* ${esc(fix)}` : ""].filter((x) => x.length > 0).join(" "));
  }
  if (items.length === 0) return null;

  const lines: string[] = [`*${isHealthy(input) ? WATCH_TITLE : DETAILS_TITLE}*`];
  let chars = lines[0].length;
  let shown = 0;
  for (const item of items) {
    if (shown >= MAX_DETAIL_ITEMS || chars + 1 + item.length > MAX_DETAILS_CHARS) break;
    lines.push(item);
    chars += 1 + item.length;
    shown += 1;
  }
  const more = items.length - shown;
  if (more > 0) lines.push(`และอีก ${fmt(more)} ข้อ ดูสาเหตุครบทุกข้อใน${allUrl ? ` <${allUrl}|${REPORT_TITLE}>` : "รายงาน"}`);
  return lines.join("\n");
}

/**
 * The Slack layouts of one site audit. Same facts as auditMessage.
 *
 * One message of text and one table: the name of the site, a grey line (the site, what the scan is compared with), a
 * summary in words with the five totals (each a link to its tab of the issues card in Mars), one table, the notes of
 * the table, the causes and what to do as a list, and the link to the report. The rows of the table, in this order:
 * the Broken Links (where to fix each), the new problems, the ones that were already there, the ones that were fixed,
 * and all problems by type (one row per type that is open now). A site with nothing to fix (isHealthy) gets the same
 * message with a line that says so.
 */
export function auditBlockTiers(input: AuditMessageInput, appUrl: string | null): SlackBlockTiers {
  const { monitor, week } = input;
  const totals = weekTotals(week);
  const broken = input.broken && input.broken.targets.length > 0 ? input.broken : null;
  const compact = (blocks: (SlackBlock | null)[]): SlackBlock[] => blocks.filter((b): b is SlackBlock => b !== null);
  const named = (name: string, n: number, tab?: IssuesTab): string => {
    const url = reportUrl(appUrl, monitor.id, tab);
    return `${url ? `<${url}|${name}>` : `*${name}*`} ${fmt(n)}`;
  };

  // ----- the name of the site, the grey line, the summary in words and the five totals -----
  const header = headerBlock(`SITE AUDIT · ${monitor.name}`);
  const about = contextBlock([`${esc(monitor.url)} · ${sinceLine(week)}`]);
  const openNow = input.errors + input.warnings + input.notices;
  const below: string[] = [];
  if (input.warnings > 0) below.push(`Warning ${fmt(input.warnings)}`);
  if (input.notices > 0) below.push(`Notice ${fmt(input.notices)}`);
  let lead: string;
  if (isHealthy(input)) {
    lead = `:white_check_mark: *${HEALTHY_TEXT}*${below.length ? ` มีข้อควรระวัง ${below.join(" · ")}` : ""}`;
  } else {
    const must: string[] = [];
    if (broken) must.push(`*${BROKEN_LABEL} ${fmt(broken.targets.length)} ลิงก์*`);
    if (input.errors > 0) must.push(`*ปัญหาระดับ Error ${fmt(input.errors)} รายการ*`);
    // Spaces around the bold parts: Slack shows *bold* only at a word boundary.
    lead = `ตอนนี้พบ${must.length ? ` ${must.join(" และ ")} ` : "ปัญหา"}ที่ต้องแก้${below.length ? ` ส่วน ${below.join(" · ")} เป็นข้อควรระวัง` : ""}`;
  }
  const summary = textSection(
    [
      lead,
      [
        named(BROKEN_LABEL, broken ? broken.targets.length : 0),
        ...WEEK_PARTS.map((part) => named(PART_TITLE[part], totals[part].total, PART_TAB[part])),
        named(REPORT_TITLE, openNow, "all"),
      ].join(" · "),
    ].join("\n"),
  );

  // ----- the rows of the table, group by group -----
  const siteHost = siteHostOf(monitor.url);
  const group = (label: string, rows: FlexRow[]): FlexSpec => ({ label, caption: label, header: [], rows });
  // Served in this order when room is short, and shown in this order.
  const groups: FlexSpec[] = [
    group(BROKEN_LABEL, broken ? sortTargets(broken.targets).map((t) => brokenGroupRow(t, siteHost)) : []),
    ...WEEK_PARTS.map((part) =>
      group(
        PART_TITLE[part],
        week[part].map((r) => partRow(part, r, broken !== null && r.rule === "links_to_broken")),
      ),
    ),
  ];
  // The problems that are open now; a rule that is fixed everywhere is in the group of the fixed ones.
  const allRows = ruleLines(week)
    .filter((l) => l.now > 0)
    .map(allRow);
  // Sized first: the rows of all problems have no URL list, the other groups share what is left.
  const all = fitRows({ label: REPORT_TITLE, caption: REPORT_TITLE, header: [], rows: allRows }, ALL_ROWS_BUDGET);
  let allChars = rowChars(AUDIT_HEADER);
  for (const row of all.rows) allChars += rowChars(row);

  // The table with at most `maxUrls` URLs in a cell.
  const table = (maxUrls: number) => {
    const planned = planTables(groups, TABLES_BUDGET - allChars, maxUrls, MAX_TABLE_ROWS - all.rows.length);
    const byGroup: Cell[][][] = [...planned.map((p) => p.rows), all.rows];
    const rows: Cell[][] = [];
    for (const g of byGroup) rows.push(...g);
    const hidden = (i: number): boolean => planned[i].hiddenUrls;
    const hiddenNote = planned.some((p) => p.hiddenUrls) ? hiddenUrlsNote(monitor.id, appUrl, { issues: hidden(1) || hidden(2), broken: hidden(0) }) : null;
    return { rows, byGroup, hiddenNote, notes: [...planned.map((p) => p.note), all.note, hiddenNote] };
  };
  const dataTable = (rows: Cell[][]): SlackBlock | null =>
    rows.length > 0 ? { type: "data_table", caption: AUDIT_TABLE_CAPTION, page_size: 10, rows: [AUDIT_HEADER, ...rows] } : null;

  // ----- under the table: its notes, the causes in words, the link to the report -----
  const scanNotes: string[] = [goneLine(week)];
  if (input.truncated) scanNotes.push("สแกนไม่ครบทุกหน้า (ถึงจำนวนสูงสุดของการสแกน 1 รอบ)");
  const context = (notes: (string | null)[]): SlackBlock | null => contextBlock([...scanNotes, notes.filter((n): n is string => n !== null).join("\n")]);
  const detailsBody = detailsText(input, broken, reportUrl(appUrl, monitor.id, "all"));
  const details = detailsBody ? textSection(detailsBody) : null;
  const openReport = reportUrl(appUrl, monitor.id);
  const reportLink = openReport ? textSection(`→ <${openReport}|${OPEN_REPORT_TEXT}>`) : null;
  const message = (tableBlock: SlackBlock | null, notes: (string | null)[]): SlackBlock[] =>
    compact([header, about, summary, tableBlock, context(notes), details, reportLink]);

  const full = table(MAX_RULE_URLS);
  const safe = table(SAFE_URLS_PER_CELL);
  if (full.rows.length === 0) return [message(textSection(NO_ROWS_TEXT), [])];

  const legacy = legacyGroupsTable(AUDIT_TABLE_LABEL, AUDIT_HEADER, safe.byGroup, LEGACY_BUDGET);
  const tier1 = message(dataTable(full.rows), full.notes);
  const tierSafe = message(dataTable(safe.rows), safe.notes);
  // The legacy table has the rows of the form with 3 URLs in a cell, so it says the same about the URLs it does not list.
  const tierLegacy = message(legacy.block, [legacy.note, safe.hiddenNote]);
  return sameBlocks(tier1, tierSafe) ? [tier1, tierLegacy] : [tier1, tierSafe, tierLegacy];
}

// ---------- broken links ----------

/** The Slack layouts of a broken-link report. Same facts as brokenLinksMessage. */
export function brokenLinksBlockTiers(report: BrokenLinksReport, appUrl: string | null): SlackBlockTiers {
  const { monitor } = report;
  const figures: Figure[] = [
    { label: BROKEN_LABEL, value: fmt(report.targets.length) },
    { label: "ใหม่", value: fmt(report.newCount) },
    { label: "แก้แล้ว", value: fmt(report.fixedCount) },
    { label: "หน้าที่ได้รับผล", value: fmt(report.pagesAffected) },
    { label: "หน้าที่สแกน", value: fmt(report.pagesScanned) },
  ];
  const fields = fieldsSection(figures);
  const header = headerBlock(`BROKEN LINKS · ${monitor.name}`);
  const link = openLink(monitor.id, appUrl);
  const context = (note: string | null): SlackBlock | null => contextBlock([...(note ? [note] : []), esc(monitor.url), link ?? ""]);
  const compact = (blocks: (SlackBlock | null)[]): SlackBlock[] => blocks.filter((b): b is SlackBlock => b !== null);

  const spec = brokenSpec(report.targets, monitor.url);
  const table = (maxUrls: number): { block: SlackBlock | null; note: string | null } => {
    const p = planTables([spec], TABLES_BUDGET, maxUrls)[0];
    const notes = [p.note, p.hiddenUrls ? hiddenUrlsNote(monitor.id, appUrl, { issues: false, broken: true }) : null].filter((n): n is string => n !== null);
    return { block: plannedTable(spec, p), note: notes.length ? notes.join("\n") : null };
  };
  // Every page that fits, then the form with at most 3 pages in a cell that Slack is known to accept.
  const full = table(MAX_RULE_URLS);
  const safe = table(SAFE_URLS_PER_CELL);
  const legacy = legacyTable(fixedSpec(spec, SAFE_URLS_PER_CELL), LEGACY_BUDGET);

  const tier2 = compact([header, fields, full.block, context(full.note)]);
  const tierSafe = compact([header, fields, safe.block, context(safe.note)]);
  const tiers: SlackBlockTiers = [compact([header, cardLayout([figures.slice(0, 3), figures.slice(3, 5)], [fields]), full.block, context(full.note)]), tier2];
  if (!sameBlocks(tier2, tierSafe)) tiers.push(tierSafe);
  tiers.push(compact([header, fields, legacy.block, context(legacy.note)]));
  return tiers;
}
