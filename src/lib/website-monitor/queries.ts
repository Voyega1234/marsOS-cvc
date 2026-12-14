/** Website Monitor: every read/write the API routes call. All of it is scoped by organizationId. */
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { decrypt, encrypt } from "@/lib/crypto";
import { dropAuditRowsOfMonitors } from "./links/audit-store";
import { dropOwnerRows, loadOwnersByMonitor, resolveOwnerIds, setOwners } from "./owners";
import { isSlackWebhook } from "./slack";
import {
  assertChannelStorage,
  dropChannelRows,
  hasBotToken,
  loadMonitorChannelSets,
  parseChannelInput,
  parseChannelsInput,
  setMonitorChannelList,
  type MonitorChannelSet,
} from "./slack-channels";
import { downtimeInWindow, hourlyBars, mtbfSec, uptimePct, windowStats, type IncidentSpan } from "./stats";
import { normalizeMonitorUrl, splitUrls } from "./urls";
import { WmError, isMissingStorage, sqlUtc, str, strOrNull } from "./util";
import {
  INTERVAL_OPTIONS,
  TIMEOUT_OPTIONS,
  type BulkActionBody,
  type CauseCode,
  type CreateMonitorsBody,
  type CreateMonitorsResponse,
  type DomainDto,
  type IncidentDto,
  type IncidentsResponse,
  type MaintenanceDto,
  type MonitorDetailResponse,
  type MonitorDto,
  type MonitorStatus,
  type OwnerDto,
  type MonitorsResponse,
  type ResponsePoint,
  type ResponseSeriesResponse,
  type SettingsDto,
  type SlackChannelDto,
  type UpdateMonitorBody,
} from "./types";

const DAY = 86400000;
const MAX_PER_REQUEST = 100;
export const MAX_MONITORS_PER_ORG = 300;

// ---------------------------------------------------------------------------
// Mapping helpers
// ---------------------------------------------------------------------------

type MonitorRow = NonNullable<Awaited<ReturnType<typeof prisma.wmMonitor.findFirst>>>;
type IncidentRow = NonNullable<Awaited<ReturnType<typeof prisma.wmIncident.findFirst>>>;

const span = (i: { startedAt: Date; resolvedAt: Date | null }): IncidentSpan => ({ startedAt: i.startedAt, resolvedAt: i.resolvedAt });

function toMonitorDto(
  m: MonitorRow,
  incidents: IncidentSpan[],
  inMaintenance: boolean,
  nowMs: number,
  owners: OwnerDto[] = [],
  channels: MonitorChannelSet | null = null,
): MonitorDto {
  const createdMs = m.createdAt.getTime();
  const downSec = downtimeInWindow(incidents, nowMs - DAY, nowMs, nowMs);
  return {
    id: m.id,
    name: m.name,
    url: m.url,
    status: m.status as MonitorStatus,
    statusSince: m.statusSince.toISOString(),
    intervalSec: m.intervalSec,
    timeoutMs: m.timeoutMs,
    keyword: m.keyword,
    keywordMode: m.keywordMode === "absent" ? "absent" : "present",
    slowThresholdMs: m.slowThresholdMs,
    notify: m.notify,
    lastCheckedAt: m.lastCheckedAt ? m.lastCheckedAt.toISOString() : null,
    lastNote: m.lastError,
    sslExpiresAt: m.sslExpiresAt ? m.sslExpiresAt.toISOString() : null,
    inMaintenance,
    bars: hourlyBars(incidents, createdMs, nowMs),
    uptime24h: uptimePct(downSec, nowMs - DAY, nowMs, createdMs),
    createdAt: m.createdAt.toISOString(),
    owners,
    slackChannel: channels?.monitor[0] ?? null,
    slackChannels: channels?.monitor ?? [],
    auditChannels: channels?.audit ?? [],
  };
}

function toIncidentDto(i: IncidentRow, name: string, url: string, nowMs: number): IncidentDto {
  return {
    id: i.id,
    monitorId: i.monitorId,
    monitorName: name,
    monitorUrl: url,
    cause: i.cause as CauseCode,
    causeDetail: i.causeDetail || i.cause,
    httpStatus: i.httpStatus,
    startedAt: i.startedAt.toISOString(),
    resolvedAt: i.resolvedAt ? i.resolvedAt.toISOString() : null,
    durationSec: i.durationSec ?? Math.max(0, Math.round((nowMs - i.startedAt.getTime()) / 1000)),
  };
}

async function activeWindows(orgId: string, now: Date) {
  return prisma.wmMaintenance.findMany({
    where: { organizationId: orgId, startsAt: { lte: now }, endsAt: { gt: now } },
    select: { monitorId: true },
  });
}

async function requireMonitor(orgId: string, id: string): Promise<MonitorRow> {
  const m = await prisma.wmMonitor.findFirst({ where: { id, organizationId: orgId } });
  if (!m) throw new WmError("ไม่พบเว็บไซต์ที่ต้องการ", 404);
  return m;
}

export { createPerson, deletePerson, listPeople } from "./owners";

// ---------------------------------------------------------------------------
// Monitors
// ---------------------------------------------------------------------------

