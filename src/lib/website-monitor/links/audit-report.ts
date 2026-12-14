/**
 * Website Monitor, site audit: the weekly report behind the Slack message, as figures. Pure.
 *
 * The message has four parts, in this order: the problems that are still there, the problems that were fixed, the
 * problems that are new this week, and the whole report. The text (audit-message.ts) and the Block Kit layouts
 * (slack-blocks.ts) both read the names and the figures from here, so they never disagree.
 */
import type { AuditMessageRule, AuditWeekPart, AuditWeekReport } from "./audit-model";
import { AUDIT_RULE_BY_ID, type AuditLevel } from "./audit-types";

/** The order of the first three parts of the message. */
export const WEEK_PARTS: AuditWeekPart[] = ["open", "fixed", "fresh"];

/** Titles of the parts, as the owner named them. */
export const PART_TITLE: Record<AuditWeekPart, string> = {
  open: "ปัญหาที่ยังมีอยู่",
  fixed: "ปัญหาที่ได้รับการแก้ไขแล้ว",
  fresh: "ปัญหาใหม่ที่เพิ่งเกิดขึ้นสัปดาห์นี้",
};
export const REPORT_TITLE = "รายงานทั้งหมด";

/** Short names for charts, cards and table columns. At most 20 characters: a chart label of Slack allows no more. */
export const PART_SHORT: Record<AuditWeekPart, string> = {
  open: "ยังมีอยู่",
  fixed: "แก้แล้ว",
  fresh: "ใหม่สัปดาห์นี้",
};

/** What a part says when it has no row. */
export const PART_EMPTY: Record<AuditWeekPart, string> = {
  open: "ไม่มีปัญหาค้างจากก่อนสัปดาห์นี้",
  fixed: "ยังไม่มีปัญหาที่ถูกแก้ในสัปดาห์นี้",
  fresh: "ไม่พบปัญหาใหม่ในสัปดาห์นี้",
};

/** What an empty part says: on the first scan of a site there is nothing to compare with. */
export function partEmptyText(part: AuditWeekPart, week: AuditWeekReport): string {
  if (week.since === null && part !== "fresh") return "สแกนครั้งแรก ยังไม่มีข้อมูลให้เทียบ";
  return PART_EMPTY[part];
}

/** The URLs that went away without being checked again: said apart, never counted as fixed. Empty when there is none. */
export function goneLine(week: AuditWeekReport): string {
  return week.gone > 0 ? `อีก ${week.gone.toLocaleString("en-US")} รายการหายไปเพราะ URL ไม่ถูกสแกนอีก (ไม่นับว่าแก้แล้ว)` : "";
}

export const LEVELS: AuditLevel[] = ["error", "warning", "notice"];
export const LEVEL_NAME: Record<AuditLevel, string> = { error: "Errors", warning: "Warnings", notice: "Notices" };

export interface PartTotals {
  total: number;
  error: number;
  warning: number;
  notice: number;
}

export function partTotals(rules: AuditMessageRule[]): PartTotals {
  const t: PartTotals = { total: 0, error: 0, warning: 0, notice: 0 };
  for (const r of rules) {
    t.total += r.count;
    if (r.level === "error" || r.level === "warning" || r.level === "notice") t[r.level] += r.count;
  }
  return t;
}

export function weekTotals(week: AuditWeekReport): Record<AuditWeekPart, PartTotals> {
  return { open: partTotals(week.open), fixed: partTotals(week.fixed), fresh: partTotals(week.fresh) };
}

/** One rule across the three parts: a row of the table of the whole report. */
export interface RuleLine {
  rule: string;
  level: AuditLevel;
  /** Open now: still there + new this week. */
  now: number;
  open: number;
  fresh: number;
  fixed: number;
}

const LEVEL_ORDER: Record<AuditLevel, number> = { error: 0, warning: 1, notice: 2 };

/** Every rule of the report once: errors first, then warnings, then notices, then the most open URLs, then the most fixed. */
export function ruleLines(week: AuditWeekReport): RuleLine[] {
  const by = new Map<string, RuleLine>();
  for (const part of WEEK_PARTS) {
    for (const r of week[part]) {
      let line = by.get(r.rule);
      if (!line) {
        // The level of the rule today; the stored level only for a rule this code no longer knows.
        line = { rule: r.rule, level: AUDIT_RULE_BY_ID[r.rule]?.level ?? r.level, now: 0, open: 0, fresh: 0, fixed: 0 };
        by.set(r.rule, line);
      }
      line[part] += r.count;
      if (part !== "fixed") line.now += r.count;
    }
  }
  return Array.from(by.values()).sort(
    (a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level] || b.now - a.now || b.fixed - a.fixed || (a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : 0),
  );
}

function bangkokDate(d: Date): string {
  return new Date(d.getTime() + 7 * 3600_000).toISOString().slice(0, 10);
}

/** What "this week" is measured from, in one line. */
export function sinceLine(week: AuditWeekReport): string {
  return week.since
    ? `สัปดาห์นี้ = เทียบกับการสแกนวันที่ ${bangkokDate(week.since)}`
    : "สแกนครั้งแรกของเว็บนี้ ทุกปัญหานับเป็นปัญหาใหม่";
}

export const BAR_WIDTH = 16;
const BAR_FULL = "█";
const BAR_NONE = "▏";

/**
 * A bar chart as text, one line per item: the bar, the name, the number. The longest bar is `width` blocks; a value
 * above zero always has one block, zero has a thin mark. The bar comes first so the bars start in one column in any font.
 */
export function textBars(items: { label: string; value: number }[], width: number = BAR_WIDTH): string[] {
  let max = 0;
  for (const i of items) if (i.value > max) max = i.value;
  return items.map((i) => {
    const blocks = i.value > 0 && max > 0 ? Math.max(1, Math.round((i.value / max) * width)) : 0;
    const bar = blocks > 0 ? BAR_FULL.repeat(blocks) : BAR_NONE;
    return `${bar} ${i.label} ${i.value.toLocaleString("en-US")}`;
  });
}

/** The share of each level of the open problems in whole percents, at least 1 for a level above zero. */
export function levelShares(errors: number, warnings: number, notices: number): { level: AuditLevel; value: number; percent: number }[] {
  const values: Record<AuditLevel, number> = { error: Math.max(0, errors), warning: Math.max(0, warnings), notice: Math.max(0, notices) };
  const total = values.error + values.warning + values.notice;
  return LEVELS.map((level) => {
    const value = values[level];
    const percent = total > 0 && value > 0 ? Math.min(100, Math.max(1, Math.round((value / total) * 100))) : 0;
    return { level, value, percent };
  });
}
