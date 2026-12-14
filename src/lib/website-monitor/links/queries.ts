/** Website Monitor layer 2: reads and writes behind the links API routes. Every function is scoped by organizationId. */
import type { WmLinkConfig, WmLinkScan } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { WmError, isMissingStorage } from "../util";
import { EMPTY_AUDIT_OVERVIEW, loadAuditOverview } from "./audit-queries";
import { groupBrokenTargets } from "./report-history";
import { nextRunAt } from "./schedule";
import {
  DEFAULT_LINK_CONFIG,
  MAX_MAX_PAGES,
  MIN_MAX_PAGES,
  NO_PAGE_LIMIT,
  type LinkConfigDto,
  type LinkScanDto,
  type LinkScanPhase,
  type LinkScanStatus,
  type LinksMonitorResponse,
  type LinksOverviewResponse,
} from "./types";

const FIXED_WINDOW_MS = 30 * 86400_000;
const MAX_ISSUE_ROWS = 20_000;
const MAX_TARGETS_SHOWN = 500;
/** Rounds offered in the round picker. */
const MAX_ROUNDS = 60;

export function configDto(c: WmLinkConfig | null): LinkConfigDto {
  if (!c) return { ...DEFAULT_LINK_CONFIG, nextRunAt: null };
  return {
    enabled: c.enabled,
    frequency: c.frequency === "daily" ? "daily" : "weekly",
    weekday: c.weekday,
    hour: c.hour,
    maxPages: c.maxPages,
    checkExternal: c.checkExternal,
    nextRunAt: c.nextRunAt ? c.nextRunAt.toISOString() : null,
  };
}

export function scanDto(s: WmLinkScan): LinkScanDto {
  return {
    id: s.id,
    trigger: s.trigger,
    status: s.status as LinkScanStatus,
    phase: s.phase as LinkScanPhase,
    maxPages: s.maxPages,
    checkExternal: s.checkExternal,
    pagesCrawled: s.pagesCrawled,
    urlsChecked: s.urlsChecked,
    brokenTargets: s.brokenTargets,
    brokenRefs: s.brokenRefs,
    newBroken: s.newBroken,
    fixedCount: s.fixedCount,
    truncated: s.truncated,
    error: s.error,
    startedAt: s.startedAt.toISOString(),
    finishedAt: s.finishedAt ? s.finishedAt.toISOString() : null,
  };
}

async function requireMonitor(orgId: string, monitorId: string) {
  const m = await prisma.wmMonitor.findFirst({
    where: { id: monitorId, organizationId: orgId },
    select: { id: true, name: true, url: true, paused: true },
  });
  if (!m) throw new WmError("ไม่พบเว็บนี้", 404);
  return m;
}

// ---------------------------------------------------------------------------
// Overview of every monitor
// ---------------------------------------------------------------------------

export async function getLinksOverview(orgId: string): Promise<LinksOverviewResponse> {
  const monitors = await prisma.wmMonitor.findMany({
    where: { organizationId: orgId },
    orderBy: { name: "asc" },
    select: { id: true, name: true, url: true, paused: true },
  });
  if (!monitors.length) return { monitors: [] };
  const ids = monitors.map((m) => m.id);
  const [configs, latestIds, openGroups] = await Promise.all([
    prisma.wmLinkConfig.findMany({ where: { organizationId: orgId, monitorId: { in: ids } } }),
    prisma.$queryRaw<{ id: string }[]>`
      SELECT DISTINCT ON ("monitorId") "id" FROM "plans_seo_pipeline"."wm_link_scans"
      WHERE "organizationId" = ${orgId}
      ORDER BY "monitorId", "startedAt" DESC`,
    prisma.wmLinkIssue.groupBy({
      by: ["monitorId", "targetHash"],
      where: { organizationId: orgId, monitorId: { in: ids }, resolvedAt: null },
    }),
  ]);
  const auditBy = await loadAuditOverview(orgId, ids);
  const scans = latestIds.length ? await prisma.wmLinkScan.findMany({ where: { id: { in: latestIds.map((r) => r.id) } } }) : [];
  const configBy = new Map(configs.map((c) => [c.monitorId, c]));
  const scanBy = new Map(scans.map((s) => [s.monitorId, s]));
  const openBy = new Map<string, number>();
  for (const g of openGroups) openBy.set(g.monitorId, (openBy.get(g.monitorId) ?? 0) + 1);
  return {
    monitors: monitors.map((m) => ({
      id: m.id,
      name: m.name,
      url: m.url,
      paused: m.paused,
      config: configDto(configBy.get(m.id) ?? null),
      latestScan: scanBy.has(m.id) ? scanDto(scanBy.get(m.id)!) : null,
      openBroken: openBy.get(m.id) ?? 0,
      ...(auditBy.get(m.id) ?? EMPTY_AUDIT_OVERVIEW),
    })),
  };
}