export async function listMonitors(orgId: string): Promise<MonitorsResponse> {
  const now = new Date();
  const nowMs = now.getTime();
  const [monitors, incidents, windows, settings] = await Promise.all([
    prisma.wmMonitor.findMany({ where: { organizationId: orgId }, orderBy: [{ name: "asc" }, { createdAt: "asc" }] }),
    prisma.wmIncident.findMany({
      where: {
        organizationId: orgId,
        startedAt: { lt: now },
        OR: [{ resolvedAt: null }, { resolvedAt: { gt: new Date(nowMs - DAY) } }],
      },
    }),
    activeWindows(orgId, now),
    prisma.wmSettings.findUnique({ where: { organizationId: orgId }, select: { slackWebhookEnc: true } }),
  ]);
  const [ownersByMonitor, channelsByMonitor, botToken] = await Promise.all([
    loadOwnersByMonitor(monitors.map((m) => m.id)),
    loadMonitorChannelSets(monitors.map((m) => m.id)),
    hasBotToken(orgId),
  ]);
  const byMonitor = new Map<string, IncidentSpan[]>();
  for (const i of incidents) {
    const list = byMonitor.get(i.monitorId) ?? [];
    list.push(span(i));
    byMonitor.set(i.monitorId, list);
  }
  const allWindow = windows.some((w) => w.monitorId === null);
  const windowIds = new Set(windows.map((w) => w.monitorId).filter((x): x is string => !!x));

  const summary = { up: 0, down: 0, paused: 0, pending: 0 };
  let monitoredSec = 0;
  let downSecTotal = 0;
  const dtos = monitors.map((m) => {
    const spans = byMonitor.get(m.id) ?? [];
    const dto = toMonitorDto(m, spans, allWindow || windowIds.has(m.id), nowMs, ownersByMonitor.get(m.id) ?? [], channelsByMonitor.get(m.id) ?? null);
    if (m.status === "UP") summary.up++;
    else if (m.status === "DOWN") summary.down++;
    else if (m.status === "PAUSED") summary.paused++;
    else summary.pending++;
    const start = Math.max(nowMs - DAY, m.createdAt.getTime());
    if (nowMs > start) {
      monitoredSec += (nowMs - start) / 1000;
      downSecTotal += downtimeInWindow(spans, nowMs - DAY, nowMs, nowMs);
    }
    return dto;
  });
  const incidents24h = incidents.length;
  return {
    monitors: dtos,
    summary: {
      ...summary,
      uptime24h: monitoredSec > 0 ? Math.max(0, Math.min(100, ((monitoredSec - downSecTotal) / monitoredSec) * 100)) : null,
      incidents24h,
      mtbfSec: mtbfSec(monitoredSec, downSecTotal, incidents24h),
    },
    slackConfigured: !!settings?.slackWebhookEnc || botToken,
  };
}

function pickOption<T extends number>(v: unknown, options: readonly T[], fallback: T, label: string): T {
  if (v === undefined || v === null) return fallback;
  const n = Number(v);
  if (!(options as readonly number[]).includes(n)) throw new WmError(`${label} ไม่ถูกต้อง`, 400);
  return n as T;
}

function parseSlow(v: unknown): number | null {
  if (v === undefined || v === null || v === "") return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 100 || n > 60000) throw new WmError("ค่าเกณฑ์ตอบสนองช้าต้องอยู่ระหว่าง 100–60000 ms", 400);
  return n;
}

function parseKeywordMode(v: unknown): "present" | "absent" {
  if (v === undefined || v === null || v === "present") return "present";
  if (v === "absent") return "absent";
  throw new WmError("โหมด keyword ไม่ถูกต้อง", 400);
}

/** The channel lists of a create / update body. undefined = leave that list as it is. The old single slackChannel counts when slackChannels is absent. */
interface ChannelBody {
  slackChannel?: unknown;
  slackChannels?: unknown;
  auditChannels?: unknown;
}

function parseChannelLists(body: ChannelBody): { monitor?: SlackChannelDto[]; audit?: SlackChannelDto[] } {
  let monitor: SlackChannelDto[] | undefined;
  if (body.slackChannels !== undefined) monitor = parseChannelsInput(body.slackChannels);
  else {
    const one = parseChannelInput(body.slackChannel);
    if (one !== undefined) monitor = one ? [one] : [];
  }
  return { monitor, audit: parseChannelsInput(body.auditChannels) };
}

/** Checks the tables before anything is written, so a missing table cannot leave half-done work behind. */
async function assertChannelLists(lists: { monitor?: SlackChannelDto[]; audit?: SlackChannelDto[] }): Promise<void> {
  const monitorN = lists.monitor?.length ?? 0;
  const auditN = lists.audit?.length ?? 0;
  if (monitorN > 0 || auditN > 0) await assertChannelStorage(monitorN > 1 || auditN > 0);
}

async function applyChannelLists(ids: string[], lists: { monitor?: SlackChannelDto[]; audit?: SlackChannelDto[] }): Promise<void> {
  if (lists.monitor !== undefined) await setMonitorChannelList(ids, "monitor", lists.monitor);
  if (lists.audit !== undefined) await setMonitorChannelList(ids, "audit", lists.audit);
}

