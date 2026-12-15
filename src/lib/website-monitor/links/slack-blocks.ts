/**
 * Website Monitor: the Slack Block Kit layouts of the scan messages (site audit and broken links). Pure.
 *
 * Each builder returns tiers, richest layout first. The sender tries them in turn and falls back to the plain text of
 * audit-message.ts / message.ts, so every tier is a complete message on its own:
 *   1. header + layout of cards + charts + data tables
 *   2. header + section with fields + data tables
 *   3. the same with at most 3 URLs in a cell (the form Slack is known to accept; left out when it would be the same)
 *   4. header + section with fields + one legacy table (+ the rest as text sections)
 * The data tables hide nothing they have room for: every URL of a row is listed until the message reaches Slack's
 * size limit for tables; only then a row says how many more there are, and a note links to the files with all of them.
 * The site audit message is the issues card of the report page in every tier: the verdict, the SEO Health card (the
 * one of the Crawler page), then
 * all problems (with the cause of each and the Broken Links), the new ones, the ones already there and the fixed ones,
 * each heading with a link to its tab in Mars. A site with nothing to fix gets a short update with what to keep an eye
 * on instead. A message holds at most two charts (the Health score of the latest rounds, or a pie of the levels when
 * there is one round only, and a bar chart of the three groups) and at most 20,000 characters of data tables in total.
 * Scan messages never tag anyone.
 */
