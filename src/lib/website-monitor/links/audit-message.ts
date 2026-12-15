/** Website Monitor, site audit: the Slack text sent after an audit. Pure. */
import { auditCauseOf } from "./audit-cause";
import type { AuditMessageInput, AuditMessageRule, AuditWeekPart } from "./audit-model";
import {
  PART_SHORT,
  PART_TAB,
  PART_TITLE,
  REPORT_TITLE,
  WEEK_PARTS,
  goneLine,
  isHealthy,
  partEmptyText,
  reportUrl,
  ruleLines,
  sinceLine,
  weekTotals,
  type IssuesTab,
  type PartTotals,
  type RuleLine,
} from "./audit-report";
import { AUDIT_RULE_BY_ID } from "./audit-types";
import { areaLabel, brokenCause, brokenStatusText } from "./labels";
import {
  MAX_MESSAGE_CHARS,
  MAX_SOURCES_PER_TARGET,
  TEMPLATE_PAGE_THRESHOLD,
  sortTargets,
  type MessageSource,
  type MessageTarget,
} from "./message";
import { pathOf } from "./url";

/** Rules listed in each part of the message. */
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

const LEVEL_ICON: Record<string, string> = { error: ":red_circle:", warning: ":large_orange_circle:", notice: ":large_blue_circle:" };
const FIXED_ICON = ":white_check_mark:";
const BROKEN_TITLE = "Broken Links";
const ALL_TITLE = `${REPORT_TITLE} แยกตามประเภทปัญหา`;
const HEALTHY_TEXT = "เว็บปกติ ไม่มีปัญหาที่ต้องแก้";
const OPEN_REPORT_TEXT = "เปิดรายงานใน Mars";
const OPEN_TAB_TEXT = "เปิดดูใน Mars";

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
  /** How many entries the list stands for: more than `items` when the list is capped. */
  total: number;
  /** "… and N more" under the list, for the N entries that are not written out; never cut. */
  rest: (left: number) => string;
  /** The lists are filled in this order (lowest first): the last one is the first to lose lines. */
  priority: number;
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
 * One type of problem that is open now: how its number splits over the parts, why it happens and what to do. Without
 * room for the whole item the first line stays: the name and the numbers.
 */
function allItem(l: RuleLine): Item {
  const def = AUDIT_RULE_BY_ID[l.rule];
  const icon = LEVEL_ICON[l.level] ?? LEVEL_ICON.notice;
  const split = `${PART_SHORT.fresh} ${fmt(l.fresh)} · ${PART_SHORT.open} ${fmt(l.open)} · ${PART_SHORT.fixed} ${fmt(l.fixed)}`;
  const first = `${icon} ${esc(def?.title ?? l.rule)}: ${fmt(l.now)} URL (${split})`;
  const lines = [first];
  const cause = auditCauseOf(l.rule);
  if (cause) lines.push(`    สาเหตุ: ${esc(cause)}`);
  if (def?.fix) lines.push(`    แนะนำให้ทำ: ${esc(def.fix)}`);
  return lines.length > 1 ? { full: lines.join("\n"), short: first } : { full: first };
}

/** A broken link with where to fix it and why it is broken. Without room for the cause, the block without it stays. */
function brokenItem(index: number, t: MessageTarget): Item {
  const block = targetBlock(index, t);
  return { full: `${block}\n    สาเหตุ: ${esc(brokenCause(t.httpStatus, t.error))}`, short: block };
}

/**
 * The Slack text of one site audit: the same message as the Block Kit layouts (slack-blocks.ts), for a client or a
 * destination that takes text only.
 *
 * The name of the site, one line with the five totals, then the five parts in the order of the table: the Broken Links
 * with where to fix each, the new problems, the ones that were already there, the ones that were fixed, and all
 * problems by type with the cause of each and what to do. Every heading links to its tab of the issues card in Mars.
 * A site with nothing to fix (isHealthy) gets the same message with a line that says so.
 *
 * At most MAX_MESSAGE_CHARS: the headings and the totals always stay, whole lines are cut from the lists only, from
 * the last part upwards.
 */