export async function createMonitors(orgId: string, userId: string, body: Partial<CreateMonitorsBody>): Promise<CreateMonitorsResponse> {
  const tokens = splitUrls(typeof body.urls === "string" ? body.urls.slice(0, 200_000) : "");
  if (!tokens.length) throw new WmError("กรุณาใส่ URL อย่างน้อย 1 รายการ", 400);
  if (tokens.length > MAX_PER_REQUEST) throw new WmError(`เพิ่มได้ครั้งละไม่เกิน ${MAX_PER_REQUEST} รายการ`, 400);

  const settings = await prisma.wmSettings.findUnique({ where: { organizationId: orgId } });
  const intervalSec = pickOption(body.intervalSec, INTERVAL_OPTIONS, (settings?.defaultIntervalSec ?? 60) as (typeof INTERVAL_OPTIONS)[number], "ความถี่ในการตรวจ");
  const timeoutMs = pickOption(body.timeoutMs, TIMEOUT_OPTIONS, (settings?.defaultTimeoutMs ?? 10000) as (typeof TIMEOUT_OPTIONS)[number], "Timeout");
  const keyword = strOrNull(body.keyword, 200);
  const keywordMode = parseKeywordMode(body.keywordMode);
  const slowThresholdMs = parseSlow(body.slowThresholdMs);

  const skipped: { url: string; reason: string }[] = [];
  const clean: string[] = [];
  const seen = new Set<string>();
  for (const t of tokens) {
    const url = normalizeMonitorUrl(t);
    if (!url) skipped.push({ url: t, reason: "URL ไม่ถูกต้อง หรือเป็นที่อยู่ที่ไม่อนุญาต" });
    else if (seen.has(url)) skipped.push({ url: t, reason: "ซ้ำในรายการที่ส่งมา" });
    else {
      seen.add(url);
      clean.push(url);
    }
  }
  if (!clean.length) return { created: 0, skipped };
  // Checked before anything is created, so a missing owner table cannot leave half-done work behind.
  const ownerIds = await resolveOwnerIds(orgId, body.ownerIds);
  const channelLists = parseChannelLists(body);
  await assertChannelLists(channelLists);

  const [existing, count] = await Promise.all([
    prisma.wmMonitor.findMany({ where: { organizationId: orgId, url: { in: clean } }, select: { url: true } }),
    prisma.wmMonitor.count({ where: { organizationId: orgId } }),
  ]);
  const existingSet = new Set(existing.map((e) => e.url));
  let room = Math.max(0, MAX_MONITORS_PER_ORG - count);
  const now = new Date();
  const rows: Prisma.WmMonitorCreateManyInput[] = [];
  for (const url of clean) {
    if (existingSet.has(url)) {
      skipped.push({ url, reason: "มีอยู่ในระบบแล้ว" });
      continue;
    }
    if (room <= 0) {
      skipped.push({ url, reason: `เกินจำนวนสูงสุด ${MAX_MONITORS_PER_ORG} เว็บไซต์` });
      continue;
    }
    room--;
    rows.push({
      organizationId: orgId,
      name: new URL(url).hostname,
      url,
      keyword,
      keywordMode,
      intervalSec,
      timeoutMs,
      slowThresholdMs,
      status: "PENDING",
      statusSince: now,
      nextCheckAt: now,
      createdById: userId,
    });
  }
  let created = 0;
  if (rows.length) {
    const r = await prisma.wmMonitor.createMany({ data: rows, skipDuplicates: true });
    created = r.count;
    if (created > 0 && ownerIds.length) {
      const made = await prisma.wmMonitor.findMany({ where: { organizationId: orgId, url: { in: rows.map((r2) => r2.url as string) } }, select: { id: true } });
      await setOwners(made.map((x) => x.id), ownerIds);
    }
    if (created > 0 && ((channelLists.monitor?.length ?? 0) > 0 || (channelLists.audit?.length ?? 0) > 0)) {
      const made = await prisma.wmMonitor.findMany({ where: { organizationId: orgId, url: { in: rows.map((r2) => r2.url as string) } }, select: { id: true } });
      await applyChannelLists(made.map((x) => x.id), channelLists);
    }
    if (created < rows.length) {
      for (let k = 0; k < rows.length - created; k++) skipped.push({ url: "", reason: "มีอยู่ในระบบแล้ว" });
    }
  }
  return { created, skipped };
}

/** While the wm_domains table is not created yet, it is asked for at most once in ten minutes (keeps the error log quiet). */
let domainTableMissingUntil = 0;

/** The stored domain lookup of a monitor; null before the first lookup or while the wm_domains table is not created. */
async function loadDomain(monitorId: string): Promise<DomainDto | null> {
  if (Date.now() < domainTableMissingUntil) return null;
  try {
    const d = await prisma.wmDomain.findUnique({ where: { monitorId } });
    if (!d) return null;
    return {
      domain: d.domain,
      expiresAt: d.expiresAt ? d.expiresAt.toISOString() : null,
      registrar: d.registrar,
      checkedAt: d.checkedAt.toISOString(),
      error: d.error,
    };
  } catch (e) {
    if (isMissingStorage(e)) {
      domainTableMissingUntil = Date.now() + 10 * 60_000;
      return null;
    }
    throw e;
  }
}

/** Removes stored domain lookups. Best effort: a row left behind is only replaced a day later. */
async function dropDomainRows(monitorIds: string[]): Promise<void> {
  if (Date.now() < domainTableMissingUntil) return;
  try {
    await prisma.wmDomain.deleteMany({ where: { monitorId: { in: monitorIds } } });
  } catch (e) {
    if (isMissingStorage(e)) domainTableMissingUntil = Date.now() + 10 * 60_000;
    else console.warn("[website-monitor] Domain cleanup failed:", e instanceof Error ? e.message : e);
  }
}

const MTBF_DAYS = [7, 30, 365];

