/**
 * Website Monitor layer 2: the broken-link crawler. The cron route calls runLinkCron once a minute; a scan lives over
 * several of those calls (claimToken + heartbeatAt keep two calls off the same scan). No AI, no paid API.
 *
 * Lifecycle of a scan: seed -> crawl -> verify -> audit -> finish. Every step can be repeated safely after a crash.
 */
import { randomUUID } from "node:crypto";
import type { Prisma, WmLinkScan, WmMonitor } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { startCostMeter } from "../cost";
import { closeScanCost, recordScanCost } from "../cost-record";
import type { SlackBlockTiers } from "../slack";
import { sqlUtc } from "../util";
import { RETRY_CLIENT_STATUSES, classify, isTransient } from "./classify";
import { auditBestEffort, auditHousekeeping, auditStorageKnownMissing, dropAuditPagesOfScan, dropAuditRowsOfMonitors, dropOlderAuditPages, loadAuditSlackData, runAuditPhase, upsertAuditPage } from "./audit-store";
import { pageRecordOf } from "./audit-map";
import { crawlBestEffort, crawlStorageKnownMissing } from "./crawler-storage";
import { dropCrawlItemsOfScan, dropOlderCrawlItems, storeCrawlItems } from "./crawler-store";
import { imageFlagsAnchor } from "./crawler-types";
import { extractPageFacts } from "./audit-extract";
import { LINK_AREAS, isLinkArea, type PageFacts } from "./audit-model";
import { auditMessage } from "./audit-message";
import { kindOf } from "./audit-rules";
import { areaRank, planUrls } from "./crawl";
import { extractLinks, type ExtractedLink } from "./extract";
import { fetchUrl, type LinkFetchOptions, type LinkFetchResult } from "./fetch";
import { allFixedMessage, brokenLinksMessage, type BrokenLinksReport, type MessageTarget } from "./message";
import { nextRunAt } from "./schedule";
import { auditBlockTiers, brokenLinksBlockTiers } from "./slack-blocks";
import { MAX_SCAN_URLS } from "./types";
import { MAX_SITEMAP_FILES, SITEMAP_FALLBACK_PATHS, isGzipSitemap, parseSitemap, robotsSitemaps } from "./sitemap";
import { chunk, linksStorageKnownMissing, noteLinksMissing } from "./store";
import { brokenStatusText } from "./labels";
import { hasAssetExtension, isSameSite, normalizeUrl, shouldSkipUrl, urlHash } from "./url";

/** No new work is started after this point of a call (the route is cut at 60 s). */
const CALL_BUDGET_MS = 45_000;
const FETCH_CONCURRENCY = 4;
const HEARTBEAT_MS = 20_000;
const CLAIM_STALE_MS = 90_000;
const MAX_NEW_SCANS_PER_CALL = 5;
const MAX_CLAIMS_PER_CALL = 3;
/**
 * A scan still running after this long is closed as failed. 12 hours since sites are scanned without a page limit by
 * default: a large site, or many sites that start in the same hour and take turns (3 per call), needs more than 3.
 */
const MAX_SCAN_AGE_HOURS = 12;
const MAX_SCAN_AGE_MS = MAX_SCAN_AGE_HOURS * 3600_000;
const BATCH = 16;
/** The audit phase starts only when the call has at least this much time left. */
const AUDIT_MIN_MS = 10_000;
/**
 * The crawl items (links and images kept for the Crawler page) are written only when the call has at least this much
 * time left, and the step is cut at the end of the call budget (storeCrawlItems). 30 s covers a scan at the URL cap
 * (measured: 4 s, up to 15 s in the worst case); a call that has less left leaves the step to the next call.
 */
const CRAWL_ITEMS_MIN_MS = 30_000;
/** Safety cap on the working set of one scan (not in the spec); it also bounds a scan without a page limit. */
const MAX_URL_ROWS = MAX_SCAN_URLS;
const MAX_SOURCES_PER_TARGET = 50;
const KNOWN_KEEP_MS = 60 * 86400_000;
const SEED_SITEMAP_BUDGET_MS = 30_000;
const VERIFY_GAP_MS = 30_000;
const HOUSEKEEPING_EVERY_MS = 3600_000;
const TRANSIENT_ERRORS = ["timeout", "dns", "refused", "reset", "tls", "network"];
/** The second look goes slower than the crawl: a site that answered 5xx because it was asked too fast gets room to answer. */
const VERIFY_CONCURRENCY = 2;

export interface LinkRunSummary {
  started: number;
  advanced: number;
  finished: number;
  ms: number;
}

export interface LinkRunnerDeps {
  fetch: (url: string, options: LinkFetchOptions) => Promise<LinkFetchResult>;
  /** `tiers` are the table layouts of the message, richest first; `text` is the plain fallback and the notification text. */
  sendSlack: (orgId: string, monitorId: string, text: string, tiers?: SlackBlockTiers) => Promise<{ ok: boolean; error: string | null }>;
  appUrl: () => string | null;
  verifyGapMs: number;
}

const defaultDeps: LinkRunnerDeps = {
  fetch: fetchUrl,
  async sendSlack(orgId, monitorId, text, tiers) {
    // Loaded on use: the channel module is created by another change of the same feature.
    const { sendToMonitor } = await import("@/lib/website-monitor/slack-channels");
    return sendToMonitor(orgId, monitorId, text, tiers ?? [], "audit");
  },
  appUrl: () => process.env.VERCEL_PROJECT_PRODUCTION_URL || null,
  verifyGapMs: VERIFY_GAP_MS,
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Runs `worker` over `items` with `size` lanes; no item is started after `deadline`. */
async function pool<T>(items: T[], size: number, deadline: number, worker: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const lanes = Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) {
      if (Date.now() >= deadline) return;
      const item = items[next++];
      await worker(item);
    }
  });
  await Promise.all(lanes);
}

/** The table layouts of a message; a failure to build them never costs the message, which then goes out as text. */
function layoutOrNone(build: () => SlackBlockTiers): SlackBlockTiers {
  try {
    return build();
  } catch (e) {
    log("could not build the Slack table layout, sending text", e);
    return [];
  }
}

function log(message: string, e?: unknown): void {
  console.warn(`[website-monitor links] ${message}${e === undefined ? "" : `: ${e instanceof Error ? e.message : String(e)}`}`);
}