// ---------------------------------------------------------------------------
// One monitor
// ---------------------------------------------------------------------------

/** The round before `scanId` in the audit runs: used when the scan row itself was cleaned up. Null when unknown. */
async function roundFromAudit(orgId: string, monitorId: string, scanId: string): Promise<{ from: Date | null; to: Date } | null> {
  try {
    const run = await prisma.wmAuditRun.findFirst({ where: { monitorId, organizationId: orgId, scanId }, select: { finishedAt: true } });
    if (!run) return null;
    const before = await prisma.wmAuditRun.findFirst({
      where: { monitorId, organizationId: orgId, finishedAt: { lt: run.finishedAt } },
      orderBy: { finishedAt: "desc" },
      select: { finishedAt: true },
    });
    return { from: before?.finishedAt ?? null, to: run.finishedAt };
  } catch (e) {
    if (isMissingStorage(e)) return null;
    throw e;
  }
}

/**
 * The broken links of one site. Without `scanId` (or with the newest finished scan, or an unknown id) it is the live
 * state. With the id of an earlier round the lists are rebuilt as they were at the end of that round.
 */
export async function getMonitorLinks(orgId: string, monitorId: string, state: "open" | "fixed", scanId?: string | null): Promise<LinksMonitorResponse> {
  const monitor = await requireMonitor(orgId, monitorId);
  const [config, running, latest, done] = await Promise.all([
    prisma.wmLinkConfig.findUnique({ where: { monitorId } }),
    prisma.wmLinkScan.findFirst({ where: { monitorId, organizationId: orgId, status: "RUNNING" }, orderBy: { startedAt: "desc" } }),
    prisma.wmLinkScan.findFirst({ where: { monitorId, organizationId: orgId }, orderBy: { startedAt: "desc" } }),
    prisma.wmLinkScan.findMany({ where: { monitorId, organizationId: orgId, status: "DONE" }, orderBy: { startedAt: "desc" }, take: MAX_ROUNDS }),
  ]);
  const lastDone = done[0] ?? null;

  // Which round is asked.
  let view: { from: Date | null; to: Date } | null = null;
  let viewScan: WmLinkScan | null = null;
  if (scanId && scanId !== lastDone?.id) {
    viewScan = done.find((s) => s.id === scanId) ?? null;
    if (viewScan?.finishedAt) view = { from: viewScan.startedAt, to: viewScan.finishedAt };
    else view = await roundFromAudit(orgId, monitorId, scanId);
  }

  const fixedFrom = new Date((view ? view.to.getTime() : Date.now()) - FIXED_WINDOW_MS);
  const rows = await prisma.wmLinkIssue.findMany({
    where: {
      monitorId,
      organizationId: orgId,
      ...(view ? { firstSeenAt: { lte: view.to } } : {}),
      OR: [{ resolvedAt: null }, { resolvedAt: { gte: fixedFrom } }],
    },
    orderBy: [{ inlinkCount: "desc" }, { lastSeenAt: "desc" }],
    take: MAX_ISSUE_ROWS,
  });
  const { open, fixed } = groupBrokenTargets(rows, view ? { asOf: view.to, newSince: view.from } : { asOf: null, newSince: lastDone?.startedAt ?? null });

  return {
    monitor,
    config: configDto(config),
    latestScan: latest ? scanDto(latest) : null,
    running: running ? scanDto(running) : null,
    openCount: open.length,
    fixedCount: fixed.length,
    state,
    issues: (state === "open" ? open : fixed).slice(0, MAX_TARGETS_SHOWN),
    scans: done.map(scanDto),
    isLatest: view === null,
    viewScan: view && viewScan ? scanDto(viewScan) : null,
    viewAt: view ? view.to.toISOString() : null,
  };
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

interface ConfigPatch {
  enabled?: boolean;
  frequency?: "weekly" | "daily";
  weekday?: number;
  hour?: number;
  maxPages?: number;
  checkExternal?: boolean;
}

function intIn(v: unknown, min: number, max: number, label: string): number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) throw new WmError(`${label} ต้องเป็นตัวเลข ${min}-${max}`, 400);
  return v;
}

