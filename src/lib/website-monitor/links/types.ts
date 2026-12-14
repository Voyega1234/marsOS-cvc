/** Website Monitor layer 2: shapes shared by the API and the screens. No server imports, safe for client components. */
import type { AuditOverviewFields } from "./audit-types";

export type LinkArea = "content" | "menu" | "footer" | "page" | "none";
export type LinkScanStatus = "RUNNING" | "DONE" | "FAILED";
export type LinkScanPhase = "seed" | "crawl" | "verify" | "audit" | "finish";

export interface LinkConfigDto {
  enabled: boolean;
  frequency: "weekly" | "daily";
  weekday: number;
  hour: number;
  maxPages: number;
  checkExternal: boolean;
  nextRunAt: string | null;
}

export interface LinkScanDto {
  id: string;
  trigger: string;
  status: LinkScanStatus;
  phase: LinkScanPhase;
  maxPages: number;
  checkExternal: boolean;
  pagesCrawled: number;
  urlsChecked: number;
  brokenTargets: number;
  brokenRefs: number;
  newBroken: number;
  fixedCount: number;
  truncated: boolean;
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface LinkSourceDto {
  url: string;
  anchor: string | null;
  area: LinkArea;
}

export interface BrokenTargetDto {
  targetUrl: string;
  httpStatus: number | null;
  error: string | null;
  internal: boolean;
  inlinkCount: number;
  firstSeenAt: string;
  lastSeenAt: string;
  lastOkAt: string | null;
  resolvedAt: string | null;
  isNew: boolean;
  sources: LinkSourceDto[];
}

export interface LinksMonitorResponse {
  monitor: { id: string; name: string; url: string; paused: boolean };
  config: LinkConfigDto;
  latestScan: LinkScanDto | null;
  running: LinkScanDto | null;
  openCount: number;
  fixedCount: number;
  state: "open" | "fixed";
  issues: BrokenTargetDto[];
  /** Finished scans, newest first (up to 60): the choices of the round picker. */
  scans: LinkScanDto[];
  /** True when the live state is shown. False when an earlier round was asked with `scanId`. */
  isLatest: boolean;
  /** The scan of the earlier round that is shown. Null on the live state, and null when that scan row was cleaned up. */
  viewScan: LinkScanDto | null;
  /** End of the earlier round that is shown (ISO). Null on the live state. */
  viewAt: string | null;
}

export interface LinksOverviewRow extends AuditOverviewFields {
  id: string;
  name: string;
  url: string;
  paused: boolean;
  config: LinkConfigDto;
  latestScan: LinkScanDto | null;
  openBroken: number;
}

export interface LinksOverviewResponse {
  monitors: LinksOverviewRow[];
}

export const DEFAULT_LINK_CONFIG = {
  enabled: false,
  frequency: "weekly" as const,
  weekday: 1,
  hour: 9,
  maxPages: 0,
  checkExternal: false,
};

/** `maxPages` value that means "every page of the site" (owner's order, 2026-12-11). */
export const NO_PAGE_LIMIT = 0;
/**
 * Safety ceiling on the working set of one scan: pages, files and resources together. It applies to every scan,
 * also to one without a page limit, so a site that makes endless URLs (calendars, filters) cannot run forever.
 */
export const MAX_SCAN_URLS = 20_000;
/** Range of a page limit that is set by hand; `NO_PAGE_LIMIT` is allowed besides it. */
export const MIN_MAX_PAGES = 50;
export const MAX_MAX_PAGES = MAX_SCAN_URLS;
/** The number shown first when someone switches a site from "every page" to a limit. */
export const DEFAULT_LIMITED_PAGES = 500;
