/** Website Monitor, site audit: the Slack text sent after an audit. Pure. */
import type { AuditMessageInput, AuditMessageRule, AuditWeekPart } from "./audit-model";
import {
  LEVEL_NAME,
  PART_SHORT,
  PART_TITLE,
  REPORT_TITLE,
  WEEK_PARTS,
  goneLine,
  levelShares,
  partEmptyText,
  sinceLine,
  textBars,
  weekTotals,
  type PartTotals,
} from "./audit-report";
import { AUDIT_RULE_BY_ID } from "./audit-types";
import { areaLabel, brokenStatusText } from "./labels";
import {
  MAX_MESSAGE_CHARS,
  MAX_SOURCES_PER_TARGET,
  TEMPLATE_PAGE_THRESHOLD,
  sortTargets,
  type MessageSource,
  type MessageTarget,
} from "./message";
import { pathOf } from "./url";

/** Rules listed in each of the first three parts of the message. */
export const MAX_RULES_IN_AUDIT_MESSAGE = 5;
/** Example URLs under a rule of the new problems. */
export const MAX_URLS_PER_RULE = 2;
export const MAX_BROKEN_TARGETS_IN_AUDIT_MESSAGE = 5;

const CUT_NOTE = "… ดูทั้งหมดในรายงาน";

// message.ts does not export its line formatting (esc, escUrl, shortPath, sourceLine, targetBlock):
// the same format is re-created below. Keep it in step with message.ts.
function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escUrl(u: string): string {
  return esc(u).replace(/\|/g, "%7C");
}

function fmt(n: number): string {
  return n.toLocaleString("en-US");
}

function bangkokDate(d: Date): string {
  return new Date(d.getTime() + 7 * 3600_000).toISOString().slice(0, 10);
}

function shortPath(url: string): string {
  const p = pathOf(url);
  return p.length > 60 ? `${p.slice(0, 57)}...` : p;
}

function sourceLine(s: MessageSource): string {
  const anchor = s.anchor ? ` ข้อความลิงก์ "${esc(s.anchor)}"` : "";
  return `    ต้องแก้ที่: <${escUrl(s.url)}|${esc(shortPath(s.url))}>${anchor} (${areaLabel(s.area)})`;
}

function targetBlock(index: number, t: MessageTarget): string {
  const lines = [`${index}. \`${esc(brokenStatusText(t.httpStatus, t.error))}\` <${escUrl(t.url)}>${t.isNew ? "  [ใหม่]" : ""}`];
  if (t.lastOkAt) lines.push(`    เคยเปิดได้ล่าสุด ${bangkokDate(t.lastOkAt)}: URL นี้ถูกเปลี่ยนหรือถูกลบ`);
  const real = t.sources.filter((s) => s.url);
  if (real.length === 0) {
    lines.push("    ไม่มีหน้าไหนลิงก์มา (พบจาก sitemap หรือเคยเปิดได้มาก่อน)");
    return lines.join("\n");
  }
  const template = real.filter((s) => s.area === "menu" || s.area === "footer");
  const asTemplate = t.inlinkCount >= TEMPLATE_PAGE_THRESHOLD && template.length >= TEMPLATE_PAGE_THRESHOLD && template.length * 2 >= real.length;
  if (asTemplate) {
    lines.push(`    อยู่ในเมนู/ส่วนท้ายของเว็บ (${t.inlinkCount} หน้า) แก้ที่เมนูหรือ template ครั้งเดียว`);
    const others = real.filter((s) => s.area !== "menu" && s.area !== "footer");
    for (const s of others.slice(0, MAX_SOURCES_PER_TARGET - 1)) lines.push(sourceLine(s));
    const more = t.inlinkCount - template.length - Math.min(others.length, MAX_SOURCES_PER_TARGET - 1);
    if (more > 0) lines.push(`    ...และอีก ${more} หน้า`);
    return lines.join("\n");
  }
  for (const s of real.slice(0, MAX_SOURCES_PER_TARGET)) lines.push(sourceLine(s));
  const more = t.inlinkCount - Math.min(real.length, MAX_SOURCES_PER_TARGET);
  if (more > 0) lines.push(`    ...และอีก ${more} หน้า`);
  return lines.join("\n");
}