/** Reads only the fields that are present; anything wrong is a Thai 400. */
export function parseConfigPatch(body: Record<string, unknown>): ConfigPatch {
  const out: ConfigPatch = {};
  if (body.enabled !== undefined) {
    if (typeof body.enabled !== "boolean") throw new WmError("ค่าเปิด/ปิดไม่ถูกต้อง", 400);
    out.enabled = body.enabled;
  }
  if (body.frequency !== undefined) {
    if (body.frequency !== "weekly" && body.frequency !== "daily") throw new WmError("ความถี่ต้องเป็นรายสัปดาห์หรือรายวัน", 400);
    out.frequency = body.frequency;
  }
  if (body.weekday !== undefined) out.weekday = intIn(body.weekday, 0, 6, "วันในสัปดาห์");
  if (body.hour !== undefined) out.hour = intIn(body.hour, 0, 23, "ชั่วโมง");
  if (body.maxPages !== undefined) {
    // NO_PAGE_LIMIT (0) = every page; otherwise a limit inside the allowed range.
    const v = body.maxPages;
    const ok = typeof v === "number" && Number.isInteger(v) && (v === NO_PAGE_LIMIT || (v >= MIN_MAX_PAGES && v <= MAX_MAX_PAGES));
    if (!ok) throw new WmError(`จำนวนหน้าสูงสุดต้องเป็น ${NO_PAGE_LIMIT} (ทุกหน้า ไม่จำกัด) หรือตัวเลข ${MIN_MAX_PAGES}-${MAX_MAX_PAGES}`, 400);
    out.maxPages = v as number;
  }
  if (body.checkExternal !== undefined) {
    if (typeof body.checkExternal !== "boolean") throw new WmError("ค่าตรวจลิงก์ภายนอกไม่ถูกต้อง", 400);
    out.checkExternal = body.checkExternal;
  }
  return out;
}

/** Merges a patch into the current config. nextRunAt moves only when it is needed (turned on, or the schedule changed). */
export function mergeConfig(current: WmLinkConfig | null, patch: ConfigPatch, now: Date) {
  const base = {
    enabled: current?.enabled ?? DEFAULT_LINK_CONFIG.enabled,
    frequency: (current?.frequency === "daily" ? "daily" : current?.frequency === "weekly" ? "weekly" : DEFAULT_LINK_CONFIG.frequency) as "weekly" | "daily",
    weekday: current?.weekday ?? DEFAULT_LINK_CONFIG.weekday,
    hour: current?.hour ?? DEFAULT_LINK_CONFIG.hour,
    maxPages: current?.maxPages ?? DEFAULT_LINK_CONFIG.maxPages,
    checkExternal: current?.checkExternal ?? DEFAULT_LINK_CONFIG.checkExternal,
  };
  const next = { ...base, ...patch };
  const scheduleChanged = next.frequency !== base.frequency || next.weekday !== base.weekday || next.hour !== base.hour;
  let nextAt: Date | null = current?.nextRunAt ?? null;
  if (!next.enabled) nextAt = null;
  else if (!base.enabled || scheduleChanged || !nextAt) nextAt = nextRunAt(next, now);
  return { ...next, nextRunAt: nextAt };
}

