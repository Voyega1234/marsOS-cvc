/**
 * Website Monitor: the Slack Block Kit layouts of the scan messages (site audit and broken links). Pure.
 *
 * Each builder returns tiers, richest layout first. The sender tries them in turn and falls back to the plain text of
 * audit-message.ts / message.ts, so every tier is a complete message on its own:
 *   1. header + layout of cards + pie chart + data tables
 *   2. header + section with fields + data tables
 *   3. header + section with fields + one legacy table (+ the broken links as one text section)
 * Scan messages never tag anyone.
 */
import type { SlackBlock, SlackBlockTiers } from "../slack";
import type { AuditMessageInput } from "./audit-model";
import { AUDIT_RULE_BY_ID, type AuditLevel } from "./audit-types";
import { brokenAdvice, brokenStatusText } from "./labels";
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
const MAX_URLS_PER_ISSUE_ROW = 3;

const ISSUES_BUDGET = { chars: 8000, rows: 30 };
const BROKEN_BUDGET = { chars: 9000, rows: 40 };
const LEGACY_BUDGET = { chars: 9000, rows: 30 };
/** The broken links as text under the legacy table. */
const BROKEN_TEXT_CHARS = 2800;

const CUT_NOTE = "… ดูทั้งหมดในรายงาน";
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
    if (p.kind === "link" && isHttp(p.url)) elements.push({ type: "link", url: p.url, text: cut(p.text, MAX_CELL_CHARS) });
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

