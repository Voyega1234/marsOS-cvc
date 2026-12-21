/**
 * Mars Report source: Website Monitor (uptime, response time, incidents). Server only.
 * Numbers come from the same functions as the monitor detail page (getResponseSeries, windowStats helpers),
 * so the uptime definition is the existing one: 100 - downtime / monitored time, open incidents run to now.
 */
import { prisma } from "@/lib/prisma";
import { getResponseSeries } from "@/lib/website-monitor/queries";
import { downtimeInWindow, uptimePct, type IncidentSpan } from "@/lib/website-monitor/stats";
import { WmError, isMissingStorage, sqlUtc } from "@/lib/website-monitor/util";
import type { CauseCode, MonitorStatus } from "@/lib/website-monitor/types";
import type { CollectCtx, DataTable, ReportPeriod, SourceResult, SourceTarget } from "../types";

const DAY = 86400000;
const BKK_OFFSET = 7 * 3600000;
const MAX_INCIDENT_ROWS = 200;
const MAX_FACT_INCIDENTS = 8;
/** getResponseSeries refuses a range longer than 366 days. */
const MAX_RANGE_DAYS = 366;

export interface WebsiteMonitorTotals {
  /** 0-100, null when the site was not monitored in the range. */
  uptime: number | null;
  downSec: number;
  downtimeMin: number;
  incidents: number;
  avgMs: number | null;
  minMs: number | null;
  maxMs: number | null;
}

export interface WebsiteMonitorDay {
  /** YYYY-MM-DD, Bangkok day */
  day: string;
  uptime: number | null;
  downSec: number;
  checks: number;
  avgMs: number | null;
  minMs: number | null;
  maxMs: number | null;
}

export interface WebsiteMonitorIncident {
  id: string;
  cause: CauseCode;
  causeDetail: string;
  httpStatus: number | null;
  startedAt: string;
  resolvedAt: string | null;
  durationSec: number;
}

export interface WebsiteMonitorData {
  monitor: {
    id: string;
    name: string;
    url: string;
    status: MonitorStatus;
    statusSince: string;
    lastCheckedAt: string | null;
    intervalSec: number;
    /** Slow threshold in ms, null = not set. */
    slowThresholdMs: number | null;
  };
  /** The range actually measured (cut off at now), ISO. */
  measuredFrom: string;
  measuredTo: string;
  current: WebsiteMonitorTotals;
  /** Totals of the comparison period; null when it was not measured. */
  previous: WebsiteMonitorTotals | null;
  /** Daily rows of the report period, oldest first. */
  daily: WebsiteMonitorDay[];
  /** Incidents overlapping the period, newest first (max 200). */
  incidents: WebsiteMonitorIncident[];
  incidentsTruncated: boolean;
}

// ── helpers ──────────────────────────────────────────────────────────────────

/** Start of a Bangkok calendar day (YYYY-MM-DD) as epoch ms. */
function bkkDayStart(day: string): number {
  return new Date(`${day}T00:00:00+07:00`).getTime();
}

function bkkDayOf(ms: number): string {
  return new Date(ms + BKK_OFFSET).toISOString().slice(0, 10);
}

function bkkDateTime(iso: string): string {
  return new Date(new Date(iso).getTime() + BKK_OFFSET).toISOString().slice(0, 16).replace("T", " ");
}

const r1 = (n: number) => Math.round(n * 10) / 10;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

function hostOf(url: string): string | undefined {
  try {
    return new URL(url).hostname.replace(/^www\./i, "") || undefined;
  } catch {
    return undefined;
  }
}

interface Range {
  fromMs: number;
  toMs: number;
}

/** Bangkok days from..to inclusive, cut off at now. null when nothing of it has happened yet or the dates are invalid. */
function rangeOf(from: string, to: string, nowMs: number): Range | null {
  const f = bkkDayStart(from);
  const t = bkkDayStart(to) + DAY;
  if (Number.isNaN(f) || Number.isNaN(t)) return null;
  const toMs = Math.min(t, nowMs);
  if (toMs <= f) return null;
  return { fromMs: f, toMs };
}

async function totalsFor(orgId: string, id: string, rg: Range): Promise<WebsiteMonitorTotals> {
  const s = await getResponseSeries(orgId, id, { from: new Date(rg.fromMs).toISOString(), to: new Date(rg.toMs).toISOString() });
  return {
    uptime: s.range.uptime,
    downSec: s.range.downSec,
    downtimeMin: r1(s.range.downSec / 60),
    incidents: s.range.incidents,
    avgMs: s.avgMs,
    minMs: s.minMs,
    maxMs: s.maxMs,
  };
}

interface DayChecks {
  checks: number;
  avgMs: number | null;
  minMs: number | null;
  maxMs: number | null;
}