import type { SlackBlock, SlackBlockTiers } from "../slack";
import { MAX_RULE_URLS, type AuditMessageInput, type AuditMessageRule, type AuditWeekPart } from "./audit-model";
import { auditCauseOf } from "./audit-cause";
import {
  LEVELS,
  LEVEL_NAME,
  PART_SHORT,
  PART_TAB,
  PART_TITLE,
  REPORT_TITLE,
  WEEK_PARTS,
  freshCountOf,
  goneLine,
  healthHistoryPoints,
  healthScoreText,
  isHealthy,
  levelShares,
  partEmptyText,
  partTotals,
  reportUrl,
  ruleLines,
  sinceLine,
  textBars,
  watchRules,
  weekTotals,
  type IssuesTab,
  type PartTotals,
  type RuleLine,
} from "./audit-report";
import { AUDIT_RULE_BY_ID, type AuditLevel } from "./audit-types";
import { brokenAdvice, brokenCause, brokenStatusText } from "./labels";
import {
  MAX_SOURCES_PER_TARGET,
  esc,
  escUrl,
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
const MAX_CHART_TITLE_CHARS = 50;
/** Rules listed per part where a part is a text list (tier 3). */
const MAX_RULES_IN_TEXT_LIST = 5;

/** Slack allows 20,000 characters of data tables in a message; the rest is headroom for how Slack counts them. */
const TABLES_BUDGET = 18500;
/** Data rows of one data table (Slack allows 200). */
const MAX_TABLE_ROWS = 150;
/**
 * The table of all problems by rule has no URL list: it is sized first, the other tables share what is left. Every
 * rule this code knows, each with its cause and what to do, is about 7,000 characters.
 */
const MATRIX_BUDGET = { chars: 9000, rows: 60 };
/** Slack allows 10,000 characters of legacy tables in a message. */
const LEGACY_BUDGET = { chars: 9000, rows: 30 };
/** The broken links as text under the legacy table. */
const BROKEN_TEXT_CHARS = 2800;

const CUT_NOTE = "… ดูทั้งหมดในรายงาน";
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

function rawNumber(value: number): Cell {
  return { type: "raw_number", value, text: fmt(value) };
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

function dataTable(spec: TableSpec, budget: { chars: number; rows: number }): TableResult<SlackBlock> {
  if (spec.rows.length === 0) return { block: null, note: null };
  const fit = fitRows(spec, budget);
  return {
    block: { type: "data_table", caption: spec.caption, page_size: 10, rows: [spec.header, ...fit.rows] },
    note: fit.note,
  };
}

function legacyTable(spec: TableSpec, budget: { chars: number; rows: number }): TableResult<SlackBlock> {
  if (spec.rows.length === 0) return { block: null, note: null };
  const fit = fitRows(spec, budget);
  const plain = fit.rows.map((row) => row.map((c) => (c.type === "raw_number" ? rawText(String(c.text)) : c)));
  return { block: { type: "table", rows: [spec.header, ...plain] }, note: fit.note };
}

function tableChars(block: SlackBlock | null): number {
  if (!block) return 0;
  let n = 0;
  for (const row of block.rows as Cell[][]) n += rowChars(row);
  return n;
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
 * earlier in `specs` are served first in each turn.
 */
function planTables(specs: FlexSpec[], budget: number, maxUrls: number): Planned[] {
  const cap = (r: FlexRow): number => Math.min(r.avail, maxUrls);
  const kept: { row: FlexRow; k: number; chars: number }[][] = specs.map(() => []);
  let left = budget;
  for (const s of specs) if (s.rows.length > 0) left -= rowChars(s.header);

  const open = specs.map((s) => s.rows.length > 0);
  while (open.some(Boolean)) {
    specs.forEach((s, i) => {
      if (!open[i]) return;
      const at = kept[i].length;
      if (at >= s.rows.length || at >= MAX_TABLE_ROWS) {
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

/** Every figure, ten to a section: a section of Slack holds no more fields. */
function fieldsSections(figures: Figure[]): SlackBlock[] {
  const out: SlackBlock[] = [];
  for (let i = 0; i < figures.length; i += 10) out.push(fieldsSection(figures.slice(i, i + 10)));
  return out;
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

function brokenRow(t: MessageTarget, siteHost: string | null): FlexRow {
  const cells = (source: Cell): Cell[] => [
    richText([{ kind: "link", url: t.url, text: urlLabel(t.url, siteHost) }]),
    rawText(brokenStatusText(t.httpStatus, t.error)),
    source,
    rawText(t.isNew ? "ใหม่" : "-"),
    rawText(brokenCause(t.httpStatus, t.error)),
    rawText(brokenAdvice(t.httpStatus, t.error)),
  ];
  const pages = t.sources.filter((s) => s.url).map((s) => s.url);
  if (pages.length === 0) return { build: () => cells(rawText(NO_SOURCE_TEXT)), avail: 0, total: 0 };
  // A link in the menu or the footer is on every page: one fix in the template, so the pages are not listed.
  if (isTemplateTarget(t)) return { build: () => cells(rawText(`เมนู/ส่วนท้ายของเว็บ (${t.inlinkCount} หน้า) แก้ที่ template ครั้งเดียว`)), avail: 0, total: 0 };
  return { build: (k) => cells(sourceCell(pages, t.inlinkCount, k, siteHost)), avail: pages.length, total: Math.max(t.inlinkCount, pages.length) };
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

/** The broken links as numbered mrkdwn lines, whole lines only, at most BROKEN_TEXT_CHARS. */
function brokenText(targets: MessageTarget[], siteUrl: string): string {
  const siteHost = siteHostOf(siteUrl);
  const link = (url: string): string => (isHttp(url) ? `<${escUrl(url)}|${esc(urlLabel(url, siteHost))}>` : esc(urlLabel(url, siteHost)));
  const lines: string[] = [];
  sortTargets(targets).forEach((t, i) => {
    const real = t.sources.filter((s) => s.url);
    let where: string;
    if (real.length === 0) where = "ไม่มีหน้าไหนลิงก์มา";
    else if (isTemplateTarget(t)) where = `อยู่ในหน้า เมนู/ส่วนท้ายของเว็บ (${t.inlinkCount} หน้า)`;
    else where = `อยู่ในหน้า ${real.slice(0, MAX_SOURCES_PER_TARGET).map((s) => link(s.url)).join(", ")}`;
    lines.push(`${i + 1}. \`${esc(brokenStatusText(t.httpStatus, t.error))}\` ${link(t.url)} · ${where}`);
  });
  const heading = `*${BROKEN_CAPTION}*`;
  const kept: string[] = [];
  let used = heading.length + CUT_NOTE.length + 2;
  for (const l of lines) {
    if (used + l.length + 1 > BROKEN_TEXT_CHARS) break;
    kept.push(l);
    used += l.length + 1;
  }
  const out = [heading, ...kept];
  if (kept.length < lines.length) out.push(CUT_NOTE);
  return out.join("\n");
}

// ---------- site audit ----------

const LEVEL_LABEL: Record<AuditLevel, string> = { error: "Error", warning: "Warning", notice: "Notice" };

function scoreChange(now: number, prev: number | null): string {
  if (prev === null) return "";
  if (now > prev) return ` (ขึ้น ${now - prev})`;
  if (now < prev) return ` (ลง ${prev - now})`;
  return " (เท่าเดิม)";
}

function errorsChange(now: number, prev: number | null): string {
  if (prev === null || now === prev) return "";
  return now > prev ? ` (เพิ่ม ${fmt(now - prev)})` : ` (ลด ${fmt(prev - now)})`;
}

const ISSUES_HEADER: Cell[] = [rawText("ปัญหา"), rawText("ระดับ"), rawText("จำนวน URL"), rawText("URL ที่พบ")];
const FIXED_HEADER: Cell[] = [rawText("ปัญหา"), rawText("ระดับ"), rawText("จำนวน URL"), rawText("URL ที่แก้แล้ว")];
/** All problems, one row per rule: the counts of the tabs of the issues card, then why it happens and what to do. */
const MATRIX_HEADER: Cell[] = [
  rawText("ปัญหา"),
  rawText("ระดับ"),
  rawText("ทั้งหมด"),
  rawText(PART_SHORT.fresh),
  rawText(PART_SHORT.open),
  rawText(PART_SHORT.fixed),
  rawText("สาเหตุ"),
  rawText("แนะนำให้ทำ"),
];
const WATCH_HEADER: Cell[] = [
  rawText("ข้อควรระวัง"),
  rawText("ระดับ"),
  rawText("จำนวน URL"),
  rawText(PART_SHORT.fresh),
  rawText("สาเหตุ"),
  rawText("แนะนำให้ทำ"),
  rawText("URL ที่พบ"),
];
const SEE_BROKEN_TABLE = "ดูตาราง Broken Links";
const WATCH_TITLE = "ข้อควรระวัง";
const HEALTHY_TEXT = "เว็บปกติ ไม่มีปัญหาที่ต้องแก้";
const NO_WATCH_TEXT = "ไม่มีข้อควรระวัง";
const SEO_HEALTH_LABEL = "SEO Health";
const HEALTH_CHART_TITLE = "Health score แต่ละรอบสแกน";
const OPEN_REPORT_TEXT = "เปิดรายงานใน Mars";
const OPEN_TAB_TEXT = "เปิดดูใน Mars";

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

/** One rule of a part. `seeBroken`: the pages of this rule are in the Broken Links table, so they are not listed twice. */
function issueRow(part: AuditWeekPart, r: AuditMessageRule, seeBroken: boolean): FlexRow {
  const def = AUDIT_RULE_BY_ID[r.rule];
  const lead: Cell[] = [rawText(def?.title ?? r.rule), rawText(LEVEL_LABEL[r.level] ?? r.level), rawNumber(r.count)];
  if (part !== "fixed" && seeBroken) return { build: () => [...lead, rawText(SEE_BROKEN_TABLE)], avail: 0, total: 0 };
  return { build: (k) => [...lead, urlCell(r, k)], avail: r.urls.length, total: Math.max(r.count, r.urls.length) };
}

function matrixRow(l: RuleLine): Cell[] {
  const def = AUDIT_RULE_BY_ID[l.rule];
  return [
    rawText(def?.title ?? l.rule),
    rawText(LEVEL_LABEL[l.level] ?? l.level),
    rawNumber(l.now),
    rawNumber(l.fresh),
    rawNumber(l.open),
    rawNumber(l.fixed),
    rawText(auditCauseOf(l.rule) ?? "-"),
    rawText(def?.fix ?? "-"),
  ];
}

/** One thing to keep an eye on: how many URLs, how many of them are new, why it happens, what to do, where it is. */
function watchRow(r: AuditMessageRule, fresh: number): FlexRow {
  const def = AUDIT_RULE_BY_ID[r.rule];
  const lead: Cell[] = [
    rawText(def?.title ?? r.rule),
    rawText(LEVEL_LABEL[r.level] ?? r.level),
    rawNumber(r.count),
    rawNumber(fresh),
    rawText(auditCauseOf(r.rule) ?? "-"),
    rawText(def?.fix ?? "-"),
  ];
  return { build: (k) => [...lead, urlCell(r, k)], avail: r.urls.length, total: Math.max(r.count, r.urls.length) };
}

function levelSplit(t: PartTotals): string {
  return LEVELS.map((level) => `${LEVEL_NAME[level]} ${fmt(t[level])}`).join(" · ");
}

/** The rules of one part as text lines, for the layout that has one table only. */
function ruleList(rules: AuditMessageRule[]): string {
  const shown = rules.slice(0, MAX_RULES_IN_TEXT_LIST);
  const lines = shown.map((r) => `• ${esc(cut(AUDIT_RULE_BY_ID[r.rule]?.title ?? r.rule, MAX_CELL_CHARS))} (${LEVEL_LABEL[r.level] ?? r.level}): ${fmt(r.count)} URL`);
  if (rules.length > shown.length) lines.push(`… และอีก ${fmt(rules.length - shown.length)} ประเภท`);
  return lines.join("\n");
}

/**
 * The Slack layouts of one site audit. Same facts as auditMessage.
 *
 * A site with something to fix gets the issues card of the report page: the verdict, the SEO Health card (the one of
 * the Crawler page), then
 * 1. all problems (one row per rule with its cause and what to do, and the Broken Links with where to fix them),
 * 2. the new problems, 3. the ones that were already there, 4. the ones that were fixed. Every heading links to its
 * tab of the card in Mars. A site with nothing to fix (isHealthy) gets a short update: the site is fine, the SEO
 * Health card, and what to keep an eye on.
 */
export function auditBlockTiers(input: AuditMessageInput, appUrl: string | null): SlackBlockTiers {
  const { monitor, week } = input;
  const totals = weekTotals(week);
  const broken = input.broken && input.broken.targets.length > 0 ? input.broken : null;
  const health = input.health ?? null;
  const healthy = isHealthy(input);
  const compact = (blocks: (SlackBlock | null)[]): SlackBlock[] => blocks.filter((b): b is SlackBlock => b !== null);
  const divider: SlackBlock = { type: "divider" };
  const link = (text: string, tab?: IssuesTab): string => {
    const url = reportUrl(appUrl, monitor.id, tab);
    return url ? `<${url}|${text}>` : "";
  };
  const withLink = (text: string, tab: IssuesTab): string => {
    const l = link(OPEN_TAB_TEXT, tab);
    return l ? `${text} · ${l}` : text;
  };

  // ----- SEO Health: the figures of the card of the Crawler page -----
  const score: Figure = { label: "Health score", value: `${healthScoreText(input.healthScore)}${scoreChange(input.healthScore, input.previousHealthScore)}` };
  const figureRows: Figure[][] = [
    [
      score,
      ...(health && health.pages !== null ? [{ label: "หน้าที่สแกน", value: fmt(health.pages) }] : []),
      { label: "URL ทั้งหมด", value: fmt(input.internalUrls) },
    ],
    [
      { label: "Critical", value: `${fmt(input.errors)}${errorsChange(input.errors, input.previousErrors)}` },
      { label: "Warnings", value: fmt(input.warnings) },
      { label: "Notices", value: fmt(input.notices) },
    ],
    [
      { label: PART_TITLE.fresh, value: fmt(totals.fresh.total) },
      { label: PART_SHORT.fixed, value: fmt(totals.fixed.total) },
      { label: "Broken Links", value: fmt(broken ? broken.targets.length : 0) },
    ],
  ];
  const extra: Figure[] = [];
  if (health) {
    if (health.pagesAdded !== null) extra.push({ label: "หน้าเพิ่ม", value: fmt(health.pagesAdded) });
    if (health.pagesRemoved !== null) extra.push({ label: "หน้าที่หายไป", value: fmt(health.pagesRemoved) });
    if (health.maxDepth !== null) extra.push({ label: "ความลึกสูงสุด", value: `${fmt(health.maxDepth)} คลิก` });
    if (health.avgTtfbMs !== null) extra.push({ label: "เวลาตอบเฉลี่ย", value: `${fmt(health.avgTtfbMs)} ms` });
  }
  // A layout holds at most five rows of three cards.
  for (let i = 0; i < extra.length && figureRows.length < 5; i += 3) figureRows.push(extra.slice(i, i + 3));
  const fields = fieldsSections(figureRows.flat());
  const cards = cardLayout(figureRows, fields, SEO_HEALTH_LABEL, true);
  const header = headerBlock(`SITE AUDIT · ${monitor.name}`);

  // ----- the verdict: is there something to fix -----
  const watch = watchRules(week);
  const watchTotals = partTotals(watch);
  const mustFix = Math.max(input.errors, totals.fresh.error + totals.open.error);
  const verdictLines: string[] = [];
  if (healthy) {
    verdictLines.push(`:white_check_mark: *${HEALTHY_TEXT}*`);
    verdictLines.push(
      watch.length > 0
        ? `มี${WATCH_TITLE} ${fmt(watchTotals.total)} รายการ (Warnings ${fmt(watchTotals.warning)} · Notices ${fmt(watchTotals.notice)}) ยังไม่ต้องแก้ทันที รายการอยู่ด้านล่าง`
        : NO_WATCH_TEXT,
    );
  } else {
    const what: string[] = [];
    if (mustFix > 0) what.push(`มีปัญหาที่ต้องแก้ ${fmt(mustFix)} รายการ`);
    if (broken) what.push(`Broken Links ${fmt(broken.targets.length)} ลิงก์`);
    verdictLines.push(`:red_circle: *${what.join(" · ")}*`);
    verdictLines.push(`${WATCH_TITLE}: Warnings ${fmt(input.warnings)} · Notices ${fmt(input.notices)}`);
  }
  const openReport = link(OPEN_REPORT_TEXT);
  if (openReport) verdictLines.push(openReport);
  const verdict = textSection(verdictLines.join("\n"));

  // ----- charts: at most two in a message -----
  const historyPoints = healthHistoryPoints(health ? health.history : []);
  const healthChart: SlackBlock | null =
    historyPoints.length > 0
      ? {
          type: "data_visualization",
          title: cut(HEALTH_CHART_TITLE, MAX_CHART_TITLE_CHARS),
          chart: {
            type: "bar",
            series: [{ name: "Health score", data: historyPoints }],
            axis_config: { categories: historyPoints.map((p) => p.label), y_label: "Health score" },
          },
        }
      : null;
  const partBars = WEEK_PARTS.map((p) => ({ label: PART_SHORT[p], value: totals[p].total }));
  const series = LEVELS.map((level) => ({
    name: LEVEL_NAME[level],
    data: WEEK_PARTS.map((p) => ({ label: PART_SHORT[p], value: totals[p][level] })),
  })).filter((s) => s.data.some((d) => d.value > 0));
  const barChart: SlackBlock | null =
    series.length > 0
      ? {
          type: "data_visualization",
          title: cut("ปัญหาแยกตามสถานะ", MAX_CHART_TITLE_CHARS),
          chart: { type: "bar", series, axis_config: { categories: WEEK_PARTS.map((p) => PART_SHORT[p]), y_label: "จำนวนรายการ" } },
        }
      : null;
  const shares = levelShares(input.errors, input.warnings, input.notices);
  const segments = shares.filter((s) => s.value > 0).map((s) => ({ label: LEVEL_NAME[s.level], value: s.value }));
  // The pie of the levels only when the Health score chart is not there: a message holds two charts.
  const pie: SlackBlock | null =
    healthChart === null && segments.length >= 2
      ? { type: "data_visualization", title: cut("สัดส่วนปัญหาที่เปิดอยู่", MAX_CHART_TITLE_CHARS), chart: { type: "pie", segments } }
      : null;
  const barsText = textSection(textBars(partBars).join("\n"));

  // ----- notes under the message -----
  const lead: string[] = [sinceLine(week), goneLine(week)];
  if (input.truncated) lead.push("สแกนไม่ครบทุกหน้า (ถึงจำนวนสูงสุดของการสแกน 1 รอบ)");
  const context = (notes: (string | null)[]): SlackBlock | null =>
    contextBlock([...lead, notes.filter((n): n is string => n !== null).join("\n"), esc(monitor.url), openReport]);

  // ----- nothing to fix: the short update -----
  if (healthy) {
    const watchSpec: FlexSpec = {
      label: WATCH_TITLE,
      caption: WATCH_TITLE,
      header: WATCH_HEADER,
      rows: watch.map((r) => watchRow(r, freshCountOf(week, r.rule))),
    };
    const watchHeading = textSection(
      watch.length > 0
        ? `${withLink(`*${WATCH_TITLE}* · ${fmt(watchTotals.total)} รายการ`, "all")}\nWarnings ${fmt(watchTotals.warning)} · Notices ${fmt(watchTotals.notice)}`
        : `*${WATCH_TITLE}*\n${NO_WATCH_TEXT}`,
    );
    const changes: string[] = [];
    if (totals.fresh.total > 0) changes.push(withLink(`${PART_TITLE.fresh} ${fmt(totals.fresh.total)} รายการ`, "new"));
    if (totals.fixed.total > 0) changes.push(withLink(`${PART_TITLE.fixed} ${fmt(totals.fixed.total)} รายการ`, "fixed"));
    const changeLine = changes.length > 0 ? textSection(changes.join("\n")) : null;
    const watchTable = (maxUrls: number) => {
      const p = planTables([watchSpec], TABLES_BUDGET, maxUrls)[0];
      return {
        block: plannedTable(watchSpec, p),
        context: context([p.note, p.hiddenUrls ? hiddenUrlsNote(monitor.id, appUrl, { issues: true, broken: false }) : null]),
      };
    };
    const full = watchTable(MAX_RULE_URLS);
    const safe = watchTable(SAFE_URLS_PER_CELL);
    const legacy = legacyTable(fixedSpec(watchSpec, SAFE_URLS_PER_CELL), LEGACY_BUDGET);
    const tier1 = compact([header, verdict, cards, healthChart, divider, watchHeading, full.block, changeLine, full.context]);
    const tier2 = compact([header, verdict, ...fields, divider, watchHeading, full.block, changeLine, full.context]);
    const tierSafe = compact([header, verdict, ...fields, divider, watchHeading, safe.block, changeLine, safe.context]);
    const tierLegacy = compact([header, verdict, ...fields, divider, watchHeading, legacy.block, changeLine, context([legacy.note])]);
    return sameBlocks(tier2, tierSafe) ? [tier1, tier2, tierLegacy] : [tier1, tier2, tierSafe, tierLegacy];
  }

  // ----- part 1: all problems -----
  const openNow = input.errors + input.warnings + input.notices;
  const reportHeading = textSection(
    (openNow > 0
      ? `${withLink(`*1. ${REPORT_TITLE}* · ${fmt(openNow)} รายการ`, "all")}\n${shares.map((s) => `${LEVEL_NAME[s.level]} ${fmt(s.value)} (${s.percent}%)`).join(" · ")}`
      : `${withLink(`*1. ${REPORT_TITLE}*`, "all")}\nไม่พบปัญหาที่เปิดอยู่ตอนนี้`) + (broken ? "" : "\nไม่พบ Broken Links"),
  );
  const matrixSpec: TableSpec = {
    label: REPORT_TITLE,
    caption: `${REPORT_TITLE} แยกตามประเภทปัญหา`,
    header: MATRIX_HEADER,
    // The problems that are open now, as the first tab of the card; a rule that is fixed everywhere is in part 4.
    rows: ruleLines(week)
      .filter((l) => l.now > 0)
      .map(matrixRow),
  };
  const brokenTableSpec: FlexSpec = broken
    ? brokenSpec(broken.targets, monitor.url)
    : { label: BROKEN_LABEL, caption: BROKEN_CAPTION, header: BROKEN_HEADER, rows: [] };
  const matrixTable = dataTable(matrixSpec, MATRIX_BUDGET);

  // ----- parts 2 to 4: new, already there, fixed -----
  const partHeading = (part: AuditWeekPart, i: number): SlackBlock => {
    const t = totals[part];
    const title = `*${i + 2}. ${PART_TITLE[part]}*`;
    return textSection(
      week[part].length === 0 ? `${title}\n${partEmptyText(part, week)}` : `${withLink(`${title} · ${fmt(t.total)} รายการ`, PART_TAB[part])}\n${levelSplit(t)}`,
    );
  };
  const partSpec = (part: AuditWeekPart): FlexSpec => ({
    label: PART_SHORT[part],
    caption: PART_TITLE[part],
    header: part === "fixed" ? FIXED_HEADER : ISSUES_HEADER,
    rows: week[part].map((r) => issueRow(part, r, broken !== null && r.rule === "links_to_broken")),
  });
  // Served in this order: where to fix the broken links, the new problems, the ones already there, the fixed ones.
  const flexSpecs: FlexSpec[] = [brokenTableSpec, ...WEEK_PARTS.map(partSpec)];

  // The data tables with at most `maxUrls` URLs in a cell.
  const dataTables = (maxUrls: number) => {
    const planned = planTables(flexSpecs, TABLES_BUDGET - tableChars(matrixTable.block), maxUrls);
    const of = (part: AuditWeekPart): Planned => planned[1 + WEEK_PARTS.indexOf(part)];
    const parts: (SlackBlock | null)[] = [];
    WEEK_PARTS.forEach((part, i) => parts.push(divider, partHeading(part, i), plannedTable(partSpec(part), of(part))));
    return {
      parts,
      broken: plannedTable(brokenTableSpec, planned[0]),
      context: context([
        matrixTable.note,
        planned[0].note,
        ...WEEK_PARTS.map((part) => of(part).note),
        planned.some((p) => p.hiddenUrls)
          ? hiddenUrlsNote(monitor.id, appUrl, { issues: of("open").hiddenUrls || of("fresh").hiddenUrls, broken: planned[0].hiddenUrls })
          : null,
      ]),
    };
  };
  // Tiers 1 and 2 share the data tables: every URL that fits.
  const full = dataTables(MAX_RULE_URLS);
  const safe = dataTables(SAFE_URLS_PER_CELL);

  const tier1 = compact([header, verdict, cards, healthChart, divider, reportHeading, barChart, pie, matrixTable.block, full.broken, ...full.parts, full.context]);
  const tier2 = compact([header, verdict, ...fields, barsText, divider, reportHeading, matrixTable.block, full.broken, ...full.parts, full.context]);
  const tierSafe = compact([header, verdict, ...fields, barsText, divider, reportHeading, matrixTable.block, safe.broken, ...safe.parts, safe.context]);

  // Last tier: one legacy table (all problems by rule); the Broken Links and parts 2 to 4 are text.
  const textParts: (SlackBlock | null)[] = [];
  WEEK_PARTS.forEach((part, i) => {
    textParts.push(partHeading(part, i));
    if (week[part].length > 0) textParts.push(textSection(ruleList(week[part])));
  });
  const showMatrix = matrixSpec.rows.length > 0;
  const legacy = legacyTable(showMatrix ? matrixSpec : fixedSpec(brokenTableSpec, SAFE_URLS_PER_CELL), LEGACY_BUDGET);
  const tierLegacy = compact([
    header,
    verdict,
    ...fields,
    barsText,
    divider,
    reportHeading,
    legacy.block,
    showMatrix && broken ? textSection(brokenText(broken.targets, monitor.url)) : null,
    ...textParts,
    context([legacy.note]),
  ]);

  return sameBlocks(tier2, tierSafe) ? [tier1, tier2, tierLegacy] : [tier1, tier2, tierSafe, tierLegacy];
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