export async function saveLinkConfig(orgId: string, userId: string, monitorId: string, body: Record<string, unknown>): Promise<LinkConfigDto> {
  await requireMonitor(orgId, monitorId);
  const patch = parseConfigPatch(body);
  const current = await prisma.wmLinkConfig.findUnique({ where: { monitorId } });
  if (current && current.organizationId !== orgId) throw new WmError("ไม่พบเว็บนี้", 404);
  const merged = mergeConfig(current, patch, new Date());
  const saved = await prisma.wmLinkConfig.upsert({
    where: { monitorId },
    create: { monitorId, organizationId: orgId, updatedById: userId, ...merged },
    update: { ...merged, updatedById: userId },
  });
  return configDto(saved);
}

export async function bulkLinkConfig(orgId: string, userId: string, body: Record<string, unknown>): Promise<{ updated: number }> {
  if (typeof body.enabled !== "boolean") throw new WmError("ต้องระบุเปิดหรือปิด", 400);
  const patch = parseConfigPatch({ enabled: body.enabled, frequency: body.frequency, weekday: body.weekday, hour: body.hour });
  const requested = body.monitorIds;
  let ids: string[];
  if (requested === "all") {
    ids = (await prisma.wmMonitor.findMany({ where: { organizationId: orgId }, select: { id: true } })).map((m) => m.id);
  } else if (Array.isArray(requested) && requested.every((v) => typeof v === "string") && requested.length > 0 && requested.length <= 1000) {
    ids = (await prisma.wmMonitor.findMany({ where: { organizationId: orgId, id: { in: requested as string[] } }, select: { id: true } })).map((m) => m.id);
  } else {
    throw new WmError("ต้องเลือกเว็บอย่างน้อย 1 เว็บ", 400);
  }
  if (!ids.length) return { updated: 0 };
  const existing = await prisma.wmLinkConfig.findMany({ where: { organizationId: orgId, monitorId: { in: ids } } });
  const by = new Map(existing.map((c) => [c.monitorId, c]));
  const now = new Date();
  const writes = ids.map((monitorId) => {
    const merged = mergeConfig(by.get(monitorId) ?? null, patch, now);
    return prisma.wmLinkConfig.upsert({
      where: { monitorId },
      create: { monitorId, organizationId: orgId, updatedById: userId, ...merged },
      update: { ...merged, updatedById: userId },
    });
  });
  for (let i = 0; i < writes.length; i += 100) await prisma.$transaction(writes.slice(i, i + 100));
  return { updated: ids.length };
}

// ---------------------------------------------------------------------------
// Manual scan
// ---------------------------------------------------------------------------

export async function startManualScan(orgId: string, monitorId: string): Promise<LinkScanDto> {
  await requireMonitor(orgId, monitorId);
  const running = await prisma.wmLinkScan.findFirst({ where: { monitorId, status: "RUNNING" }, select: { id: true } });
  if (running) throw new WmError("กำลังสแกนเว็บนี้อยู่ รอให้เสร็จก่อน", 409);
  const config = await prisma.wmLinkConfig.findUnique({ where: { monitorId } });
  const now = new Date();
  const scan = await prisma.wmLinkScan.create({
    data: {
      monitorId,
      organizationId: orgId,
      trigger: "manual",
      maxPages: config?.maxPages ?? DEFAULT_LINK_CONFIG.maxPages,
      checkExternal: config?.checkExternal ?? DEFAULT_LINK_CONFIG.checkExternal,
      startedAt: now,
      heartbeatAt: now,
    },
  });
  return scanDto(scan);
}