/** Per Bangkok day: raw checks while they exist (30 days), the daily roll-up table (wm_daily_stats) before that, as getResponseSeries does. */
async function dayChecks(id: string, rg: Range, nowMs: number): Promise<{ byDay: Map<string, DayChecks>; usedRollup: boolean }> {
  const byDay = new Map<string, DayChecks>();
  const rawFloor = Math.floor((nowMs - 30 * DAY) / DAY) * DAY + DAY;
  let usedRollup = false;

  // Bangkok days that start before the raw floor come from the roll-up; later days from raw checks.
  const floorDay = bkkDayStart(bkkDayOf(rawFloor));
  const firstRawDayMs = floorDay >= rawFloor ? floorDay : floorDay + DAY;
  const rawStartMs = Math.max(rg.fromMs, firstRawDayMs);

  if (rg.fromMs < rawStartMs) {
    const dayFrom = bkkDayOf(rg.fromMs);
    const dayTo = bkkDayOf(Math.min(rawStartMs, rg.toMs) - 1);
    const daily = await prisma.wmDailyStat.findMany({ where: { monitorId: id, day: { gte: dayFrom, lte: dayTo } } });
    for (const d of daily) {
      usedRollup = true;
      byDay.set(d.day, { checks: d.checks, avgMs: d.avgMs, minMs: d.minMs, maxMs: d.maxMs });
    }
  }

  if (rg.toMs > rawStartMs) {
    const rows = await prisma.$queryRaw<{ d: string; n: number; avg_ms: number | null; min_ms: number | null; max_ms: number | null }[]>`
      SELECT to_char("checkedAt" + interval '7 hours', 'YYYY-MM-DD') AS d,
             COUNT(*)::int AS n,
             AVG("responseMs") FILTER (WHERE "ok") AS avg_ms,
             MIN("responseMs") FILTER (WHERE "ok") AS min_ms,
             MAX("responseMs") FILTER (WHERE "ok") AS max_ms
      FROM "plans_seo_pipeline"."wm_checks"
      WHERE "monitorId" = ${id} AND "checkedAt" >= ${sqlUtc(new Date(rawStartMs))}::text::timestamp AND "checkedAt" <= ${sqlUtc(new Date(rg.toMs))}::text::timestamp
      GROUP BY 1 ORDER BY 1`;
    for (const r of rows) {
      byDay.set(r.d, {
        checks: Number(r.n),
        avgMs: r.avg_ms === null ? null : Math.round(Number(r.avg_ms)),
        minMs: r.min_ms === null ? null : Number(r.min_ms),
        maxMs: r.max_ms === null ? null : Number(r.max_ms),
      });
    }
  }
  return { byDay, usedRollup };
}

function pctChange(cur: number | null, prev: number | null): number | null {
  if (cur === null || prev === null || prev === 0) return null;
  return r1(((cur - prev) / Math.abs(prev)) * 100);
}

function minutes(sec: number): string {
  return sec >= 3600 ? `${r1(sec / 3600)} ชม.` : `${r1(sec / 60)} นาที`;
}

const CAUSE_TH: Record<string, string> = {
  timeout: "หมดเวลา",
  dns: "DNS",
  refused: "ปฏิเสธการเชื่อมต่อ",
  reset: "การเชื่อมต่อถูกตัด",
  tls: "SSL/TLS",
  http_4xx: "HTTP 4xx",
  http_5xx: "HTTP 5xx",
  keyword: "ไม่พบ/พบ keyword",
  redirect: "redirect",
  blocked_target: "ปลายทางถูกบล็อก",
  unknown: "ไม่ทราบสาเหตุ",
};

// ── public API ───────────────────────────────────────────────────────────────

export async function listWebsiteMonitorTargets(orgId: string): Promise<SourceTarget[]> {
  try {
    const rows = await prisma.wmMonitor.findMany({
      where: { organizationId: orgId },
      select: { id: true, name: true, url: true },
      orderBy: [{ name: "asc" }, { createdAt: "asc" }],
    });
    return rows.map((m) => ({ id: m.id, name: m.name, sub: m.url, domain: hostOf(m.url) }));
  } catch (e) {
    if (isMissingStorage(e)) return [];
    throw e;
  }
}