function scoreChange(now: number, prev: number | null): string {
  if (prev === null) return "";
  if (now > prev) return ` (ขึ้น ${now - prev})`;
  if (now < prev) return ` (ลง ${prev - now})`;
  return " (เท่าเดิม)";
}

function errorsChange(now: number, prev: number | null): string {
  if (prev === null || now === prev) return "";
  return now > prev ? ` (เพิ่ม ${now - prev})` : ` (ลด ${prev - now})`;
}

const LEVEL_ICON: Record<string, string> = { error: ":red_circle:", warning: ":large_orange_circle:", notice: ":large_blue_circle:" };
const FIXED_ICON = ":white_check_mark:";

/** A list item of whole lines: kept as written, or as its first line only, or not at all. */
interface Item {
  full: string;
  short?: string;
}

interface Section {
  heading: string;
  /** Lines under the heading that are never cut. */
  lines: string[];
  items: Item[];
  /** "… and N more" under the list; never cut. */
  more: string | null;
}

function levelSplit(t: PartTotals): string {
  return [`Errors ${fmt(t.error)}`, `Warnings ${fmt(t.warning)}`, `Notices ${fmt(t.notice)}`].join(" · ");
}

function ruleItem(part: AuditWeekPart, r: AuditMessageRule, withUrls: boolean): Item {
  const title = AUDIT_RULE_BY_ID[r.rule]?.title ?? r.rule;
  const icon = part === "fixed" ? FIXED_ICON : (LEVEL_ICON[r.level] ?? LEVEL_ICON.notice);
  const first = `${icon} ${esc(title)}: ${fmt(r.count)} URL`;
  if (!withUrls) return { full: first };
  const urls = r.urls.slice(0, MAX_URLS_PER_RULE);
  if (urls.length === 0) return { full: first };
  const lines = [first];
  for (const u of urls) lines.push(`    <${escUrl(u)}|${esc(shortPath(u))}>`);
  if (r.count > urls.length) lines.push(`    … และอีก ${fmt(r.count - urls.length)}`);
  return { full: lines.join("\n"), short: first };
}

/**
 * The Slack text of one site audit, in four parts: the problems that are still there, the problems that were fixed, the
 * problems that are new this week, and the whole report (the totals and the broken links with where to fix them).
 * At most MAX_MESSAGE_CHARS: the four headings and the totals always stay, whole lines are cut from the lists only,
 * the broken links first.
 */
