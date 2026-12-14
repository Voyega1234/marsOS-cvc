/**
 * Website Monitor report history: looking at the report of an earlier scan round. Pure, no database.
 *
 * Nothing extra is stored per round. An issue row keeps when it was first seen and when it was resolved, and a scan
 * writes one time into every row it opens or resolves, so the state of a round is rebuilt from those two dates:
 *   open at the end of the round   firstSeenAt <= to and (resolvedAt is null or resolvedAt > to)
 *   new in the round               open, and firstSeenAt >= from
 *   fixed by the end of the round  resolvedAt <= to
 *
 * Limits that follow from this: a row that was resolved and later came back had its firstSeenAt reset, so earlier
 * rounds no longer show it; resolved rows are deleted after 90 days; status and link counts are the latest values.
 */
import type { BrokenTargetDto, LinkArea } from "./types";

/** `from` is the start of the round (null when unknown), `to` its end. */
export interface RoundWindow {
  from: Date | null;
  to: Date;
}

export interface RoundPick<T> {
  /** Index in the list (newest first), -1 when the list is empty. */
  index: number;
  run: T | null;
  /** The round just before the picked one. */
  previous: T | null;
  /** True when the newest round is shown: no id was asked, the id is the newest, or the id is unknown. */
  isLatest: boolean;
}

/** Picks a round out of a list that is sorted newest first. An unknown or empty id answers the newest round. */
export function pickRound<T extends { scanId: string }>(runs: T[], scanId: string | null | undefined): RoundPick<T> {
  if (!runs.length) return { index: -1, run: null, previous: null, isLatest: true };
  const found = scanId ? runs.findIndex((r) => r.scanId === scanId) : -1;
  const index = found < 0 ? 0 : found;
  return { index, run: runs[index], previous: runs[index + 1] ?? null, isLatest: index === 0 };
}

/** Prisma `where` part: rows that were open at `to`. */
export function openAtWhere(to: Date) {
  return { firstSeenAt: { lte: to }, OR: [{ resolvedAt: null }, { resolvedAt: { gt: to } }] };
}

export function wasOpenAt(row: { firstSeenAt: Date; resolvedAt: Date | null }, to: Date): boolean {
  return row.firstSeenAt.getTime() <= to.getTime() && (row.resolvedAt === null || row.resolvedAt.getTime() > to.getTime());
}

/** One stored broken-link row (wm_link_issues): one page that links to one broken URL. */
export interface BrokenRow {
  targetHash: string;
  targetUrl: string;
  httpStatus: number | null;
  error: string | null;
  internal: boolean;
  inlinkCount: number;
  firstSeenAt: Date;
  lastSeenAt: Date;
  lastOkAt: Date | null;
  resolvedAt: Date | null;
  sourceHash: string;
  sourceUrl: string;
  anchor: string | null;
  area: string;
}

const AREAS: LinkArea[] = ["content", "menu", "footer", "page", "none"];
export const asArea = (v: string): LinkArea => (AREAS.includes(v as LinkArea) ? (v as LinkArea) : "page");

export interface GroupOptions {
  /** Null = the live state (open means not resolved). A date = the state at that moment. */
  asOf: Date | null;
  /** A broken URL with a row first seen from here on is marked new. Null = nothing is new. */
  newSince: Date | null;
}

/**
 * Groups the stored rows into one entry per broken URL, split into open and fixed.
 * Open: new first, then most linked, then by URL. Fixed: latest fix first.
 */
export function groupBrokenTargets(rows: BrokenRow[], opts: GroupOptions): { open: BrokenTargetDto[]; fixed: BrokenTargetDto[] } {
  const asOf = opts.asOf;
  const openRow = (r: BrokenRow) => (asOf ? r.resolvedAt === null || r.resolvedAt.getTime() > asOf.getTime() : r.resolvedAt === null);
  const byTarget = new Map<string, BrokenRow[]>();
  for (const r of rows) {
    // A row first seen after the round did not exist yet.
    if (asOf && r.firstSeenAt.getTime() > asOf.getTime()) continue;
    const list = byTarget.get(r.targetHash) ?? [];
    list.push(r);
    byTarget.set(r.targetHash, list);
  }
  const open: BrokenTargetDto[] = [];
  const fixed: BrokenTargetDto[] = [];
  for (const list of Array.from(byTarget.values())) {
    const isOpen = list.some(openRow);
    const used = isOpen ? list.filter(openRow) : list;
    const head = used[0];
    const dto: BrokenTargetDto = {
      targetUrl: head.targetUrl,
      httpStatus: head.httpStatus,
      error: head.error,
      internal: head.internal,
      inlinkCount: Math.max(...used.map((r) => r.inlinkCount)),
      firstSeenAt: new Date(Math.min(...used.map((r) => r.firstSeenAt.getTime()))).toISOString(),
      lastSeenAt: new Date(Math.max(...used.map((r) => r.lastSeenAt.getTime()))).toISOString(),
      lastOkAt: head.lastOkAt ? head.lastOkAt.toISOString() : null,
      resolvedAt: isOpen ? null : new Date(Math.max(...used.map((r) => (r.resolvedAt as Date).getTime()))).toISOString(),
      isNew: isOpen && !!opts.newSince && used.some((r) => r.firstSeenAt.getTime() >= (opts.newSince as Date).getTime()),
      sources: used
        .filter((r) => r.sourceHash !== "")
        .sort((a, b) => (a.sourceUrl < b.sourceUrl ? -1 : 1))
        .map((r) => ({ url: r.sourceUrl, anchor: r.anchor, area: asArea(r.area) })),
    };
    (isOpen ? open : fixed).push(dto);
  }
  open.sort((a, b) => Number(b.isNew) - Number(a.isNew) || b.inlinkCount - a.inlinkCount || (a.targetUrl < b.targetUrl ? -1 : 1));
  fixed.sort((a, b) => (b.resolvedAt ?? "").localeCompare(a.resolvedAt ?? ""));
  return { open, fixed };
}