export async function getMonitorDetail(orgId: string, id: string): Promise<MonitorDetailResponse> {
  const m = await requireMonitor(orgId, id);
  const now = new Date();
  const nowMs = now.getTime();
  const [incidents, maintenance, lastCheck, domain, ownersByMonitor, channelsByMonitor] = await Promise.all([
    prisma.wmIncident.findMany({
      where: {
        monitorId: id,
        organizationId: orgId,
        OR: [{ resolvedAt: null }, { resolvedAt: { gt: new Date(nowMs - 365 * DAY) } }],
      },
      orderBy: { startedAt: "desc" },
    }),
    // Earliest window that has not ended: the one running now when there is one, else the next one.
    prisma.wmMaintenance.findFirst({
      where: { organizationId: orgId, endsAt: { gt: now }, OR: [{ monitorId: null }, { monitorId: id }] },
      orderBy: { startsAt: "asc" },
    }),
    prisma.wmCheck.findFirst({ where: { monitorId: id }, orderBy: { checkedAt: "desc" }, select: { responseMs: true, httpStatus: true } }),
    loadDomain(id),
    loadOwnersByMonitor([id]),
    loadMonitorChannelSets([id]),
  ]);
  const spans = incidents.map(span);
  const createdMs = m.createdAt.getTime();
  const windows = MTBF_DAYS.map((days) => windowStats(spans, days, createdMs, nowMs));
  const inMaint = !!maintenance && maintenance.startsAt.getTime() <= nowMs;
  return {
    monitor: toMonitorDto(m, spans.filter((s) => (s.resolvedAt ? s.resolvedAt.getTime() : nowMs) > nowMs - DAY), inMaint, nowMs, ownersByMonitor.get(id) ?? [], channelsByMonitor.get(id) ?? null),
    windows,
    last24h: windowStats(spans, 1, createdMs, nowMs),
    mtbf: windows.map((w) => ({
      days: w.days,
      sec: mtbfSec(Math.max(0, (nowMs - Math.max(nowMs - w.days * DAY, createdMs)) / 1000), w.downSec, w.incidents),
    })),
    incidents: incidents.slice(0, 20).map((i) => toIncidentDto(i, m.name, m.url, nowMs)),
    sslIssuer: m.sslIssuer,
    lastResponseMs: lastCheck?.responseMs ?? null,
    lastHttpStatus: lastCheck?.httpStatus ?? null,
    nextMaintenance: maintenance ? toMaintenanceDto(maintenance, maintenance.monitorId ? m.name : null) : null,
    domain,
  };
}

/** Closes open incidents of these monitors now. */
async function closeOpenIncidents(orgId: string, monitorIds: string[], now: Date): Promise<void> {
  const open = await prisma.wmIncident.findMany({ where: { organizationId: orgId, monitorId: { in: monitorIds }, resolvedAt: null } });
  for (const i of open) {
    await prisma.wmIncident.update({
      where: { id: i.id },
      data: { resolvedAt: now, durationSec: Math.max(0, Math.round((now.getTime() - i.startedAt.getTime()) / 1000)) },
    });
  }
}

const RESET_COUNTERS = { consecutiveFailures: 0, firstFailureAt: null, slowStreak: 0, openIncidentId: null } as const;

async function pauseMonitors(orgId: string, ids: string[]): Promise<number> {
  const now = new Date();
  await closeOpenIncidents(orgId, ids, now);
  const r = await prisma.wmMonitor.updateMany({
    where: { organizationId: orgId, id: { in: ids } },
    data: { paused: true, status: "PAUSED", statusSince: now, lastError: null, ...RESET_COUNTERS },
  });
  return r.count;
}

async function resumeMonitors(orgId: string, ids: string[]): Promise<number> {
  const now = new Date();
  const r = await prisma.wmMonitor.updateMany({
    where: { organizationId: orgId, id: { in: ids }, paused: true },
    data: { paused: false, status: "PENDING", statusSince: now, nextCheckAt: now, ...RESET_COUNTERS },
  });
  return r.count;
}