export async function collectWebsiteMonitor(
  ctx: CollectCtx,
  targetId: string,
  period: ReportPeriod,
): Promise<SourceResult<WebsiteMonitorData> | null> {
  // Ownership first, before anything else is read.
  let m;
  try {
    m = await prisma.wmMonitor.findFirst({ where: { id: targetId, organizationId: ctx.orgId } });
  } catch (e) {
    if (isMissingStorage(e)) return null;
    throw e;
  }
  if (!m) return null;

  const target: SourceTarget = { id: m.id, name: m.name, sub: m.url, domain: hostOf(m.url) };
  const notes: string[] = [];
  const empty = (reason: string, extraNotes: string[] = []): SourceResult<WebsiteMonitorData> => ({
    source: "website-monitor",
    target,
    period,
    empty: true,
    emptyReason: reason,
    data: null,
    facts: { monitor: target.domain ?? m.name, period: `${period.from}..${period.to}`, recorded: false, reason },
    tables: [],
    notes: extraNotes,
  });

  const nowMs = Date.now();
  const createdMs = m.createdAt.getTime();
  let cur = rangeOf(period.from, period.to, nowMs);
  if (!cur) return empty("ช่วงเวลารายงานยังไม่เริ่มหรือวันที่ไม่ถูกต้อง จึงไม่มีข้อมูลการตรวจ");
  if (cur.toMs <= createdMs) return empty(`เริ่มติดตามเว็บนี้หลังช่วงเวลารายงาน (เริ่ม ${bkkDateTime(m.createdAt.toISOString())})`);
  if (cur.toMs - cur.fromMs > MAX_RANGE_DAYS * DAY) {
    cur = { fromMs: cur.toMs - MAX_RANGE_DAYS * DAY, toMs: cur.toMs };
    notes.push(`ช่วงเวลายาวเกิน ${MAX_RANGE_DAYS} วัน ใช้เฉพาะ ${MAX_RANGE_DAYS} วันสุดท้าย`);
  }
  let prevRange = rangeOf(period.compareFrom, period.compareTo, nowMs);
  if (prevRange && prevRange.toMs - prevRange.fromMs > MAX_RANGE_DAYS * DAY) {
    prevRange = { fromMs: prevRange.toMs - MAX_RANGE_DAYS * DAY, toMs: prevRange.toMs };
  }
  if (prevRange && prevRange.toMs <= createdMs) prevRange = null;

  try {
    const [current, previous, dayData, incidentRows] = await Promise.all([
      totalsFor(ctx.orgId, m.id, cur),
      prevRange ? totalsFor(ctx.orgId, m.id, prevRange) : Promise.resolve(null),
      dayChecks(m.id, cur, nowMs),
      prisma.wmIncident.findMany({
        where: {
          monitorId: m.id,
          organizationId: ctx.orgId,
          startedAt: { lt: new Date(cur.toMs) },
          OR: [{ resolvedAt: null }, { resolvedAt: { gt: new Date(cur.fromMs) } }],
        },
        orderBy: { startedAt: "desc" },
        take: MAX_INCIDENT_ROWS + 1,
      }),
    ]);

    const totalChecks = Array.from(dayData.byDay.values()).reduce((a, d) => a + d.checks, 0);
    if (totalChecks === 0) {
      return empty("ไม่มีการตรวจเว็บนี้ในช่วงเวลารายงาน", notes);
    }

    const truncated = incidentRows.length > MAX_INCIDENT_ROWS;
    const incidents: WebsiteMonitorIncident[] = incidentRows.slice(0, MAX_INCIDENT_ROWS).map((i) => ({
      id: i.id,
      cause: i.cause as CauseCode,
      causeDetail: i.causeDetail || i.cause,
      httpStatus: i.httpStatus,
      startedAt: i.startedAt.toISOString(),
      resolvedAt: i.resolvedAt ? i.resolvedAt.toISOString() : null,
      durationSec: i.durationSec ?? Math.max(0, Math.round((nowMs - i.startedAt.getTime()) / 1000)),
    }));

    // Daily rows: downtime and uptime from incident spans (same maths as the page), response from the checks.
    const spans: IncidentSpan[] = incidentRows.map((i) => ({ startedAt: i.startedAt, resolvedAt: i.resolvedAt }));
    const daily: WebsiteMonitorDay[] = [];
    let missingDays = 0;
    for (let ds = cur.fromMs; ds < cur.toMs; ds += DAY) {
      const de = Math.min(ds + DAY, cur.toMs);
      const day = bkkDayOf(ds);
      const c = dayData.byDay.get(day);
      if (!c || c.checks === 0) missingDays++;
      const downSec = downtimeInWindow(spans, ds, de, nowMs);
      daily.push({
        day,
        uptime: uptimePct(downSec, ds, de, createdMs),
        downSec,
        checks: c?.checks ?? 0,
        avgMs: c?.avgMs ?? null,
        minMs: c?.minMs ?? null,
        maxMs: c?.maxMs ?? null,
      });
    }

    if (missingDays > 0) notes.push(`มี ${missingDays} วันในช่วงนี้ที่ไม่มีข้อมูลการตรวจ (เว็บยังไม่ถูกติดตาม ถูกพักการตรวจ หรือข้อมูลเก่าถูกลบ)`);
    if (dayData.usedRollup) notes.push("ข้อมูลที่เก่ากว่า 30 วันมาจากสรุปรายวัน (นับวันตามเวลา UTC) ไม่ใช่ผลตรวจรายครั้ง");
    if (cur.toMs < bkkDayStart(period.to) + DAY) notes.push("ช่วงเวลารายงานยังไม่จบ นับถึงปัจจุบัน");
    if (createdMs > cur.fromMs) notes.push(`เริ่มติดตามเว็บนี้วันที่ ${bkkDateTime(m.createdAt.toISOString()).slice(0, 10)} คำนวณ uptime ตั้งแต่วันนั้น`);
    if (truncated) notes.push(`แสดง incident ล่าสุด ${MAX_INCIDENT_ROWS} รายการแรกเท่านั้น`);
    if (!previous) notes.push("ช่วงเปรียบเทียบไม่มีข้อมูลหรือยังไม่เริ่ม");

    const data: WebsiteMonitorData = {
      monitor: {
        id: m.id,
        name: m.name,
        url: m.url,
        status: m.status as MonitorStatus,
        statusSince: m.statusSince.toISOString(),
        lastCheckedAt: m.lastCheckedAt ? m.lastCheckedAt.toISOString() : null,
        intervalSec: m.intervalSec,
        slowThresholdMs: m.slowThresholdMs,
      },
      measuredFrom: new Date(cur.fromMs).toISOString(),
      measuredTo: new Date(cur.toMs).toISOString(),
      current,
      previous,
      daily,
      incidents,
      incidentsTruncated: truncated,
    };

    const longest = [...incidents].sort((a, b) => b.durationSec - a.durationSec).slice(0, MAX_FACT_INCIDENTS);
    const facts: Record<string, unknown> = {
      monitor: target.domain ?? m.name,
      period: `${period.from}..${period.to}`,
      previousPeriod: `${period.compareFrom}..${period.compareTo}`,
      status: m.status,
      uptimePct: current.uptime === null ? null : r3(current.uptime),
      downtimeMin: current.downtimeMin,
      incidents: current.incidents,
      avgMs: current.avgMs,
      minMs: current.minMs,
      maxMs: current.maxMs,
      previous: previous
        ? {
            uptimePct: previous.uptime === null ? null : r3(previous.uptime),
            downtimeMin: previous.downtimeMin,
            incidents: previous.incidents,
            avgMs: previous.avgMs,
          }
        : null,
      change: previous
        ? {
            uptimePctPoints: current.uptime !== null && previous.uptime !== null ? r3(current.uptime - previous.uptime) : null,
            downtimeMin: r1(current.downtimeMin - previous.downtimeMin),
            incidents: current.incidents - previous.incidents,
            avgMsPct: pctChange(current.avgMs, previous.avgMs),
          }
        : null,
      longestIncidents: longest.map((i) => ({
        start: bkkDateTime(i.startedAt),
        minutes: r1(i.durationSec / 60),
        cause: i.cause,
        detail: i.causeDetail.slice(0, 120),
        ongoing: i.resolvedAt === null,
      })),
      daysWithoutData: missingDays,
    };

    const tables: DataTable[] = [
      {
        key: "website-monitor-daily",
        title: `Website Monitor: ${m.name} รายวัน`,
        columns: ["วัน", "Uptime (%)", "Downtime (นาที)", "จำนวนการตรวจ", "Response เฉลี่ย (ms)", "ต่ำสุด (ms)", "สูงสุด (ms)"],
        rows: daily.map((d) => [d.day, d.uptime === null ? null : r3(d.uptime), r1(d.downSec / 60), d.checks, d.avgMs, d.minMs, d.maxMs]),
      },
      {
        key: "website-monitor-incidents",
        title: `Website Monitor: ${m.name} incident`,
        columns: ["เริ่ม (เวลาไทย)", "สิ้นสุด (เวลาไทย)", "สถานะ", "สาเหตุ", "รายละเอียด", "HTTP", "ระยะเวลา"],
        rows: incidents.map((i) => [
          bkkDateTime(i.startedAt),
          i.resolvedAt ? bkkDateTime(i.resolvedAt) : null,
          i.resolvedAt ? "แก้ไขแล้ว" : "ยังไม่แก้ไข",
          CAUSE_TH[i.cause] ?? i.cause,
          i.causeDetail,
          i.httpStatus,
          minutes(i.durationSec),
        ]),
      },
    ];

    return { source: "website-monitor", target, period, empty: false, data, facts, tables, notes };
  } catch (e) {
    if (isMissingStorage(e)) return empty("ยังไม่ได้สร้างตารางของ Website Monitor ในฐานข้อมูลนี้");
    if (e instanceof WmError) return empty(e.message);
    throw e;
  }
}
