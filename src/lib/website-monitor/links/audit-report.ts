/**
 * Website Monitor, site audit: the report behind the Slack message, as figures. Pure.
 *
 * The message is the issues card of the report page: all problems first, then the new ones, the ones that were already
 * there, and the ones that were fixed, the same four groups as the tabs of the card. A site with nothing to fix gets a
 * short update instead: the site is fine, and what to keep an eye on. The text (audit-message.ts) and the Block Kit
 * layouts (slack-blocks.ts) both read the names and the figures from here, so they never disagree.
 */
import type { AuditMessageHealth, AuditMessageInput, AuditMessageRule, AuditWeekPart, AuditWeekReport } from "./audit-model";
import { MAX_HEALTH_HISTORY, MAX_RULE_URLS } from "./audit-model";
import { AUDIT_RULE_BY_ID, HEALTH_BAND_LABEL, healthBand, type AuditLevel } from "./audit-types";
import type { IssueTab } from "./issue-tabs";

/** The order of the three parts under "all problems": new, already there, fixed. */
export const WEEK_PARTS: AuditWeekPart[] = ["fresh", "open", "fixed"];

/** Titles of the parts, as the owner named them: the same names as the tabs of the issues card. */
export const PART_TITLE: Record<AuditWeekPart, string> = {
  fresh: "ปัญหาใหม่",
  open: "ปัญหาเดิม",
  fixed: "ปัญหาที่ได้รับการแก้ไขแล้ว",
};
export const REPORT_TITLE = "ปัญหาทั้งหมด";

/** Short names for charts, cards and table columns. At most 20 characters: a chart label of Slack allows no more. */
export const PART_SHORT: Record<AuditWeekPart, string> = {
  fresh: "ใหม่",
  open: "เดิม",
  fixed: "แก้แล้ว",
};

/** What a part says when it has no row. */
export const PART_EMPTY: Record<AuditWeekPart, string> = {
  fresh: "ไม่พบปัญหาใหม่",
  open: "ไม่มีปัญหาเดิมค้างอยู่",
  fixed: "ยังไม่มีปัญหาที่ถูกแก้",
};

/** The tabs of the issues card of the report page, as the `issues` parameter of its URL (one list: issue-tabs.ts). */
export type IssuesTab = IssueTab;
export const PART_TAB: Record<AuditWeekPart, IssuesTab> = { fresh: "new", open: "existing", fixed: "fixed" };

/**
 * The report page of a site in Mars, opened on a tab of the issues card when `tab` is given. Null without an app URL.
 * The page reads `?issues=` and scrolls to the card.
 */
export function reportUrl(appUrl: string | null, monitorId: string, tab?: IssuesTab): string | null {
  if (!appUrl) return null;
  const host = appUrl.replace(/^https?:\/\//, "").replace(/\/+$/, "");
  if (!host) return null;
  const base = `https://${host}/website-monitor/links/${encodeURIComponent(monitorId)}`;
  return tab ? `${base}?issues=${tab}` : base;
}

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

/** What "new", "already there" and "fixed" are measured from, in one line. */
export function sinceLine(week: AuditWeekReport): string {
  return week.since
    ? `ปัญหาใหม่ / ปัญหาเดิม / แก้แล้ว = เทียบกับการสแกนวันที่ ${bangkokDate(week.since)}`
    : "สแกนครั้งแรกของเว็บนี้ ทุกปัญหานับเป็นปัญหาใหม่";
}

/** The problems that are open now, one row per rule: the new ones and the ones already there together. Same order as ruleLines. */
export function openRules(week: AuditWeekReport): AuditMessageRule[] {
  const by = new Map<string, AuditMessageRule>();
  for (const part of ["fresh", "open"] as const) {
    for (const r of week[part]) {
      const level = AUDIT_RULE_BY_ID[r.rule]?.level ?? r.level;
      const row = by.get(r.rule);
      if (!row) by.set(r.rule, { rule: r.rule, level, count: r.count, urls: r.urls.slice(0, MAX_RULE_URLS) });
      else {
        row.count += r.count;
        // The new URLs first; the list stays sorted within each part.
        for (const u of r.urls) if (row.urls.length < MAX_RULE_URLS && !row.urls.includes(u)) row.urls.push(u);
      }
    }
  }
  return Array.from(by.values()).sort(
    (a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level] || b.count - a.count || (a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : 0),
  );
}

/**
 * Nothing has to be fixed: no open problem of the Error level and no broken link. Warnings and Notices can still be
 * open; they are what watchRules lists.
 */
export function isHealthy(input: Pick<AuditMessageInput, "errors" | "week" | "broken">): boolean {
  if (input.errors > 0) return false;
  if (input.broken && input.broken.targets.length > 0) return false;
  for (const part of ["fresh", "open"] as const) {
    for (const r of input.week[part]) if ((AUDIT_RULE_BY_ID[r.rule]?.level ?? r.level) === "error" && r.count > 0) return false;
  }
  return true;
}

/** What to keep an eye on: the open problems below the Error level (Warnings first, then Notices, then the most URLs). */
export function watchRules(week: AuditWeekReport): AuditMessageRule[] {
  return openRules(week).filter((r) => r.level !== "error" && r.count > 0);
}

/** New URLs of a rule among the open ones: the "new" column next to a watch rule. */
export function freshCountOf(week: AuditWeekReport, rule: string): number {
  let n = 0;
  for (const r of week.fresh) if (r.rule === rule) n += r.count;
  return n;
}

/** "82 / 100 · Good": the Health score as the gauge of the report page says it. */
export function healthScoreText(score: number): string {
  return `${score} / 100 · ${HEALTH_BAND_LABEL[healthBand(score)]}`;
}

function intOrNull(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v) : null;
}

/**
 * The SEO Health figures out of the stored summary of an audit run (`summary.seo`). Reads anything: a run stored
 * before the figures existed, or a broken value, gives nulls.
 */
export function seoFiguresOf(summary: unknown): Omit<AuditMessageHealth, "history"> {
  const none = { pages: null, pagesAdded: null, pagesRemoved: null, maxDepth: null, avgTtfbMs: null };
  if (!summary || typeof summary !== "object") return none;
  const seo = (summary as { seo?: unknown }).seo;
  if (!seo || typeof seo !== "object") return none;
  const f = seo as Record<string, unknown>;
  return {
    pages: intOrNull(f.pages),
    pagesAdded: intOrNull(f.pagesAdded),
    pagesRemoved: intOrNull(f.pagesRemoved),
    maxDepth: intOrNull(f.maxDepth),
    avgTtfbMs: intOrNull(f.avgTtfbMs),
  };
}

/**
 * The points of the Health score chart: the latest MAX_HEALTH_HISTORY rounds, oldest first, each with a label of its
 * own ("12-14", and "12-14 #2" for a second round of the same day). Fewer than two rounds give no chart.
 */
export function healthHistoryPoints(history: { at: Date; score: number }[]): { label: string; value: number }[] {
  const rounds = history.slice(-MAX_HEALTH_HISTORY);
  if (rounds.length < 2) return [];
  const seen = new Map<string, number>();
  return rounds.map((r) => {
    const day = bangkokDate(r.at).slice(5);
    const n = (seen.get(day) ?? 0) + 1;
    seen.set(day, n);
    return { label: n > 1 ? `${day} #${n}` : day, value: r.score };
  });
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
