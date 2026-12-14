/** Website Monitor, site audit: the pure parts of sending the latest audit report to Slack by hand. No database here. */
import { areaRank } from "./crawl";
import type { BrokenLinksReport, MessageTarget } from "./message";

/** The columns of an open wm_link_issues row that the Slack message needs. */
export interface OpenIssueRow {
  targetUrl: string;
  targetHash: string;
  httpStatus: number | null;
  error: string | null;
  sourceUrl: string;
  sourceHash: string;
  anchor: string | null;
  area: string;
  inlinkCount: number;
  lastOkAt: Date | null;
  firstSeenAt: Date;
}

export interface BuildBrokenOptions {
  /** A target is new when one of its rows was first seen at or after this time (the start of the scan). Null = nothing is new. */
  newSince: Date | null;
  fixedCount: number;
  pagesScanned: number;
}

/**
 * Rebuilds the broken links part of a scan message from the open issue rows of one site, so a message sent by hand
 * carries the same figures as the automatic one. Null when the site has no open broken link.
 */
export function buildBrokenReport(
  rows: OpenIssueRow[],
  monitor: { id: string; name: string; url: string },
  opts: BuildBrokenOptions,
): BrokenLinksReport | null {
  if (rows.length === 0) return null;
  const groups = new Map<string, OpenIssueRow[]>();
  for (const r of rows) {
    const list = groups.get(r.targetHash);
    if (list) list.push(r);
    else groups.set(r.targetHash, [r]);
  }
  const pages = new Set<string>();
  const targets: MessageTarget[] = [];
  for (const list of Array.from(groups.values())) {
    const first = list[0];
    const withSource = list.filter((r) => r.sourceHash !== "");
    for (const r of withSource) if (r.sourceUrl) pages.add(r.sourceUrl);
    const okTimes = list.map((r) => r.lastOkAt).filter((d): d is Date => d !== null);
    targets.push({
      url: first.targetUrl,
      httpStatus: first.httpStatus,
      error: first.error,
      inlinkCount: Math.max(...list.map((r) => r.inlinkCount)),
      isNew: opts.newSince !== null && list.some((r) => r.firstSeenAt.getTime() >= opts.newSince!.getTime()),
      lastOkAt: okTimes.length ? new Date(Math.max(...okTimes.map((d) => d.getTime()))) : null,
      sources: withSource
        .sort((a, b) => areaRank(a.area) - areaRank(b.area) || (a.sourceUrl < b.sourceUrl ? -1 : a.sourceUrl > b.sourceUrl ? 1 : 0))
        .map((r) => ({ url: r.sourceUrl, anchor: r.anchor, area: r.area })),
    });
  }
  // Same order as the scan: the targets stay in a stable order (the message sorts them again, new and most linked first).
  targets.sort((a, b) => (a.url < b.url ? -1 : a.url > b.url ? 1 : 0));
  return {
    monitor: { id: monitor.id, name: monitor.name, url: monitor.url },
    targets,
    pagesAffected: pages.size,
    newCount: targets.filter((t) => t.isNew).length,
    fixedCount: opts.fixedCount,
    pagesScanned: opts.pagesScanned,
  };
}

/** Date and time of a moment in Bangkok, as `YYYY-MM-DD HH:mm`. */
function bangkokDateTime(d: Date): string {
  return new Date(d.getTime() + 7 * 3600_000).toISOString().slice(0, 16).replace("T", " ");
}

/** The line that marks a message as sent by hand. */
export function manualNote(finishedAt: Date): string {
  return `ส่งด้วยมือจากหน้า Site Audit · รายงานรอบ ${bangkokDateTime(finishedAt)}`;
}
