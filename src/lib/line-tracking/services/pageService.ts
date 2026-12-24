// The website page behind each lead, and the funnel per page. The stage and revenue rules
// are the ones of the channel funnel (funnelStages.ts, sales.ts), so both tables of a page
// add up to the same totals.
import { cache } from "react";
import { prisma } from "@/lib/prisma";
import { createdAtFilter, createdAtWhere, type ResolvedRange } from "@/lib/line-tracking/date-range";
import { stagesReached } from "@/lib/line-tracking/funnelStages";
import {
  UNKNOWN_PAGE,
  emptyPageRow,
  sortPageRows,
  sourcePageOf,
  type PageFunnelRow,
  type SourcePage,
} from "@/lib/line-tracking/sourcePage";
import { loadPressedPages } from "./clickSignalService";
import { listSales } from "./sales";

// Postgres takes at most 32,767 values in one statement.
const IDS_PER_QUERY = 5_000;

/** The page of every click id that belongs to this project. Unknown ids are absent. */
export async function loadSourcePages(
  projectId: string,
  clickIds: readonly (string | null | undefined)[],
): Promise<Map<string, SourcePage>> {
  const ids = Array.from(new Set(clickIds.filter((id): id is string => !!id)));
  const pages = new Map<string, SourcePage>();
  for (let at = 0; at < ids.length; at += IDS_PER_QUERY) {
    const batch = ids.slice(at, at + IDS_PER_QUERY);
    const [clicks, pressed] = await Promise.all([
      prisma.adClick.findMany({
        where: { projectId, clickId: { in: batch } },
        select: { clickId: true, landingUrl: true },
      }),
      loadPressedPages(batch),
    ]);
    for (const c of clicks) pages.set(c.clickId, sourcePageOf(pressed.get(c.clickId), c.landingUrl));
  }
  return pages;
}

/**
 * The leads (of the given ones) whose click was matched by time, not by an id: their page is
 * an estimate. leadService writes how it matched in the first history row.
 */
export async function guessedLeadIds(leadIds: string[]): Promise<Set<string>> {
  if (leadIds.length === 0) return new Set();
  const rows = await prisma.leadStatusHistory.findMany({
    where: { leadId: { in: leadIds }, oldStatus: null, note: { startsWith: "Lead created from LINE add (guess" } },
    select: { leadId: true },
  });
  return new Set(rows.map((r) => r.leadId));
}

const pageFunnelCached = cache(
  async (projectId: string, fromMs: number | null, toMs: number | null, withClicks: boolean): Promise<PageFunnelRow[]> => {
    const range: ResolvedRange =
      fromMs == null && toMs == null
        ? undefined
        : { ...(fromMs != null ? { from: new Date(fromMs) } : {}), ...(toMs != null ? { to: new Date(toMs) } : {}) };
    const inRange = { projectId, ...createdAtWhere(range) };
    const [presses, leads, lost, sales] = await Promise.all([
      withClicks
        ? prisma.adClick.findMany({ where: { ...inRange, lineClickedAt: { not: null } }, select: { clickId: true } })
        : [],
      prisma.lead.findMany({ where: inRange, select: { id: true, status: true, clickId: true } }),
      prisma.lead.findMany({
        where: { ...inRange, status: "LOST" },
        select: { id: true, statusHistory: { select: { newStatus: true } } },
      }),
      listSales(projectId, createdAtFilter(range)),
    ]);
    const pages = await loadSourcePages(projectId, [
      ...presses.map((c) => c.clickId),
      ...leads.map((l) => l.clickId),
      ...sales.map((s) => s.clickId),
    ]);
    const historyOf = new Map(lost.map((l) => [l.id, l.statusHistory.map((h) => h.newStatus)]));

    const rows = new Map<string, PageFunnelRow>();
    const row = (clickId: string | null) => {
      const page = (clickId && pages.get(clickId)) || UNKNOWN_PAGE;
      const existing = rows.get(page.key);
      if (existing) return existing;
      const created = emptyPageRow(page);
      rows.set(page.key, created);
      return created;
    };
    for (const c of presses) row(c.clickId).btnClicks += 1;
    for (const l of leads) {
      const r = row(l.clickId);
      const reached = stagesReached(l.status, historyOf.get(l.id));
      r.leads += 1;
      if (reached.contacted) r.contacted += 1;
      if (reached.qualified) r.qualified += 1;
      if (reached.quoted) r.quoted += 1;
      if (reached.purchased) r.purchases += 1;
      if (l.clickId && pages.get(l.clickId)?.kind === "entry") r.entryLeads += 1;
    }
    for (const s of sales) row(s.clickId).revenue += s.value;
    return sortPageRows(Array.from(rows.values()));
  },
);

/**
 * Button press → lead → purchase per website page. `withClicks: false` leaves the presses
 * out (always 0) for a view that does not show them: they are by far the most rows.
 */
export function getPageFunnel(
  projectId: string,
  range?: ResolvedRange,
  opts: { withClicks?: boolean } = {},
): Promise<PageFunnelRow[]> {
  return pageFunnelCached(projectId, range?.from?.getTime() ?? null, range?.to?.getTime() ?? null, opts.withClicks ?? true);
}