/** Rows of cards, at most three per row. `fallback` is what a client that cannot show the layout shows instead. */
function cardLayout(rows: Figure[][], fallback: SlackBlock): SlackBlock {
  return {
    type: "layout",
    label: cut("สรุปผล", MAX_CARD_CHARS),
    is_label_visible: false,
    rows: rows.map((row) => ({ items: row.map((f) => ({ block: card(f) })) })),
    fallback: [fallback],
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

// ---------- broken links rows ----------

const BROKEN_HEADER: Cell[] = [
  rawText("สถานะ"),
  rawText("ลิงก์เสีย"),
  rawText("อยู่ในหน้า"),
  rawText("ใหม่"),
  rawText("แนะนำให้ทำ"),
];

function sourceCell(t: MessageTarget, siteHost: string | null): Cell {
  const real = t.sources.filter((s) => s.url);
  if (real.length === 0) return rawText(NO_SOURCE_TEXT);
  if (isTemplateTarget(t)) return rawText(`เมนู/ส่วนท้ายของเว็บ (${t.inlinkCount} หน้า) แก้ที่ template ครั้งเดียว`);
  const shown = real.slice(0, MAX_SOURCES_PER_TARGET);
  const parts: RichPart[] = [];
  shown.forEach((s, i) => {
    if (i > 0) parts.push({ kind: "text", text: ", " });
    parts.push({ kind: "link", url: s.url, text: urlLabel(s.url, siteHost) });
  });
  const more = t.inlinkCount - shown.length;
  if (more > 0) parts.push({ kind: "text", text: ` และอีก ${fmt(more)} หน้า` });
  return richText(parts);
}

function brokenRow(t: MessageTarget, siteHost: string | null): Cell[] {
  return [
    rawText(brokenStatusText(t.httpStatus, t.error)),
    richText([{ kind: "link", url: t.url, text: urlLabel(t.url, siteHost) }]),
    sourceCell(t, siteHost),
    rawText(t.isNew ? "ใหม่" : "-"),
    rawText(brokenAdvice(t.httpStatus, t.error)),
  ];
}

function brokenSpec(targets: MessageTarget[], siteUrl: string): TableSpec {
  const siteHost = siteHostOf(siteUrl);
  return {
    label: "ลิงก์เสีย",
    caption: "ลิงก์เสีย (ต้องแก้ที่หน้าไหน)",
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
  const heading = "*ลิงก์เสีย (ต้องแก้ที่หน้าไหน)*";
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

const ISSUES_HEADER: Cell[] = [
  rawText("ระดับ"),
  rawText("ปัญหา"),
  rawText("จำนวน URL"),
  rawText("แนะนำให้ทำ"),
  rawText("ตัวอย่าง URL"),
];

function issueRow(r: AuditMessageInput["newByRule"][number]): Cell[] {
  const def = AUDIT_RULE_BY_ID[r.rule];
  const shown = r.urls.slice(0, MAX_URLS_PER_ISSUE_ROW);
  let examples: Cell;
  if (shown.length === 0) {
    examples = rawText("-");
  } else {
    const parts: RichPart[] = [];
    shown.forEach((u, i) => {
      if (i > 0) parts.push({ kind: "text", text: ", " });
      parts.push({ kind: "link", url: u, text: urlLabel(u, null) });
    });
    if (r.count > shown.length) parts.push({ kind: "text", text: ` และอีก ${fmt(r.count - shown.length)}` });
    examples = richText(parts);
  }
  return [rawText(LEVEL_LABEL[r.level] ?? r.level), rawText(def?.title ?? r.rule), rawNumber(r.count), rawText(def?.fix ?? "-"), examples];
}

/**
 * The Slack layouts of one site audit. Same facts as auditMessage: score and counts, the new problems by rule, the
 * broken links with where to fix them, the fixed count and the link to the report.
 */
export function auditBlockTiers(input: AuditMessageInput, appUrl: string | null): SlackBlockTiers {
  const { monitor } = input;
  const broken = input.broken && input.broken.targets.length > 0 ? input.broken : null;
  // The pages that link to a broken URL are in the broken links table: not twice.
  const rules = input.newByRule.filter((r) => r.count > 0 && !(broken && r.rule === "links_to_broken"));

  const figures: Figure[] = [
    { label: "Health score", value: `${fmt(input.healthScore)}${scoreChange(input.healthScore, input.previousHealthScore)}` },
    { label: "Errors", value: `${fmt(input.errors)}${errorsChange(input.errors, input.previousErrors)}` },
    { label: "Warnings", value: fmt(input.warnings) },
    { label: "Notices", value: fmt(input.notices) },
    { label: "URL ที่ตรวจ", value: fmt(input.internalUrls) },
    { label: "ลิงก์เสีย", value: fmt(broken ? broken.targets.length : 0) },
  ];
  const fields = fieldsSection(figures);
  const header = headerBlock(`SITE AUDIT · ${monitor.name}`);

  const issuesSpec: TableSpec = { label: "ปัญหาใหม่", caption: "ปัญหาใหม่รอบนี้", header: ISSUES_HEADER, rows: rules.map(issueRow) };
  const brokenTableSpec: TableSpec = broken
    ? brokenSpec(broken.targets, monitor.url)
    : { label: "ลิงก์เสีย", caption: "ลิงก์เสีย (ต้องแก้ที่หน้าไหน)", header: BROKEN_HEADER, rows: [] };

  const nothingNew =
    rules.length === 0 && !broken
      ? textSection(
          input.errors > 0
            ? `ไม่พบปัญหาใหม่ในรอบนี้ ยังมี Errors ${input.errors} รายการที่ยังไม่ได้แก้`
            : "ไม่พบปัญหาใหม่ในรอบนี้ ไม่พบปัญหาระดับ Error",
        )
      : null;

  const lead: string[] = [];
  if (input.fixedIssues > 0) lead.push(`แก้แล้วรอบนี้ ${input.fixedIssues} รายการ`);
  if (input.truncated) lead.push("สแกนไม่ครบทุกหน้า (ถึงจำนวนสูงสุดของการสแกน 1 รอบ)");
  const reportLink = appUrl ? `<https://${reportHost(appUrl)}/website-monitor/links/${monitor.id}|เปิดรายงานใน Mars>` : "";
  const context = (notes: (string | null)[]): SlackBlock | null =>
    contextBlock([...lead, ...notes.filter((n): n is string => n !== null), esc(monitor.url), reportLink]);
  const compact = (blocks: (SlackBlock | null)[]): SlackBlock[] => blocks.filter((b): b is SlackBlock => b !== null);

  // Tiers 1 and 2 share the data tables.
  const issuesTable = dataTable(issuesSpec, ISSUES_BUDGET);
  const brokenTable = dataTable(brokenTableSpec, BROKEN_BUDGET);
  const dataContext = context([issuesTable.note, brokenTable.note]);

  const segments = [
    { label: "Errors", value: input.errors },
    { label: "Warnings", value: input.warnings },
    { label: "Notices", value: input.notices },
  ].filter((s) => s.value > 0);
  const pie: SlackBlock | null =
    segments.length >= 2 ? { type: "data_visualization", title: cut("สัดส่วนปัญหา", 50), chart: { type: "pie", segments } } : null;

  const tier1 = compact([
    header,
    cardLayout([figures.slice(0, 3), figures.slice(3, 6)], fields),
    pie,
    issuesTable.block,
    brokenTable.block,
    nothingNew,
    dataContext,
  ]);
  const tier2 = compact([header, fields, issuesTable.block, brokenTable.block, nothingNew, dataContext]);

  // Tier 3: one legacy table, and the broken links as text when the table is the issues list.
  const showIssues = issuesSpec.rows.length > 0;
  const legacy = legacyTable(showIssues ? issuesSpec : brokenTableSpec, LEGACY_BUDGET);
  const tier3 = compact([
    header,
    fields,
    legacy.block,
    showIssues && broken ? textSection(brokenText(broken.targets, monitor.url)) : null,
    nothingNew,
    context([legacy.note]),
  ]);

  return [tier1, tier2, tier3];
}

// ---------- broken links ----------

/** The Slack layouts of a broken-link report. Same facts as brokenLinksMessage. */
export function brokenLinksBlockTiers(report: BrokenLinksReport, appUrl: string | null): SlackBlockTiers {
  const { monitor } = report;
  const figures: Figure[] = [
    { label: "ลิงก์เสีย", value: fmt(report.targets.length) },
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
  const table = dataTable(spec, BROKEN_BUDGET);
  const legacy = legacyTable(spec, LEGACY_BUDGET);

  return [
    compact([header, cardLayout([figures.slice(0, 3), figures.slice(3, 5)], fields), table.block, context(table.note)]),
    compact([header, fields, table.block, context(table.note)]),
    compact([header, fields, legacy.block, context(legacy.note)]),
  ];
}
