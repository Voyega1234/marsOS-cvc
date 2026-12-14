/**
 * Site Audit, Issues card: the four tabs (all / new / existing / fixed) and the figures behind them.
 * Pure: no React, no database, safe for client components and for the API route.
 *
 * The same ids are the values of the `issues` query parameter of the report page
 * (/website-monitor/links/<monitorId>?issues=<tab>), which the Slack message links to.
 */
import type { AuditLevel, AuditRuleRow } from "./audit-types";
import type { BrokenTargetDto, LinksMonitorResponse } from "./types";

export const ISSUE_TABS = ["all", "new", "existing", "fixed"] as const;
export type IssueTab = (typeof ISSUE_TABS)[number];

export const ISSUE_TAB_LABEL: Record<IssueTab, string> = {
  all: "ปัญหาทั้งหมด",
  new: "ปัญหาใหม่",
  existing: "ปัญหาเดิม",
  fixed: "ปัญหาที่ได้รับการแก้ไขแล้ว",
};

/** A tab id out of a query value. Anything else answers null (the caller ignores it). */
export function issueTabOf(v: string | null | undefined): IssueTab | null {
  return (ISSUE_TABS as readonly string[]).includes(v ?? "") ? (v as IssueTab) : null;
}

/** The `only` values of GET .../audit/issues: the URL list of one tab. The "all" tab sends none. */
export const ISSUE_ONLY = ["new", "existing", "fixed"] as const;
export type IssueOnly = (typeof ISSUE_ONLY)[number];

/** An `only` value out of a query value. Anything else answers null (no filter). */
export function issueOnlyOf(v: string | null | undefined): IssueOnly | null {
  return (ISSUE_ONLY as readonly string[]).includes(v ?? "") ? (v as IssueOnly) : null;
}

/**
 * How many URLs of one rule belong to a tab.
 *   all       every URL that has the issue now
 *   new       found by this round (the URL was there before, or is new to the crawl)
 *   existing  open before this round and still open
 *   fixed     crawled again without the issue (a URL that was not crawled again is "missing", not fixed)
 */
export function tabCount(r: AuditRuleRow, tab: IssueTab): number {
  if (tab === "all") return r.crawled;
  if (tab === "new") return r.added + r.fresh;
  if (tab === "existing") return Math.max(0, r.crawled - r.added - r.fresh);
  return r.removed;
}

const LEVEL_RANK: Record<AuditLevel, number> = { error: 0, warning: 1, notice: 2 };

/** The rule rows of a tab: only rules that have at least one URL in it, errors first, then the larger count. */
export function rowsOfTab(rules: AuditRuleRow[], tab: IssueTab): AuditRuleRow[] {
  return rules
    .filter((r) => tabCount(r, tab) > 0)
    .sort((a, b) => LEVEL_RANK[a.level] - LEVEL_RANK[b.level] || tabCount(b, tab) - tabCount(a, tab) || (a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : 0));
}

/** URLs that left the list because they were not crawled this round. They are not counted as fixed. */
export function missingTotal(rules: AuditRuleRow[]): number {
  return rules.reduce((n, r) => n + Math.max(0, r.missing), 0);
}

/**
 * Start of the round a broken-link answer shows (ISO), or null when the answer does not carry it:
 * an earlier round whose scan row was cleaned up, or a site with no finished scan.
 */
export function brokenRoundStart(res: Pick<LinksMonitorResponse, "isLatest" | "viewScan" | "scans"> | null | undefined): string | null {
  if (!res) return null;
  if (!res.isLatest) return res.viewScan?.startedAt ?? null;
  return res.scans[0]?.startedAt ?? null;
}

export interface BrokenOfTab {
  items: BrokenTargetDto[];
  /** False only for the fixed tab when the start of the round is unknown: the list is then the whole fixed window. */
  inRound: boolean;
}

/**
 * The broken links of a tab.
 *   all       every open broken link
 *   new       open and found by this round
 *   existing  open and known before this round
 *   fixed     fixed since the round started; the whole list (inRound false) when the start is unknown
 */
export function brokenOfTab(tab: IssueTab, open: BrokenTargetDto[], fixed: BrokenTargetDto[], roundStart: string | null): BrokenOfTab {
  if (tab === "all") return { items: open, inRound: true };
  if (tab === "new") return { items: open.filter((t) => t.isNew), inRound: true };
  if (tab === "existing") return { items: open.filter((t) => !t.isNew), inRound: true };
  const from = roundStart ? new Date(roundStart).getTime() : NaN;
  if (!Number.isFinite(from)) return { items: fixed, inRound: false };
  return {
    items: fixed.filter((t) => {
      const at = t.resolvedAt ? new Date(t.resolvedAt).getTime() : NaN;
      return Number.isFinite(at) && at >= from;
    }),
    inRound: true,
  };
}