export async function updateMonitor(orgId: string, id: string, body: Partial<UpdateMonitorBody>): Promise<MonitorDto> {
  const m = await requireMonitor(orgId, id);
  const ownerIds = body.ownerIds !== undefined ? await resolveOwnerIds(orgId, body.ownerIds) : null;
  const channelLists = parseChannelLists(body);
  await assertChannelLists(channelLists);
  const data: Record<string, unknown> = {};
  if (body.name !== undefined) {
    const name = str(body.name, 200);
    if (!name) throw new WmError("ชื่อเว็บไซต์ต้องไม่ว่าง", 400);
    data.name = name;
  }
  if (body.intervalSec !== undefined) data.intervalSec = pickOption(body.intervalSec, INTERVAL_OPTIONS, 60, "ความถี่ในการตรวจ");
  if (body.timeoutMs !== undefined) data.timeoutMs = pickOption(body.timeoutMs, TIMEOUT_OPTIONS, 10000, "Timeout");
  if (body.keyword !== undefined) data.keyword = strOrNull(body.keyword, 200);
  if (body.keywordMode !== undefined) data.keywordMode = parseKeywordMode(body.keywordMode);
  if (body.slowThresholdMs !== undefined) {
    data.slowThresholdMs = parseSlow(body.slowThresholdMs);
    data.slowStreak = 0;
  }
  if (body.notify !== undefined) data.notify = !!body.notify;

  let urlChanged = false;
  if (body.url !== undefined) {
    const url = normalizeMonitorUrl(str(body.url, 2000));
    if (!url) throw new WmError("URL ไม่ถูกต้อง หรือเป็นที่อยู่ที่ไม่อนุญาต", 400);
    if (url !== m.url) {
      const dup = await prisma.wmMonitor.findFirst({ where: { organizationId: orgId, url, NOT: { id } }, select: { id: true } });
      if (dup) throw new WmError("มี URL นี้อยู่ในระบบแล้ว", 409);
      data.url = url;
      urlChanged = true;
    }
  }

  const now = new Date();
  const pausing = body.paused === true && !m.paused;
  const resuming = body.paused === false && m.paused;
  const staysPaused = (m.paused && !resuming) || pausing;

  if (urlChanged) {
    await closeOpenIncidents(orgId, [id], now);
    Object.assign(data, RESET_COUNTERS, { sslExpiresAt: null, sslCheckedAt: null, sslIssuer: null, sslAlertStage: null, lastError: null });
    if (!staysPaused) Object.assign(data, { status: "PENDING", statusSince: now, nextCheckAt: now });
    // The stored lookup belongs to the old address; the daily step reads the new one on its next run.
    await dropDomainRows([id]);
  }
  if (pausing) {
    await closeOpenIncidents(orgId, [id], now);
    Object.assign(data, RESET_COUNTERS, { paused: true, status: "PAUSED", statusSince: now, lastError: null });
  } else if (resuming) {
    Object.assign(data, RESET_COUNTERS, { paused: false, status: "PENDING", statusSince: now, nextCheckAt: now });
  }
  const updated = Object.keys(data).length ? await prisma.wmMonitor.update({ where: { id }, data }) : m;
  if (ownerIds) await setOwners([id], ownerIds);
  await applyChannelLists([id], channelLists);
  const [incidents, windows, ownersByMonitor, channelsByMonitor] = await Promise.all([
    prisma.wmIncident.findMany({
      where: { monitorId: id, OR: [{ resolvedAt: null }, { resolvedAt: { gt: new Date(now.getTime() - DAY) } }] },
    }),
    activeWindows(orgId, now),
    loadOwnersByMonitor([id]),
    loadMonitorChannelSets([id]),
  ]);
  return toMonitorDto(updated, incidents.map(span), windows.some((w) => w.monitorId === null || w.monitorId === id), now.getTime(), ownersByMonitor.get(id) ?? [], channelsByMonitor.get(id) ?? null);
}

async function deleteMonitors(orgId: string, ids: string[]): Promise<number> {
  const owned = (await prisma.wmMonitor.findMany({ where: { organizationId: orgId, id: { in: ids } }, select: { id: true } })).map((x) => x.id);
  if (!owned.length) return 0;
  await prisma.$transaction([
    prisma.wmCheck.deleteMany({ where: { monitorId: { in: owned } } }),
    prisma.wmIncident.deleteMany({ where: { organizationId: orgId, monitorId: { in: owned } } }),
    prisma.wmDailyStat.deleteMany({ where: { monitorId: { in: owned } } }),
    prisma.wmMaintenance.deleteMany({ where: { organizationId: orgId, monitorId: { in: owned } } }),
    prisma.wmMonitor.deleteMany({ where: { organizationId: orgId, id: { in: owned } } }),
  ]);
  await dropDomainRows(owned);
  await dropOwnerRows(owned);
  await dropChannelRows(owned);
  await dropAuditRowsOfMonitors(owned);
  return owned.length;
}

export async function deleteMonitor(orgId: string, id: string): Promise<void> {
  await requireMonitor(orgId, id);
  await deleteMonitors(orgId, [id]);
}

/** Sets (a list) or removes (an empty list) the Website Monitor or Site Audit channels of the selected monitors of this organization. */
async function setChannelOfMonitors(orgId: string, ids: string[], kind: "monitor" | "audit", body: Partial<BulkActionBody>): Promise<number> {
  const lists: { monitor?: SlackChannelDto[]; audit?: SlackChannelDto[] } =
    kind === "audit" ? { audit: parseChannelsInput(body.auditChannels) } : { monitor: parseChannelLists({ slackChannel: body.slackChannel, slackChannels: body.slackChannels }).monitor };
  const list = kind === "audit" ? lists.audit : lists.monitor;
  if (list === undefined) throw new WmError("กรุณาเลือก Slack channel", 400);
  await assertChannelLists(lists);
  const owned = (await prisma.wmMonitor.findMany({ where: { organizationId: orgId, id: { in: ids } }, select: { id: true } })).map((x) => x.id);
  await setMonitorChannelList(owned, kind, list);
  return owned.length;
}

export async function bulkAction(orgId: string, body: Partial<BulkActionBody>): Promise<number> {
  const ids = Array.isArray(body.ids) ? Array.from(new Set(body.ids.filter((x): x is string => typeof x === "string" && x.length > 0 && x.length <= 64))) : [];
  if (!ids.length) throw new WmError("กรุณาเลือกเว็บไซต์อย่างน้อย 1 รายการ", 400);
  if (ids.length > 300) throw new WmError("เลือกได้ไม่เกิน 300 รายการ", 400);
  if (body.action === "pause") return pauseMonitors(orgId, ids);
  if (body.action === "resume") return resumeMonitors(orgId, ids);
  if (body.action === "delete") return deleteMonitors(orgId, ids);
  if (body.action === "channel") return setChannelOfMonitors(orgId, ids, "monitor", body);
  if (body.action === "audit-channel") return setChannelOfMonitors(orgId, ids, "audit", body);
  throw new WmError("การดำเนินการไม่ถูกต้อง", 400);
}