export function auditMessage(input: AuditMessageInput, appUrl: string | null): string {
  const { monitor, week } = input;
  const totals = weekTotals(week);
  const broken = input.broken && input.broken.targets.length > 0 ? input.broken : null;

  const head: string[] = [
    `:mag: *SITE AUDIT* ${esc(monitor.name)} (${esc(monitor.url)})`,
    `Health score *${input.healthScore}*${scoreChange(input.healthScore, input.previousHealthScore)} · ` +
      `Errors ${fmt(input.errors)}${errorsChange(input.errors, input.previousErrors)} · Warnings ${fmt(input.warnings)} · ` +
      `Notices ${fmt(input.notices)} · ตรวจ ${fmt(input.internalUrls)} URL`,
    sinceLine(week),
    "",
    ...textBars(WEEK_PARTS.map((p) => ({ label: PART_SHORT[p], value: totals[p].total }))),
  ];

  // Parts 1 to 3.
  const sections: Section[] = WEEK_PARTS.map((part, i) => {
    const rules = week[part];
    const t = totals[part];
    if (rules.length === 0) return { heading: `*${i + 1}. ${PART_TITLE[part]}*`, lines: [partEmptyText(part, week)], items: [], more: null };
    const shown = rules.slice(0, MAX_RULES_IN_AUDIT_MESSAGE);
    return {
      heading: `*${i + 1}. ${PART_TITLE[part]}* · ${fmt(t.total)} รายการ (${levelSplit(t)})`,
      lines: [],
      // The pages that link to a broken URL are listed with their links in part 4: not twice.
      items: shown.map((r) => ruleItem(part, r, part === "fresh" && !(broken && r.rule === "links_to_broken"))),
      more: rules.length > shown.length ? `… และอีก ${fmt(rules.length - shown.length)} ประเภท` : null,
    };
  });

  // Part 4.
  const openNow = input.errors + input.warnings + input.notices;
  const shares = levelShares(input.errors, input.warnings, input.notices);
  const reportLines: string[] = [
    openNow > 0
      ? `ปัญหาที่เปิดอยู่ตอนนี้ ${fmt(openNow)} รายการ: ${shares.map((s) => `${LEVEL_NAME[s.level]} ${fmt(s.value)} (${s.percent}%)`).join(" · ")}`
      : "ไม่พบปัญหาที่เปิดอยู่ตอนนี้",
  ];
  const report: Section = { heading: `*4. ${REPORT_TITLE}*`, lines: reportLines, items: [], more: null };
  if (broken) {
    const sorted = sortTargets(broken.targets);
    const shown = sorted.slice(0, MAX_BROKEN_TARGETS_IN_AUDIT_MESSAGE);
    reportLines.push(`ลิงก์เสีย ${fmt(sorted.length)} ลิงก์ (ต้องแก้ที่หน้าไหน)`);
    report.items = shown.map((t, i) => ({ full: targetBlock(i + 1, t) }));
    if (sorted.length > shown.length) report.more = `และอีก ${fmt(sorted.length - shown.length)} ลิงก์`;
  } else {
    reportLines.push("ไม่พบลิงก์เสีย");
  }
  sections.push(report);

  // Tail: never cut.
  const tail: string[] = [];
  const gone = goneLine(week);
  if (gone) tail.push(gone);
  if (input.truncated) tail.push("สแกนไม่ครบทุกหน้า (ถึงจำนวนสูงสุดของการสแกน 1 รอบ)");
  if (appUrl) {
    const host = appUrl.replace(/^https?:\/\//, "").replace(/\/+$/, "");
    tail.push(`<https://${host}/website-monitor/links/${monitor.id}|เปิดรายงานใน Mars>`);
  }
  const tailBlock = tail.length ? ["", ...tail] : [];

  // What always stays, plus room for one "cut" note per part.
  let used = [...head, ...tailBlock].join("\n").length;
  for (const sec of sections) {
    used += 1 + sec.heading.length + 1;
    for (const l of sec.lines) used += l.length + 1;
    if (sec.more) used += sec.more.length + 1;
    used += CUT_NOTE.length + 1;
  }

  // The lists take what is left: the new problems first, then the ones still there, then the fixed ones, then the broken links.
  const kept: string[][] = sections.map(() => []);
  const wasCut: boolean[] = sections.map(() => false);
  for (const idx of [2, 0, 1, 3]) {
    for (const item of sections[idx].items) {
      let text: string | null = null;
      if (used + item.full.length + 1 <= MAX_MESSAGE_CHARS) text = item.full;
      else if (item.short !== undefined && used + item.short.length + 1 <= MAX_MESSAGE_CHARS) text = item.short;
      if (text === null) {
        wasCut[idx] = true;
        break;
      }
      if (text !== item.full) wasCut[idx] = true;
      kept[idx].push(text);
      used += text.length + 1;
    }
  }

  const out: string[] = [...head];
  sections.forEach((sec, i) => {
    out.push("", sec.heading, ...sec.lines, ...kept[i]);
    if (sec.more) out.push(sec.more);
    if (wasCut[i]) out.push(CUT_NOTE);
  });
  return [...out, ...tailBlock].join("\n");
}
