// Pure folds over grouped Prisma rows. A page asks the database for the finest grouping
// once (leads by channel × status, clicks by channel) and every panel derives its own
// numbers from those rows, instead of each panel running its own coarser groupBy over
// the same table and window. The folds return exactly what the coarser groupBy would.

export type LeadGroupRow = {
  channelGroup: string | null;
  status: string;
  _count: number;
};

export type StatusGroupRow = { status: string; _count: number };

export type ClickGroupRow = { _count: { _all: number; lineClickedAt: number } };

/**
 * Leads by status, as `groupBy({ by: ["status"], _count: true })` returns them.
 * Statuses come out in first-seen order; callers that care sort them.
 */
export function foldByStatus(rows: readonly LeadGroupRow[]): StatusGroupRow[] {
  const map = new Map<string, StatusGroupRow>();
  for (const r of rows) {
    const cur = map.get(r.status);
    if (!cur) {
      map.set(r.status, { status: r.status, _count: r._count });
      continue;
    }
    cur._count += r._count;
  }
  return Array.from(map.values());
}

/** Totals across channels, as `adClick.aggregate({ _count: { _all, lineClickedAt } })`. */
export function foldClicks(rows: readonly ClickGroupRow[]): { _all: number; lineClickedAt: number } {
  return rows.reduce(
    (t, r) => ({ _all: t._all + r._count._all, lineClickedAt: t.lineClickedAt + r._count.lineClickedAt }),
    { _all: 0, lineClickedAt: 0 },
  );
}