// ---------------------------------------------------------------------------
// Response-time series and CSV logs
// ---------------------------------------------------------------------------

const BUCKETS = [60, 300, 900, 3600, 6 * 3600, 86400];

export interface SeriesQuery {
  range?: string | null;
  from?: string | null;
  to?: string | null;
}

export async function getResponseSeries(orgId: string, id: string, q: SeriesQuery): Promise<ResponseSeriesResponse> {
  const m = await requireMonitor(orgId, id);
  const now = new Date();
  const nowMs = now.getTime();
  let fromMs: number;
  let toMs: number;
  let bucket: number | null = null;
  if (q.from || q.to) {
    fromMs = new Date(q.from || "").getTime();
    toMs = new Date(q.to || "").getTime();
    if (Number.isNaN(fromMs) || Number.isNaN(toMs)) throw new WmError("ช่วงเวลาไม่ถูกต้อง", 400);
    if (toMs > nowMs) toMs = nowMs;
    if (toMs <= fromMs) throw new WmError("ช่วงเวลาไม่ถูกต้อง", 400);
    if (toMs - fromMs > 366 * DAY) throw new WmError("เลือกช่วงเวลาได้ไม่เกิน 366 วัน", 400);
  } else {
    const r = q.range === "1h" ? "1h" : q.range === "7d" ? "7d" : q.range === "30d" ? "30d" : "24h";
    toMs = nowMs;
    fromMs = nowMs - (r === "1h" ? DAY / 24 : r === "24h" ? DAY : r === "7d" ? 7 * DAY : 30 * DAY);
    bucket = r === "1h" ? 60 : r === "24h" ? 300 : r === "7d" ? 3600 : 21600;
  }
  // Raw checks are kept 30 days; whole UTC days before that come from the daily summaries.
  const rawFloor = Math.floor((nowMs - 30 * DAY) / DAY) * DAY + DAY;
  const rawFrom = Math.max(fromMs, rawFloor);
  if (bucket === null) {
    const rawSpanSec = Math.max(1, (toMs - rawFrom) / 1000);
    bucket = BUCKETS.find((b) => rawSpanSec / b <= 400) ?? 86400;
  }

  const points: ResponsePoint[] = [];
  let sumMs = 0;
  let cntMs = 0;
  let minMs: number | null = null;
  let maxMs: number | null = null;
  const take = (avg: number | null, n: number, lo: number | null, hi: number | null) => {
    if (avg !== null && n > 0) {
      sumMs += avg * n;
      cntMs += n;
    }
    if (lo !== null) minMs = minMs === null ? lo : Math.min(minMs, lo);
    if (hi !== null) maxMs = maxMs === null ? hi : Math.max(maxMs, hi);
  };

  if (fromMs < rawFloor) {
    const dayFrom = new Date(fromMs).toISOString().slice(0, 10);
    const dayTo = new Date(Math.min(toMs, rawFloor) - 1).toISOString().slice(0, 10);
    const daily = await prisma.wmDailyStat.findMany({ where: { monitorId: id, day: { gte: dayFrom, lte: dayTo } }, orderBy: { day: "asc" } });
    for (const d of daily) {
      points.push({ t: `${d.day}T12:00:00.000Z`, ms: d.avgMs });
      take(d.avgMs, d.okChecks, d.minMs, d.maxMs);
    }
  }

  if (toMs > rawFrom) {
    const b = bucket;
    const rows = await prisma.$queryRaw<{ t: Date; avg_ms: number | null; ok_n: number; min_ms: number | null; max_ms: number | null }[]>`
      SELECT to_timestamp(floor(extract(epoch from "checkedAt") / ${b}::int) * ${b}::int) AS t,
             AVG("responseMs") FILTER (WHERE "ok") AS avg_ms,
             COUNT(*) FILTER (WHERE "ok" AND "responseMs" IS NOT NULL)::int AS ok_n,
             MIN("responseMs") FILTER (WHERE "ok") AS min_ms,
             MAX("responseMs") FILTER (WHERE "ok") AS max_ms
      FROM "plans_seo_pipeline"."wm_checks"
      WHERE "monitorId" = ${id} AND "checkedAt" >= ${sqlUtc(new Date(rawFrom))}::text::timestamp AND "checkedAt" <= ${sqlUtc(new Date(toMs))}::text::timestamp
      GROUP BY 1 ORDER BY 1`;
    for (const r of rows) {
      const avg = r.avg_ms === null ? null : Math.round(Number(r.avg_ms));
      points.push({ t: new Date(r.t).toISOString(), ms: r.ok_n > 0 ? avg : null });
      take(avg, Number(r.ok_n), r.min_ms === null ? null : Number(r.min_ms), r.max_ms === null ? null : Number(r.max_ms));
    }
  }

  const incidents = await prisma.wmIncident.findMany({
    where: { monitorId: id, startedAt: { lt: new Date(toMs) }, OR: [{ resolvedAt: null }, { resolvedAt: { gt: new Date(fromMs) } }] },
  });
  const spans = incidents.map(span);
  const downSec = downtimeInWindow(spans, fromMs, toMs, nowMs);
  return {
    points,
    avgMs: cntMs > 0 ? Math.round(sumMs / cntMs) : null,
    minMs,
    maxMs,
    range: {
      days: Math.max(1, Math.round((toMs - fromMs) / DAY)),
      uptime: uptimePct(downSec, fromMs, toMs, m.createdAt.getTime()),
      incidents: incidents.length,
      downSec,
      from: new Date(fromMs).toISOString(),
      to: new Date(toMs).toISOString(),
    },
  };
}