interface Claim {
  scan: WmLinkScan;
  token: string;
  /** Heartbeat of the scan as it was before this claim: the time its previous owner last worked on it. */
  previousHeartbeat: Date;
}

interface Ctx {
  claim: Claim;
  monitor: WmMonitor;
  siteHost: string;
  home: string;
  deadline: number;
  lost: boolean;
  homeChecked: boolean;
}

export function createLinkRunner(deps: LinkRunnerDeps = defaultDeps) {
  let lastHousekeeping = 0;

  // -------------------------------------------------------------------------
  // Starting and claiming
  // -------------------------------------------------------------------------

  async function deleteWorking(scanId: string): Promise<void> {
    await prisma.wmLinkRef.deleteMany({ where: { scanId } });
    await prisma.wmLinkUrl.deleteMany({ where: { scanId } });
  }

  async function failScan(scanId: string, reason: string, now = new Date()): Promise<void> {
    await prisma.wmLinkScan.update({ where: { id: scanId }, data: { status: "FAILED", finishedAt: now, error: reason, claimToken: null, heartbeatAt: now } });
    await deleteWorking(scanId);
    await dropAuditPagesOfScan(scanId);
    await dropCrawlItemsOfScan(scanId);
    await closeScanCost(scanId);
  }

  async function failStaleScans(now: Date): Promise<void> {
    const stale = await prisma.wmLinkScan.findMany({
      where: { status: "RUNNING", startedAt: { lt: new Date(now.getTime() - MAX_SCAN_AGE_MS) } },
      select: { id: true },
    });
    for (const s of stale) {
      await failScan(s.id, `สแกนใช้เวลานานเกิน ${MAX_SCAN_AGE_HOURS} ชั่วโมง ระบบจึงปิดการสแกนนี้ ผลที่ได้ไม่ครบจึงไม่นับว่าแก้ลิงก์ใดแล้ว`, now);
    }
  }

  /** Starts the scans that are due. The config's nextRunAt moves first, so a crash can never start the same slot twice. */
  async function startDueScans(now: Date): Promise<number> {
    const configs = await prisma.wmLinkConfig.findMany({
      where: { enabled: true, nextRunAt: { lte: now } },
      orderBy: { nextRunAt: "asc" },
      take: 50,
    });
    if (!configs.length) return 0;
    const ids = configs.map((c) => c.monitorId);
    const [monitors, running] = await Promise.all([
      prisma.wmMonitor.findMany({ where: { id: { in: ids } }, select: { id: true, paused: true } }),
      prisma.wmLinkScan.findMany({ where: { monitorId: { in: ids }, status: "RUNNING" }, select: { monitorId: true } }),
    ]);
    const monitorById = new Map(monitors.map((m) => [m.id, m]));
    const busy = new Set(running.map((r) => r.monitorId));
    let started = 0;
    for (const c of configs) {
      if (started >= MAX_NEW_SCANS_PER_CALL) break;
      const claimed = await prisma.wmLinkConfig.updateMany({
        where: { id: c.id, nextRunAt: c.nextRunAt },
        data: { nextRunAt: nextRunAt(c, now) },
      });
      if (claimed.count !== 1) continue;
      const m = monitorById.get(c.monitorId);
      if (!m || m.paused || busy.has(c.monitorId)) continue;
      await prisma.wmLinkScan.create({
        data: {
          monitorId: c.monitorId,
          organizationId: c.organizationId,
          trigger: "schedule",
          maxPages: c.maxPages,
          checkExternal: c.checkExternal,
          startedAt: now,
          heartbeatAt: now,
        },
      });
      busy.add(c.monitorId);
      started++;
    }
    return started;
  }

  async function claimScans(): Promise<Claim[]> {
    const cond: Prisma.WmLinkScanWhereInput = {
      status: "RUNNING",
      OR: [{ claimToken: null }, { heartbeatAt: { lt: new Date(Date.now() - CLAIM_STALE_MS) } }],
    };
    const candidates = await prisma.wmLinkScan.findMany({ where: cond, orderBy: { heartbeatAt: "asc" }, take: MAX_CLAIMS_PER_CALL });
    const claims: Claim[] = [];
    for (const c of candidates) {
      const token = randomUUID();
      const won = await prisma.wmLinkScan.updateMany({
        where: { id: c.id, ...cond },
        data: { claimToken: token, heartbeatAt: new Date() },
      });
      if (won.count === 1) claims.push({ scan: { ...c, claimToken: token }, token, previousHeartbeat: c.heartbeatAt });
    }
    return claims;
  }

  async function release(ctx: Ctx, heartbeatAt: Date = new Date()): Promise<void> {
    await prisma.wmLinkScan.updateMany({
      where: { id: ctx.claim.scan.id, claimToken: ctx.claim.token },
      data: { claimToken: null, heartbeatAt },
    });
  }

  // -------------------------------------------------------------------------
  // Seed
  // -------------------------------------------------------------------------

  /** Adds URLs to the working set; returns the hashes that now have a row (new or already there). */
  async function addUrls(scan: WmLinkScan, siteHost: string, items: { url: string; foundOn: string; resource?: boolean }[]): Promise<Set<string>> {
    const unique = new Map<string, { url: string; hash: string; foundOn: string; resource?: boolean }>();
    for (const it of items) {
      const hash = urlHash(it.url);
      const old = unique.get(hash);
      // A URL that is both a link and a resource is a link: it may be read as a page.
      if (!old || (old.resource && !it.resource)) unique.set(hash, { url: it.url, hash, foundOn: it.foundOn, resource: it.resource });
    }
    const present = new Set<string>();
    if (unique.size === 0) return present;
    const hashes = Array.from(unique.keys());
    for (const part of chunk(hashes, 1000)) {
      const rows = await prisma.wmLinkUrl.findMany({ where: { scanId: scan.id, urlHash: { in: part } }, select: { urlHash: true } });
      for (const r of rows) present.add(r.urlHash);
    }
    const fresh = hashes.filter((h) => !present.has(h)).map((h) => unique.get(h)!);
    if (fresh.length) {
      const [totalRows, pageRows] = await Promise.all([
        prisma.wmLinkUrl.count({ where: { scanId: scan.id } }),
        prisma.wmLinkUrl.count({ where: { scanId: scan.id, kind: "page" } }),
      ]);
      const plan = planUrls({ items: fresh, siteHost, checkExternal: scan.checkExternal, maxPages: scan.maxPages, maxRows: MAX_URL_ROWS, pageRows, totalRows });
      for (const part of chunk(plan.rows, 500)) {
        await prisma.wmLinkUrl.createMany({
          data: part.map((r) => ({ scanId: scan.id, urlHash: r.hash, url: r.url, kind: r.kind, internal: r.internal, depth: r.foundOn === "seed" || r.foundOn === "sitemap" || r.foundOn === "known" ? 0 : 1, foundOn: r.foundOn })),
          skipDuplicates: true,
        });
        for (const r of part) present.add(r.hash);
      }
      if (plan.truncated && !scan.truncated) {
        scan.truncated = true;
        await prisma.wmLinkScan.update({ where: { id: scan.id }, data: { truncated: true } });
      }
    }
    return present;
  }

  /** robots.txt `Sitemap:` lines, then the usual paths; nested indexes; at most 50 files; gzip files skipped. */
  async function discoverSitemapUrls(origin: string, siteHost: string, until: number): Promise<string[]> {
    const queue: string[] = [];
    const seenFiles = new Set<string>();
    const push = (u: string | null) => {
      if (u && !seenFiles.has(u) && isSameSite(u, siteHost) && !isGzipSitemap(u)) {
        seenFiles.add(u);
        queue.push(u);
      }
    };
    const robots = await deps.fetch(`${origin}/robots.txt`, { wantBody: true, accept: "text" });
    if (robots.status === 200 && robots.html) for (const s of robotsSitemaps(robots.html)) push(normalizeUrl(s, origin));
    for (const p of SITEMAP_FALLBACK_PATHS) push(normalizeUrl(p, origin));

    const pages: string[] = [];
    let fetched = 0;
    while (queue.length && fetched < MAX_SITEMAP_FILES && Date.now() < until) {
      const batch = queue.splice(0, Math.min(FETCH_CONCURRENCY, MAX_SITEMAP_FILES - fetched));
      fetched += batch.length;
      const results = await Promise.all(batch.map((u) => deps.fetch(u, { wantBody: true, accept: "text" })));
      for (const r of results) {
        if (r.status !== 200 || !r.html) continue;
        const parsed = parseSitemap(r.html);
        for (const loc of parsed.locs) {
          if (parsed.kind === "index") push(normalizeUrl(loc, origin));
          else pages.push(loc);
        }
      }
    }
    return pages;
  }

  async function seedScan(ctx: Ctx): Promise<void> {
    const { scan } = ctx.claim;
    const origin = new URL(ctx.monitor.url).origin;
    const items: { url: string; foundOn: string }[] = [{ url: ctx.home, foundOn: "seed" }];
    const monitorUrl = normalizeUrl(ctx.monitor.url, ctx.monitor.url);
    if (monitorUrl) items.push({ url: monitorUrl, foundOn: "seed" });
    // The homepage and the monitor URL go in first so they are fetched first, whatever the sitemap holds.
    await addUrls(scan, ctx.siteHost, items);

    const locs = await discoverSitemapUrls(origin, ctx.siteHost, Date.now() + SEED_SITEMAP_BUDGET_MS);
    const sitemapItems: { url: string; foundOn: string }[] = [];
    for (const loc of locs) {
      const n = normalizeUrl(loc, origin);
      if (!n) continue;
      const u = new URL(n);
      if (!isSameSite(u, ctx.siteHost) || shouldSkipUrl(u)) continue;
      sitemapItems.push({ url: n, foundOn: "sitemap" });
    }
    await addUrls(scan, ctx.siteHost, sitemapItems);

    const known = await prisma.wmLinkKnown.findMany({ where: { monitorId: scan.monitorId }, select: { url: true }, take: 20_000 });
    const knownItems: { url: string; foundOn: string }[] = [];
    for (const k of known) {
      const n = normalizeUrl(k.url, origin);
      if (!n) continue;
      const u = new URL(n);
      if (!isSameSite(u, ctx.siteHost) || shouldSkipUrl(u)) continue;
      knownItems.push({ url: n, foundOn: "known" });
    }
    await addUrls(scan, ctx.siteHost, knownItems);
  }

  // -------------------------------------------------------------------------
  // Crawl and verify
  // -------------------------------------------------------------------------

  async function recordLinks(ctx: Ctx, sourceUrl: string, links: ExtractedLink[]): Promise<void> {
    const { scan } = ctx.claim;
    const sourceHash = urlHash(sourceUrl);
    const candidates = links.filter((l) => l.url !== sourceUrl);
    if (!candidates.length) return;
    const present = await addUrls(scan, ctx.siteHost, candidates.map((l) => ({ url: l.url, foundOn: sourceUrl })));
    const refs = candidates
      .map((l) => ({ scanId: scan.id, sourceHash, targetHash: urlHash(l.url), anchor: l.anchor || null, area: l.area }))
      .filter((r) => present.has(r.targetHash));
    for (const part of chunk(refs, 500)) await prisma.wmLinkRef.createMany({ data: part, skipDuplicates: true });
  }

  /** What a page loads (images, scripts, styles, canonical, hreflang) joins the working set as status-only targets, with a ref of its own area. */
  async function recordResources(ctx: Ctx, sourceUrl: string, resources: PageFacts["resources"]): Promise<void> {
    const { scan } = ctx.claim;
    const sourceHash = urlHash(sourceUrl);
    const candidates = resources.filter((x) => x.url !== sourceUrl);
    if (!candidates.length) return;
    const present = await addUrls(scan, ctx.siteHost, candidates.map((x) => ({ url: x.url, foundOn: sourceUrl, resource: true })));
    // The unique key of a ref is (scan, source, target): a clickable link written before keeps its area.
    const refs = candidates
      // An image reference carries the flags of its <img> in the anchor column (crawler-types.ts); nothing reads the anchor of a non-link reference.
      .map((x) => ({ scanId: scan.id, sourceHash, targetHash: urlHash(x.url), anchor: x.area === "image" && x.flags !== undefined ? imageFlagsAnchor(x.flags) : null, area: x.area }))
      .filter((x) => present.has(x.targetHash));
    for (const part of chunk(refs, 500)) await prisma.wmLinkRef.createMany({ data: part, skipDuplicates: true });
  }

  async function processRow(ctx: Ctx, row: { id: bigint; url: string; kind: string; internal: boolean; foundOn: string | null }): Promise<void> {
    const wantBody = row.kind === "page";
    const r = await deps.fetch(row.url, { wantBody });
    let facts: PageFacts | null = null;
    let linkCounts: { internal: number; external: number } | undefined;
    if (wantBody && r.status === 200 && !r.error && r.html && isSameSite(r.finalUrl, ctx.siteHost)) {
      if (r.redirected) {
        // A page that redirected is not read under its own URL: its destination is crawled as a page of its own.
        const dest = normalizeUrl(r.finalUrl, r.finalUrl);
        if (dest && urlHash(dest) !== urlHash(row.url)) await addUrls(ctx.claim.scan, ctx.siteHost, [{ url: dest, foundOn: row.url }]);
      } else {
        const links = extractLinks(r.html, r.finalUrl);
        await recordLinks(ctx, row.url, links);
        // Links of the page to the same site and to other sites, one per target URL (the page itself is not counted).
        let internal = 0;
        let external = 0;
        for (const l of links) {
          if (l.url === row.url) continue;
          if (isSameSite(l.url, ctx.siteHost)) internal++;
          else external++;
        }
        linkCounts = { internal, external };
        if (!auditStorageKnownMissing() && kindOf(r.contentType, row.url) === "page") {
          facts = await auditBestEffort("read the page facts", async () => extractPageFacts(r.html as string, r.finalUrl, r.xRobotsTag));
          if (facts && facts.resources.length) await recordResources(ctx, row.url, facts.resources);
        }
      }
    }
    await prisma.wmLinkUrl.update({
      where: { id: row.id },
      data: {
        state: "DONE",
        attempts: { increment: 1 },
        httpStatus: r.status,
        error: r.error,
        finalUrl: r.redirected ? r.finalUrl.slice(0, 2000) : null,
      },
    });
    if (row.internal && !auditStorageKnownMissing()) {
      await auditBestEffort("write an audit page", () =>
        upsertAuditPage({ monitorId: ctx.claim.scan.monitorId, scanId: ctx.claim.scan.id }, pageRecordOf({ url: row.url, foundOn: row.foundOn, result: r, facts, links: linkCounts })),
      );
    }
  }

  async function updateCounters(scanId: string): Promise<void> {
    const [urlsChecked, pagesCrawled] = await Promise.all([
      prisma.wmLinkUrl.count({ where: { scanId, state: "DONE" } }),
      prisma.wmLinkUrl.count({ where: { scanId, state: "DONE", kind: "page" } }),
    ]);
    await prisma.wmLinkScan.update({ where: { id: scanId }, data: { urlsChecked, pagesCrawled } });
  }

  /** Why the homepage cannot be the start of a scan, or null when it is fine (or not fetched yet). */
  async function homepageProblem(ctx: Ctx): Promise<string | null> {
    const row = await prisma.wmLinkUrl.findFirst({ where: { scanId: ctx.claim.scan.id, urlHash: urlHash(ctx.home) } });
    if (!row || row.state !== "DONE") return null;
    const verdict = classify(row.httpStatus, row.error);
    if (verdict === "ok") return null;
    if (verdict === "blocked") {
      return `เว็บไม่ให้ตัวตรวจเข้าหน้าแรก (${row.error === "challenge" ? "บอตเช็ก" : `HTTP ${row.httpStatus}`}) จึงสแกนลิงก์ไม่ได้ ให้ผู้ดูแลเว็บอนุญาต User-Agent MarsWebsiteMonitor/1.0 ระบบไม่นับว่าแก้ลิงก์เสียใดแล้ว`;
    }
    if (isTransient(row.httpStatus, row.error) && row.attempts < 2) return null;
    return `เปิดหน้าแรกของเว็บไม่ได้ (${brokenStatusText(row.httpStatus, row.error)}) จึงไม่สแกน ระบบไม่นับว่าแก้ลิงก์เสียใดแล้ว`;
  }

  /** True when no PENDING row is left. */
  async function crawlPhase(ctx: Ctx): Promise<{ done: boolean; failed: string | null }> {
    const scanId = ctx.claim.scan.id;
    while (Date.now() < ctx.deadline && !ctx.lost) {
      const rows = await prisma.wmLinkUrl.findMany({ where: { scanId, state: "PENDING" }, orderBy: { id: "asc" }, take: BATCH, select: { id: true, url: true, kind: true, internal: true, foundOn: true } });
      if (!rows.length) return { done: true, failed: null };
      await pool(rows, FETCH_CONCURRENCY, ctx.deadline, (row) => processRow(ctx, row));
      await updateCounters(scanId);
      if (!ctx.homeChecked) {
        const home = await prisma.wmLinkUrl.findFirst({ where: { scanId, urlHash: urlHash(ctx.home), state: "DONE" }, select: { id: true } });
        if (home) {
          ctx.homeChecked = true;
          // Only a refusal ends the scan this early; a failure is retried in the verify phase first.
          const problem = await homepageProblem(ctx);
          if (problem) return { done: false, failed: problem };
        }
      }
    }
    return { done: false, failed: null };
  }

  const retryWhere = (scanId: string): Prisma.WmLinkUrlWhereInput => ({
    scanId,
    state: "DONE",
    attempts: { lte: 1 },
    OR: [
      { AND: [{ httpStatus: { gte: 500, lt: 600 } }, { error: null }] },
      { AND: [{ httpStatus: { in: RETRY_CLIENT_STATUSES } }, { error: null }] },
      { error: { in: TRANSIENT_ERRORS } },
    ],
  });

  /** True when every row that needed a second look has had it. */
  /** "waiting" = the 30 s gap has not passed and nothing was fetched; "more" = the call ran out of time. */
  async function verifyPhase(ctx: Ctx): Promise<"done" | "waiting" | "more"> {
    const scanId = ctx.claim.scan.id;
    if ((await prisma.wmLinkUrl.count({ where: retryWhere(scanId) })) === 0) return "done";
    // A row is retried at least 30 s after its first try: the crawl ended when the previous owner last worked on the scan.
    if (Date.now() - ctx.claim.previousHeartbeat.getTime() < deps.verifyGapMs) return "waiting";
    while (Date.now() < ctx.deadline && !ctx.lost) {
      const rows = await prisma.wmLinkUrl.findMany({ where: retryWhere(scanId), orderBy: { id: "asc" }, take: BATCH, select: { id: true, url: true, kind: true, internal: true, foundOn: true } });
      if (!rows.length) break;
      await pool(rows, VERIFY_CONCURRENCY, ctx.deadline, (row) => processRow(ctx, row));
      await updateCounters(scanId);
    }
    return (await prisma.wmLinkUrl.count({ where: retryWhere(scanId) })) === 0 ? "done" : "more";
  }

  // -------------------------------------------------------------------------
  // Finish
  // -------------------------------------------------------------------------

  async function finishScan(ctx: Ctx): Promise<void> {
    const scan = ctx.claim.scan;
    const monitorId = scan.monitorId;
    const now = new Date();

    const problem = await homepageProblem(ctx);
    if (problem) {
      await failScan(scan.id, problem, now);
      return;
    }
    await updateCounters(scan.id);

    // (a) the broken set
    const candidates = await prisma.wmLinkUrl.findMany({
      where: { scanId: scan.id, state: "DONE", OR: [{ httpStatus: { gte: 400 } }, { error: { not: null } }] },
      select: { urlHash: true, url: true, internal: true, httpStatus: true, error: true },
    });
    const brokenAll = candidates.filter((c) => classify(c.httpStatus, c.error) === "broken");

    // (b) who links to each broken URL; only clickable links count, a file a page merely loads is not a broken link
    const refsByTarget = new Map<string, { sourceHash: string; anchor: string | null; area: string }[]>();
    const allSources = new Set<string>();
    const hasAnyRef = new Set<string>();
    for (const part of chunk(brokenAll.map((b) => b.urlHash), 500)) {
      const refs = await prisma.wmLinkRef.findMany({ where: { scanId: scan.id, targetHash: { in: part } }, select: { sourceHash: true, targetHash: true, anchor: true, area: true } });
      for (const r of refs) {
        hasAnyRef.add(r.targetHash);
        if (!isLinkArea(r.area)) continue;
        const list = refsByTarget.get(r.targetHash) ?? [];
        list.push({ sourceHash: r.sourceHash, anchor: r.anchor, area: r.area });
        refsByTarget.set(r.targetHash, list);
        allSources.add(r.sourceHash);
      }
    }
    // A broken URL that only non-link references point to gets no issue row; one nobody points to (seed, sitemap, known) keeps it.
    const broken = brokenAll.filter((b) => !hasAnyRef.has(b.urlHash) || refsByTarget.has(b.urlHash));
    const brokenHashes = broken.map((b) => b.urlHash);
    const sourceUrl = new Map<string, string>();
    for (const part of chunk(Array.from(allSources), 500)) {
      const rows = await prisma.wmLinkUrl.findMany({ where: { scanId: scan.id, urlHash: { in: part } }, select: { urlHash: true, url: true } });
      for (const r of rows) sourceUrl.set(r.urlHash, r.url);
    }
    const lastOk = new Map<string, Date>();
    for (const part of chunk(brokenHashes, 500)) {
      const rows = await prisma.wmLinkKnown.findMany({ where: { monitorId, urlHash: { in: part } }, select: { urlHash: true, lastOkAt: true } });
      for (const r of rows) lastOk.set(r.urlHash, r.lastOkAt);
    }
    const existing = new Map<string, { id: string; firstSeenAt: Date }>();
    for (const part of chunk(brokenHashes, 500)) {
      const rows = await prisma.wmLinkIssue.findMany({ where: { monitorId, targetHash: { in: part } }, select: { id: true, targetHash: true, sourceHash: true, firstSeenAt: true } });
      for (const r of rows) existing.set(`${r.targetHash}|${r.sourceHash}`, { id: r.id, firstSeenAt: r.firstSeenAt });
    }

    // (c) upsert the issue rows
    const creates: Prisma.WmLinkIssueCreateManyInput[] = [];
    const updates: Prisma.PrismaPromise<unknown>[] = [];
    const messageTargets: MessageTarget[] = [];
    const seenKeys = new Set<string>();
    for (const b of broken) {
      const refs = (refsByTarget.get(b.urlHash) ?? [])
        .filter((r) => sourceUrl.has(r.sourceHash))
        .sort((a, c) => areaRank(a.area) - areaRank(c.area) || (sourceUrl.get(a.sourceHash)! < sourceUrl.get(c.sourceHash)! ? -1 : 1));
      const inlinkCount = refs.length;
      const kept = refs.slice(0, MAX_SOURCES_PER_TARGET);
      const rows = inlinkCount
        ? kept.map((r) => ({ sourceHash: r.sourceHash, sourceUrl: sourceUrl.get(r.sourceHash)!, anchor: r.anchor, area: r.area }))
        : [{ sourceHash: "", sourceUrl: "", anchor: null as string | null, area: "none" }];
      const okAt = lastOk.get(b.urlHash) ?? null;
      let isNew = false;
      for (const r of rows) {
        const key = `${b.urlHash}|${r.sourceHash}`;
        seenKeys.add(key);
        const old = existing.get(key);
        if (!old) {
          isNew = true;
          creates.push({
            monitorId, organizationId: scan.organizationId, scanId: scan.id, targetUrl: b.url, targetHash: b.urlHash, internal: b.internal,
            httpStatus: b.httpStatus, error: b.error, sourceUrl: r.sourceUrl, sourceHash: r.sourceHash, anchor: r.anchor, area: r.area,
            inlinkCount, lastOkAt: okAt, firstSeenAt: now, lastSeenAt: now,
          });
        } else {
          if (old.firstSeenAt >= scan.startedAt) isNew = true;
          updates.push(
            prisma.wmLinkIssue.update({
              where: { id: old.id },
              data: {
                scanId: scan.id, lastSeenAt: now, httpStatus: b.httpStatus, error: b.error, internal: b.internal, targetUrl: b.url,
                sourceUrl: r.sourceUrl, anchor: r.anchor, area: r.area, inlinkCount, resolvedAt: null, ...(okAt ? { lastOkAt: okAt } : {}),
              },
            }),
          );
        }
      }
      messageTargets.push({
        url: b.url, httpStatus: b.httpStatus, error: b.error, inlinkCount, isNew, lastOkAt: okAt,
        sources: rows.map((r) => ({ url: r.sourceUrl, anchor: r.anchor, area: r.area })),
      });
    }
    for (const part of chunk(creates, 500)) await prisma.wmLinkIssue.createMany({ data: part, skipDuplicates: true });
    for (const part of chunk(updates, 100)) await prisma.$transaction(part);

    // (d) resolve what this scan did not see, but only when this scan fetched the evidence
    const unseen = await prisma.wmLinkIssue.findMany({
      where: { monitorId, resolvedAt: null, scanId: { not: scan.id } },
      select: { id: true, targetHash: true, sourceHash: true },
    });
    if (unseen.length) {
      const need = new Set<string>();
      for (const u of unseen) {
        need.add(u.targetHash);
        if (u.sourceHash) need.add(u.sourceHash);
      }
      const rowByHash = new Map<string, { kind: string; state: string; httpStatus: number | null; error: string | null }>();
      for (const part of chunk(Array.from(need), 500)) {
        const rows = await prisma.wmLinkUrl.findMany({ where: { scanId: scan.id, urlHash: { in: part } }, select: { urlHash: true, kind: true, state: true, httpStatus: true, error: true } });
        for (const r of rows) rowByHash.set(r.urlHash, r);
      }
      const refKeys = new Set<string>();
      for (const [target, list] of Array.from(refsByTarget.entries())) for (const r of list) refKeys.add(`${target}|${r.sourceHash}`);
      const brokenSet = new Set(brokenHashes);
      const toResolve: string[] = [];
      for (const u of unseen) {
        const t = rowByHash.get(u.targetHash);
        const targetOk = !!t && t.state === "DONE" && classify(t.httpStatus, t.error) === "ok";
        const s = u.sourceHash ? rowByHash.get(u.sourceHash) : undefined;
        const sourceRead = !!s && s.kind === "page" && s.state === "DONE" && s.httpStatus === 200 && !s.error;
        const linkGone = sourceRead && !(brokenSet.has(u.targetHash) && refKeys.has(`${u.targetHash}|${u.sourceHash}`));
        // A broken URL that no page linked to (it came from the sitemap or the known list) is taken off the known list,
        // so a later scan only meets it again when the sitemap or a page still names it. A complete scan that did not
        // meet it at all means nothing points to it any more.
        const nothingPointsToIt = !u.sourceHash && !t && !scan.truncated;
        if (targetOk || linkGone || nothingPointsToIt) toResolve.push(u.id);
      }
      for (const part of chunk(toResolve, 500)) {
        await prisma.wmLinkIssue.updateMany({ where: { id: { in: part }, resolvedAt: null }, data: { resolvedAt: now } });
      }
    }

    // (e) known pages
    const okRows = await prisma.wmLinkUrl.findMany({
      where: { scanId: scan.id, state: "DONE", internal: true, httpStatus: 200, error: null },
      select: { urlHash: true, url: true },
    });
    // A URL that pages only load (an image, a script) is not a page to remember.
    // One pass over the scan's references. The earlier form (NOT IN over a subquery) compared every reference with
    // every other one: on a real site with 580,000 references it ran for an hour and the scan never finished.
    const linkAreas = Array.from(LINK_AREAS) as string[];
    const resourceOnly = new Set(
      (
        await prisma.$queryRaw<{ h: string }[]>`
          SELECT "targetHash" AS h FROM "plans_seo_pipeline"."wm_link_refs"
          WHERE "scanId" = ${scan.id}
          GROUP BY "targetHash"
          HAVING bool_and("area" <> ALL(${linkAreas}::text[]))`
      ).map((r) => r.h),
    );
    const knownRows = okRows.filter((r) => !resourceOnly.has(r.urlHash));
    for (const part of chunk(knownRows, 500)) {
      await prisma.$executeRaw`
        INSERT INTO "plans_seo_pipeline"."wm_link_known" ("monitorId", "urlHash", "url", "lastOkAt")
        SELECT ${monitorId}, h, u, ${sqlUtc(now)}::text::timestamp
        FROM unnest(${part.map((r) => r.urlHash)}::text[], ${part.map((r) => r.url)}::text[]) AS t(h, u)
        ON CONFLICT ("monitorId", "urlHash") DO UPDATE SET "lastOkAt" = EXCLUDED."lastOkAt", "url" = EXCLUDED."url"`;
    }
    // After their last-OK dates were copied into the issues above.
    for (const part of chunk(brokenHashes, 500)) await prisma.wmLinkKnown.deleteMany({ where: { monitorId, urlHash: { in: part } } });
    await prisma.wmLinkKnown.deleteMany({ where: { monitorId, lastOkAt: { lt: new Date(now.getTime() - KNOWN_KEEP_MS) } } });

    // (f) counters
    const newTargets = await prisma.wmLinkIssue.findMany({ where: { monitorId, scanId: scan.id, firstSeenAt: { gte: scan.startedAt } }, select: { targetHash: true }, distinct: ["targetHash"] });
    const resolvedTargets = await prisma.wmLinkIssue.findMany({ where: { monitorId, resolvedAt: { gte: scan.startedAt } }, select: { targetHash: true }, distinct: ["targetHash"] });
    const stillOpen = new Set<string>();
    for (const part of chunk(resolvedTargets.map((r) => r.targetHash), 500)) {
      const rows = await prisma.wmLinkIssue.findMany({ where: { monitorId, resolvedAt: null, targetHash: { in: part } }, select: { targetHash: true }, distinct: ["targetHash"] });
      for (const r of rows) stillOpen.add(r.targetHash);
    }
    const counters = {
      brokenTargets: broken.length,
      brokenRefs: messageTargets.reduce((n, t) => n + t.inlinkCount, 0),
      newBroken: newTargets.length,
      fixedCount: resolvedTargets.filter((r) => !stillOpen.has(r.targetHash)).length,
    };

    // The previous finished scan decides whether "all fixed" is news.
    const previous = await prisma.wmLinkScan.findFirst({
      where: { monitorId, status: "DONE", startedAt: { lt: scan.startedAt } },
      orderBy: { startedAt: "desc" },
      select: { brokenTargets: true },
    });

    // (h) then (g): the scan is closed before its working rows go, so a crash in between never loses the result.
    await prisma.wmLinkScan.update({
      where: { id: scan.id },
      data: { ...counters, status: "DONE", phase: "finish", finishedAt: new Date(), claimToken: null, heartbeatAt: new Date(), error: null },
    });
    await deleteWorking(scan.id);
    const auditScan = { id: scan.id, monitorId, organizationId: scan.organizationId, startedAt: scan.startedAt };
    await dropOlderAuditPages(monitorId, scan.id);
    await dropOlderCrawlItems(monitorId, scan.id);

    // (i) Slack: one message per finished scan; the site audit one when this scan has an audit run, else the broken links one
    if (!ctx.monitor.notify) return;
    const appUrl = deps.appUrl();
    const audit = await loadAuditSlackData(auditScan);
    // A scan message goes to the site's channel and tags nobody (only the uptime alerts tag the owners).
    let text: string | null = null;
    let tiers: SlackBlockTiers = [];
    let report: BrokenLinksReport | null = null;
    if (broken.length > 0) {
      const pages = new Set<string>();
      for (const list of Array.from(refsByTarget.values())) for (const r of list) pages.add(r.sourceHash);
      const pagesScanned = (await prisma.wmLinkScan.findUnique({ where: { id: scan.id }, select: { pagesCrawled: true } }))?.pagesCrawled ?? 0;
      report = {
        monitor: { id: monitorId, name: ctx.monitor.name, url: ctx.monitor.url },
        targets: messageTargets,
        pagesAffected: pages.size,
        newCount: counters.newBroken,
        fixedCount: counters.fixedCount,
        pagesScanned,
      };
    }
    if (audit) {
      const input = {
        monitor: { id: monitorId, name: ctx.monitor.name, url: ctx.monitor.url },
        ...audit,
        broken: report,
        truncated: scan.truncated,
      };
      text = auditMessage(input, appUrl);
      tiers = layoutOrNone(() => auditBlockTiers(input, appUrl));
    } else if (report) {
      const r = report;
      text = brokenLinksMessage(r, appUrl);
      tiers = layoutOrNone(() => brokenLinksBlockTiers(r, appUrl));
    } else if (previous && previous.brokenTargets > 0) {
      const done = await prisma.wmLinkScan.findUnique({ where: { id: scan.id }, select: { pagesCrawled: true } });
      text = allFixedMessage({ id: monitorId, name: ctx.monitor.name, url: ctx.monitor.url }, done?.pagesCrawled ?? 0, appUrl);
    }
    if (!text) return;
    try {
      const sent = await deps.sendSlack(scan.organizationId, monitorId, text, tiers);
      if (sent.ok) await prisma.wmLinkScan.update({ where: { id: scan.id }, data: { alertedAt: new Date() } });
      else log(`Slack message for a finished scan was not sent: ${sent.error ?? "unknown"}`);
    } catch (e) {
      log("Slack step failed", e);
    }
  }

  // -------------------------------------------------------------------------
  // One scan, one call
  // -------------------------------------------------------------------------

  async function workScan(claim: Claim, deadline: number): Promise<"finished" | "advanced"> {
    const scan = claim.scan;
    const monitor = await prisma.wmMonitor.findUnique({ where: { id: scan.monitorId } });
    if (!monitor) {
      await prisma.wmLinkScan.delete({ where: { id: scan.id } });
      await deleteWorking(scan.id);
      await dropAuditRowsOfMonitors([scan.monitorId]);
      return "finished";
    }
    let origin: string;
    try {
      origin = new URL(monitor.url).origin;
    } catch {
      await failScan(scan.id, "URL ของเว็บไม่ถูกต้อง");
      return "finished";
    }
    const home = normalizeUrl("/", origin) ?? `${origin}/`;
    const ctx: Ctx = { claim, monitor, siteHost: new URL(origin).hostname, home, deadline, lost: false, homeChecked: false };

    const beat = setInterval(() => {
      prisma.wmLinkScan
        .updateMany({ where: { id: scan.id, claimToken: claim.token }, data: { heartbeatAt: new Date() } })
        .then((r) => {
          if (r.count === 0) ctx.lost = true;
        })
        .catch(() => undefined);
    }, HEARTBEAT_MS);

    try {
      let phase = scan.phase;
      if (phase === "seed") {
        await seedScan(ctx);
        phase = "crawl";
        await prisma.wmLinkScan.update({ where: { id: scan.id }, data: { phase } });
      }
      if (phase === "crawl") {
        // One cheap query per call: when the audit tables are missing the crawl does exactly what it did before.
        await auditBestEffort("check the audit tables", () => prisma.wmAuditRun.findFirst({ select: { id: true } }));
        const r = await crawlPhase(ctx);
        if (r.failed) {
          await failScan(scan.id, r.failed);
          return "finished";
        }
        if (!r.done) {
          await release(ctx);
          return "advanced";
        }
        phase = "verify";
        await prisma.wmLinkScan.update({ where: { id: scan.id }, data: { phase } });
        // The retry must come at least 30 s after the first try: the next call picks it up.
        if ((await prisma.wmLinkUrl.count({ where: retryWhere(scan.id) })) > 0) {
          await release(ctx);
          return "advanced";
        }
      }
      if (phase === "verify") {
        const verified = await verifyPhase(ctx);
        if (verified !== "done") {
          // While waiting, the heartbeat stays where the crawl left it: a caller that comes back every few seconds
          // (the manual scan loop) would otherwise push the 30 s gap forward for ever.
          if (verified === "waiting") await release(ctx, ctx.claim.previousHeartbeat);
          else await release(ctx);
          return "advanced";
        }
        // A page that failed at first and was read on the second look adds the links and files it carries. They are
        // fetched before the analysis: a URL nobody fetched must never be reported as one that did not answer.
        // This ends: a row is looked at twice at most, and the number of rows of a scan is capped.
        if ((await prisma.wmLinkUrl.count({ where: { scanId: scan.id, state: "PENDING" } })) > 0) {
          await prisma.wmLinkScan.update({ where: { id: scan.id }, data: { phase: "crawl" } });
          await release(ctx);
          return "advanced";
        }
        phase = "audit";
        await prisma.wmLinkScan.update({ where: { id: scan.id }, data: { phase } });
      }
      if (phase === "audit") {
        if (ctx.lost) return "advanced";
        if (deadline - Date.now() < AUDIT_MIN_MS) {
          // Too little time left for the analysis: the next call runs it.
          await release(ctx);
          return "advanced";
        }
        // Best effort and safe to repeat: when it fails the scan finishes without an audit run.
        await auditBestEffort("audit phase", () => runAuditPhase({ id: scan.id, monitorId: scan.monitorId, organizationId: scan.organizationId, startedAt: scan.startedAt }, ctx.home));
        phase = "finish";
        await prisma.wmLinkScan.update({ where: { id: scan.id }, data: { phase } });
      }
      if (ctx.lost) return "advanced";
      if (Date.now() >= deadline) {
        await release(ctx);
        return "advanced";
      }
      if (phase === "finish" && !crawlStorageKnownMissing()) {
        if (deadline - Date.now() < CRAWL_ITEMS_MIN_MS) {
          // Too little time left to copy the links and images out of the working tables: the next call does it.
          await release(ctx);
          return "advanced";
        }
        // Best effort and safe to repeat: it must run before finishScan deletes the working tables.
        await crawlBestEffort("store the crawl items", () => storeCrawlItems({ id: scan.id, monitorId: scan.monitorId, organizationId: scan.organizationId }, deadline));
        if (ctx.lost) return "advanced";
      }
      await finishScan(ctx);
      return "finished";
    } finally {
      clearInterval(beat);
    }
  }

  async function advance(deadline: number): Promise<{ advanced: number; finished: number; worked: { scanId: string; monitorId: string }[] }> {
    const claims = await claimScans();
    const worked = claims.map((c) => ({ scanId: c.scan.id, monitorId: c.scan.monitorId }));
    let advanced = 0;
    let finished = 0;
    await Promise.all(
      claims.map(async (claim) => {
        try {
          const r = await workScan(claim, deadline);
          if (r === "finished") finished++;
          else advanced++;
        } catch (e) {
          if (noteLinksMissing(e)) return;
          log(`scan ${claim.scan.id} failed in this call`, e);
          // Let the next call take it again right away.
          await prisma.wmLinkScan.updateMany({ where: { id: claim.scan.id, claimToken: claim.token }, data: { claimToken: null } }).catch(() => undefined);
        }
      }),
    );
    return { advanced, finished, worked };
  }

  // -------------------------------------------------------------------------
  // Housekeeping and entry points
  // -------------------------------------------------------------------------

  async function housekeeping(now: Date): Promise<void> {
    if (Date.now() - lastHousekeeping < HOUSEKEEPING_EVERY_MS) return;
    lastHousekeeping = Date.now();
    try {
      const cut = new Date(now.getTime() - 90 * 86400_000);
      await prisma.$executeRaw`DELETE FROM "plans_seo_pipeline"."wm_link_issues" WHERE "monitorId" NOT IN (SELECT "id" FROM "plans_seo_pipeline"."wm_monitors")`;
      await prisma.$executeRaw`DELETE FROM "plans_seo_pipeline"."wm_link_known" WHERE "monitorId" NOT IN (SELECT "id" FROM "plans_seo_pipeline"."wm_monitors")`;
      await prisma.$executeRaw`DELETE FROM "plans_seo_pipeline"."wm_link_configs" WHERE "monitorId" NOT IN (SELECT "id" FROM "plans_seo_pipeline"."wm_monitors")`;
      await prisma.$executeRaw`DELETE FROM "plans_seo_pipeline"."wm_link_scans" WHERE "monitorId" NOT IN (SELECT "id" FROM "plans_seo_pipeline"."wm_monitors")`;
      await prisma.$executeRaw`
        DELETE FROM "plans_seo_pipeline"."wm_link_scans" WHERE "id" IN (
          SELECT "id" FROM (
            SELECT "id", "status", "startedAt", ROW_NUMBER() OVER (PARTITION BY "monitorId" ORDER BY "startedAt" DESC) AS rn
            FROM "plans_seo_pipeline"."wm_link_scans"
          ) s
          WHERE s."status" IN ('DONE', 'FAILED') AND s.rn > 20 AND s."startedAt" < ${sqlUtc(cut)}::text::timestamp)`;
      // Working rows whose scan is gone or no longer running.
      await prisma.$executeRaw`DELETE FROM "plans_seo_pipeline"."wm_link_urls" WHERE "scanId" NOT IN (SELECT "id" FROM "plans_seo_pipeline"."wm_link_scans" WHERE "status" = 'RUNNING')`;
      await prisma.$executeRaw`DELETE FROM "plans_seo_pipeline"."wm_link_refs" WHERE "scanId" NOT IN (SELECT "id" FROM "plans_seo_pipeline"."wm_link_scans" WHERE "status" = 'RUNNING')`;
    } catch (e) {
      if (!noteLinksMissing(e)) log("housekeeping failed", e);
    }
    await auditHousekeeping(now);
  }

  /** One call of the once-a-minute cron: start due scans, advance up to 3 running ones. Never throws. */
  async function runLinkCron(now: Date = new Date()): Promise<LinkRunSummary> {
    const t0 = Date.now();
    const summary: LinkRunSummary = { started: 0, advanced: 0, finished: 0, ms: 0 };
    if (linksStorageKnownMissing()) return summary;
    const meter = startCostMeter();
    let worked: { scanId: string; monitorId: string }[] = [];
    try {
      await failStaleScans(now);
      summary.started = await startDueScans(now);
      const r = await advance(t0 + CALL_BUDGET_MS);
      summary.advanced = r.advanced;
      summary.finished = r.finished;
      worked = r.worked;
      await housekeeping(now);
    } catch (e) {
      if (!noteLinksMissing(e)) log("cron run failed", e);
    }
    // The function time of this call, shared by the scans it worked on (AI Cost page). Never throws.
    await recordScanCost(worked, { ...meter.stop(), invocations: 1 });
    summary.ms = Date.now() - t0;
    return summary;
  }

  /**
   * Advances running scans without the cron (a manual scan, local development). With `loop` it keeps going until no
   * scan is running or `maxMs` has passed; without it, it does one pass. Never throws.
   */
  async function advanceScans(options: { loop?: boolean; maxMs?: number } = {}): Promise<void> {
    if (linksStorageKnownMissing()) return;
    const stopAt = Date.now() + (options.maxMs ?? 30 * 60_000);
    try {
      do {
        const t0 = Date.now();
        const meter = startCostMeter();
        const r = await advance(t0 + CALL_BUDGET_MS);
        // A manual scan runs inside the request that started it: its time counts, its invocation is not a cron call.
        await recordScanCost(r.worked, { ...meter.stop(), invocations: 0 });
        if (!options.loop) return;
        if ((await prisma.wmLinkScan.count({ where: { status: "RUNNING" } })) === 0) return;
        await sleep(3000);
      } while (Date.now() < stopAt);
    } catch (e) {
      if (!noteLinksMissing(e)) log("advance failed", e);
    }
  }

  return { runLinkCron, advanceScans };
}

const defaultRunner = createLinkRunner();

export const runLinkCron = defaultRunner.runLinkCron;
export const advanceScans = defaultRunner.advanceScans;