export function auditMessage(input: AuditMessageInput, appUrl: string | null): string {
  const { monitor, week } = input;
  const totals = weekTotals(week);
  const broken = input.broken && input.broken.targets.length > 0 ? input.broken : null;
  const openNow = input.errors + input.warnings + input.notices;
  const withLink = (text: string, tab: IssuesTab): string => {
    const url = reportUrl(appUrl, monitor.id, tab);
    return url ? `${text} · <${url}|${OPEN_TAB_TEXT}>` : text;
  };

  const head: string[] = [`:mag: *SITE AUDIT* ${esc(monitor.name)} (${esc(monitor.url)})`];
  if (isHealthy(input)) head.push(`:white_check_mark: *${HEALTHY_TEXT}*`);
  head.push(
    [
      `${BROKEN_TITLE} ${fmt(broken ? broken.targets.length : 0)}`,
      ...WEEK_PARTS.map((part) => `${PART_TITLE[part]} ${fmt(totals[part].total)}`),
      `${REPORT_TITLE} ${fmt(openNow)}`,
    ].join(" · "),
    sinceLine(week),
  );

  const sections: Section[] = [];

  // Part 1: the Broken Links, with where to fix each.
  if (broken) {
    const sorted = sortTargets(broken.targets);
    const shown = sorted.slice(0, MAX_BROKEN_TARGETS_IN_AUDIT_MESSAGE);
    sections.push({
      heading: `*${BROKEN_TITLE}* · ${fmt(sorted.length)} ลิงก์ (ต้องแก้ที่หน้าไหน)`,
      lines: [],
      items: shown.map((t, i) => brokenItem(i + 1, t)),
      total: sorted.length,
      rest: (left) => `และอีก ${fmt(left)} ลิงก์`,
      priority: 0,
    });
  } else {
    sections.push({ heading: `*${BROKEN_TITLE}*`, lines: ["ไม่พบ Broken Links"], items: [], total: 0, rest: () => "", priority: 0 });
  }

  // Parts 2 to 4: new, already there, fixed.
  WEEK_PARTS.forEach((part, i) => {
    const rules = week[part];
    const t = totals[part];
    const title = `*${PART_TITLE[part]}*`;
    if (rules.length === 0) {
      sections.push({ heading: title, lines: [partEmptyText(part, week)], items: [], total: 0, rest: () => "", priority: i + 1 });
      return;
    }
    const shown = rules.slice(0, MAX_RULES_IN_AUDIT_MESSAGE);
    sections.push({
      heading: withLink(`${title} · ${fmt(t.total)} รายการ (${levelSplit(t)})`, PART_TAB[part]),
      lines: [],
      // The pages that link to a broken URL are listed with their links under Broken Links: not twice.
      items: shown.map((r) => ruleItem(part, r, part === "fresh" && !(broken && r.rule === "links_to_broken"))),
      total: rules.length,
      rest: (left) => `… และอีก ${fmt(left)} ประเภท`,
      priority: i + 1,
    });
  });

  // Part 5: all problems by type, each with its cause and what to do.
  const all = ruleLines(week).filter((l) => l.now > 0);
  if (all.length === 0) {
    sections.push({ heading: `*${ALL_TITLE}*`, lines: ["ไม่พบปัญหาที่เปิดอยู่ตอนนี้"], items: [], total: 0, rest: () => "", priority: 4 });
  } else {
    sections.push({
      heading: withLink(`*${ALL_TITLE}* · ${fmt(openNow)} รายการ (Errors ${fmt(input.errors)} · Warnings ${fmt(input.warnings)} · Notices ${fmt(input.notices)})`, "all"),
      lines: [],
      items: all.slice(0, MAX_RULES_IN_AUDIT_MESSAGE).map(allItem),
      total: all.length,
      rest: (left) => `… และอีก ${fmt(left)} ประเภท`,
      priority: 4,
    });
  }

  // Tail: never cut.
  const tail: string[] = [];
  const gone = goneLine(week);
  if (gone) tail.push(gone);
  if (input.truncated) tail.push("สแกนไม่ครบทุกหน้า (ถึงจำนวนสูงสุดของการสแกน 1 รอบ)");
  const report = reportUrl(appUrl, monitor.id);
  if (report) tail.push(`<${report}|${OPEN_REPORT_TEXT}>`);
  const tailBlock = tail.length ? ["", ...tail] : [];

  // What always stays, plus room for one "cut" note per part.
  let used = [...head, ...tailBlock].join("\n").length;
  for (const sec of sections) {
    used += 1 + sec.heading.length + 1;
    for (const l of sec.lines) used += l.length + 1;
    // The longest "and N more" this list can end with: when no entry is kept.
    if (sec.total > 0) used += sec.rest(sec.total).length + 1;
    used += CUT_NOTE.length + 1;
  }

  // The lists take what is left in the order of the parts: the Broken Links first, all problems by type last (its
  // rules are already named in the parts above it).
  const kept: string[][] = sections.map(() => []);
  const wasCut: boolean[] = sections.map(() => false);
  const order = sections.map((_, i) => i).sort((a, b) => sections[a].priority - sections[b].priority);
  // Once a list stops for lack of room, the lists after it get no line: a shorter line further down never takes the
  // place of a line of a list that comes first.
  let noRoom = false;
  for (const idx of order) {
    if (noRoom) {
      if (sections[idx].items.length > 0) wasCut[idx] = true;
      continue;
    }
    for (const item of sections[idx].items) {
      let text: string | null = null;
      if (used + item.full.length + 1 <= MAX_MESSAGE_CHARS) text = item.full;
      else if (item.short !== undefined && used + item.short.length + 1 <= MAX_MESSAGE_CHARS) text = item.short;
      if (text === null) {
        wasCut[idx] = true;
        noRoom = true;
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
    // Counted from what is written out, so a list that lost lines still adds up to its total.
    const left = sec.total - kept[i].length;
    if (left > 0) out.push(sec.rest(left));
    if (wasCut[i]) out.push(CUT_NOTE);
  });
  return [...out, ...tailBlock].join("\n");
}