function csvCell(v: string | number | boolean | null): string {
  if (v === null) return "";
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export async function exportChecksCsv(orgId: string, id: string, daysParam: string | null): Promise<{ filename: string; csv: string }> {
  const m = await requireMonitor(orgId, id);
  const d = Number(daysParam);
  const days = Number.isInteger(d) && d >= 1 && d <= 30 ? d : 7;
  const rows = await prisma.wmCheck.findMany({
    where: { monitorId: id, checkedAt: { gte: new Date(Date.now() - days * DAY) } },
    orderBy: { checkedAt: "desc" },
    take: 50_000,
  });
  const lines = ["checkedAt,ok,httpStatus,responseMs,cause"];
  for (const r of rows) lines.push([r.checkedAt.toISOString(), r.ok, r.httpStatus, r.responseMs, r.cause].map(csvCell).join(","));
  let host = "site";
  try {
    host = new URL(m.url).hostname.replace(/[^a-z0-9.-]/gi, "_") || "site";
  } catch {
    /* keep the fallback */
  }
  return { filename: `${host}-checks.csv`, csv: lines.join("\n") + "\n" };
}

// ---------------------------------------------------------------------------
// Incidents
// ---------------------------------------------------------------------------

export interface IncidentsQuery {
  status?: string | null;
  monitorId?: string | null;
  q?: string | null;
  from?: string | null;
  to?: string | null;
}

export async function listIncidents(orgId: string, q: IncidentsQuery): Promise<IncidentsResponse> {
  const nowMs = Date.now();
  const where: Record<string, unknown> = { organizationId: orgId };
  if (q.status === "open") where.resolvedAt = null;
  else if (q.status === "resolved") where.resolvedAt = { not: null };
  if (q.monitorId) where.monitorId = q.monitorId;
  const range: Record<string, Date> = {};
  if (q.from) {
    const f = new Date(q.from);
    if (!Number.isNaN(f.getTime())) range.gte = f;
  }
  if (q.to) {
    const t = new Date(q.to);
    if (!Number.isNaN(t.getTime())) range.lte = t;
  }
  if (Object.keys(range).length) where.startedAt = range;

  const needle = str(q.q, 200);
  if (needle) {
    const matches = await prisma.wmMonitor.findMany({
      where: { organizationId: orgId, OR: [{ name: { contains: needle, mode: "insensitive" } }, { url: { contains: needle, mode: "insensitive" } }] },
      select: { id: true },
    });
    const ids = matches.map((x) => x.id);
    where.monitorId = q.monitorId ? (ids.includes(q.monitorId) ? q.monitorId : "__none__") : { in: ids };
  }
  const rows = await prisma.wmIncident.findMany({ where, orderBy: { startedAt: "desc" }, take: 501 });
  const truncated = rows.length > 500;
  const list = rows.slice(0, 500);
  const monitors = await prisma.wmMonitor.findMany({
    where: { organizationId: orgId, id: { in: Array.from(new Set(list.map((r) => r.monitorId))) } },
    select: { id: true, name: true, url: true },
  });
  const byId = new Map(monitors.map((x) => [x.id, x]));
  return {
    incidents: list.map((i) => toIncidentDto(i, byId.get(i.monitorId)?.name ?? "(deleted)", byId.get(i.monitorId)?.url ?? "", nowMs)),
    truncated,
  };
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export async function getSettings(orgId: string): Promise<SettingsDto> {
  const s = await prisma.wmSettings.findUnique({ where: { organizationId: orgId } });
  let hint: string | null = null;
  if (s?.slackWebhookEnc) {
    try {
      hint = `…${decrypt(s.slackWebhookEnc).slice(-6)}`;
    } catch {
      hint = null;
    }
  }
  return {
    slackConfigured: !!s?.slackWebhookEnc || (await hasBotToken(orgId)),
    slackWebhookConfigured: !!s?.slackWebhookEnc,
    slackWebhookHint: hint,
    defaultIntervalSec: s?.defaultIntervalSec ?? 60,
    defaultTimeoutMs: s?.defaultTimeoutMs ?? 10000,
    confirmFailures: s?.confirmFailures ?? 2,
    notifyDown: s?.notifyDown ?? true,
    notifyUp: s?.notifyUp ?? true,
    notifySsl: s?.notifySsl ?? true,
  };
}

export async function saveSettings(orgId: string, userId: string, body: Record<string, unknown>): Promise<void> {
  const defaultIntervalSec = pickOption(body.defaultIntervalSec, INTERVAL_OPTIONS, 60, "ความถี่เริ่มต้น");
  const defaultTimeoutMs = pickOption(body.defaultTimeoutMs, TIMEOUT_OPTIONS, 10000, "Timeout เริ่มต้น");
  const confirmFailures = Number(body.confirmFailures);
  if (!Number.isInteger(confirmFailures) || confirmFailures < 1 || confirmFailures > 5) {
    throw new WmError("จำนวนครั้งที่ต้องล้มเหลวติดกันต้องอยู่ระหว่าง 1–5", 400);
  }
  const data: Record<string, unknown> = {
    defaultIntervalSec,
    defaultTimeoutMs,
    confirmFailures,
    notifyDown: body.notifyDown !== false,
    notifyUp: body.notifyUp !== false,
    notifySsl: body.notifySsl !== false,
    updatedById: userId,
  };
  if (body.slackWebhookUrl !== undefined) {
    if (body.slackWebhookUrl === null || body.slackWebhookUrl === "") {
      data.slackWebhookEnc = null;
    } else if (typeof body.slackWebhookUrl === "string") {
      const url = body.slackWebhookUrl.trim();
      if (!isSlackWebhook(url) || url.length > 500) throw new WmError("Slack webhook URL ต้องขึ้นต้นด้วย https://hooks.slack.com/", 400);
      data.slackWebhookEnc = encrypt(url);
    } else {
      throw new WmError("Slack webhook URL ไม่ถูกต้อง", 400);
    }
  }
  await prisma.wmSettings.upsert({
    where: { organizationId: orgId },
    create: { organizationId: orgId, ...data } as never,
    update: data as never,
  });
}

/** The decrypted webhook of the organization, or null. Server use only; never returned to a client. */
export async function getWebhookUrl(orgId: string): Promise<string | null> {
  const s = await prisma.wmSettings.findUnique({ where: { organizationId: orgId }, select: { slackWebhookEnc: true } });
  if (!s?.slackWebhookEnc) return null;
  try {
    const url = decrypt(s.slackWebhookEnc);
    return isSlackWebhook(url) ? url : null;
  } catch {
    return null;
  }
}

export async function findMonitorBrief(orgId: string, id: string): Promise<{ name: string; url: string } | null> {
  const m = await prisma.wmMonitor.findFirst({ where: { id, organizationId: orgId }, select: { name: true, url: true } });
  return m;
}

// ---------------------------------------------------------------------------
// Maintenance windows
// ---------------------------------------------------------------------------

export async function listMaintenance(orgId: string): Promise<MaintenanceDto[]> {
  const now = new Date();
  const [upcoming, ended] = await Promise.all([
    prisma.wmMaintenance.findMany({ where: { organizationId: orgId, endsAt: { gt: now } }, orderBy: { startsAt: "asc" }, take: 200 }),
    prisma.wmMaintenance.findMany({ where: { organizationId: orgId, endsAt: { lte: now } }, orderBy: { endsAt: "desc" }, take: 20 }),
  ]);
  const all = [...upcoming, ...ended];
  const ids = Array.from(new Set(all.map((w) => w.monitorId).filter((x): x is string => !!x)));
  const monitors = ids.length ? await prisma.wmMonitor.findMany({ where: { organizationId: orgId, id: { in: ids } }, select: { id: true, name: true } }) : [];
  const names = new Map(monitors.map((m) => [m.id, m.name]));
  return all.map((w) => toMaintenanceDto(w, w.monitorId ? names.get(w.monitorId) ?? null : null));
}

function toMaintenanceDto(w: { id: string; title: string; monitorId: string | null; startsAt: Date; endsAt: Date }, name: string | null): MaintenanceDto {
  return { id: w.id, title: w.title, monitorId: w.monitorId, monitorName: name, startsAt: w.startsAt.toISOString(), endsAt: w.endsAt.toISOString() };
}

export async function createMaintenance(orgId: string, userId: string, body: Record<string, unknown>): Promise<MaintenanceDto> {
  const title = str(body.title, 200);
  if (!title) throw new WmError("กรุณาใส่ชื่อช่วงบำรุงรักษา", 400);
  const startsAt = new Date(typeof body.startsAt === "string" ? body.startsAt : "");
  const endsAt = new Date(typeof body.endsAt === "string" ? body.endsAt : "");
  if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime())) throw new WmError("วันเวลาไม่ถูกต้อง", 400);
  if (endsAt <= startsAt) throw new WmError("เวลาสิ้นสุดต้องหลังเวลาเริ่ม", 400);
  if (endsAt.getTime() <= Date.now()) throw new WmError("เวลาสิ้นสุดต้องอยู่ในอนาคต", 400);
  if (endsAt.getTime() - startsAt.getTime() > 30 * DAY) throw new WmError("ช่วงบำรุงรักษายาวได้ไม่เกิน 30 วัน", 400);
  let monitorId: string | null = null;
  let name: string | null = null;
  if (body.monitorId !== undefined && body.monitorId !== null && body.monitorId !== "") {
    if (typeof body.monitorId !== "string") throw new WmError("เว็บไซต์ไม่ถูกต้อง", 400);
    const m = await prisma.wmMonitor.findFirst({ where: { id: body.monitorId, organizationId: orgId }, select: { id: true, name: true } });
    if (!m) throw new WmError("ไม่พบเว็บไซต์ที่เลือก", 404);
    monitorId = m.id;
    name = m.name;
  }
  const w = await prisma.wmMaintenance.create({ data: { organizationId: orgId, monitorId, title, startsAt, endsAt, createdById: userId } });
  return toMaintenanceDto(w, name);
}

export async function deleteMaintenance(orgId: string, id: string): Promise<void> {
  const r = await prisma.wmMaintenance.deleteMany({ where: { id, organizationId: orgId } });
  if (r.count === 0) throw new WmError("ไม่พบช่วงบำรุงรักษา", 404);
}
