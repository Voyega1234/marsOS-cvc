/**
 * Local SEO — every read/write the core API routes call (shops, scan detail, usage panel, export rows).
 * All of it is scoped by organizationId. Server only.
 */
import { Prisma, type LsKeyword, type LsLocation } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { dfsGet, hasDfsCreds } from "@/lib/dfsClient";
import { GRID_SIZES, LS_LIMITS, LS_SCHEMA, RADIUS_OPTIONS_KM, SCAN_ZOOM } from "./config";
import { toKeywordDTO, toLocationDTO, toScanListItem } from "./mappers";
import { bkkMonthStart, nextWeeklyRun } from "./schedule";
import { getCronInfo, getSettings } from "./settings";
import { readTopPairs } from "./summary";
import { budgetState, loadUsage } from "./usage";
import { LsError, numOrNull } from "./util";
import type { LsCtx } from "./server";
import type {
  LocationDetailResponse,
  LocationDTO,
  LocationListItemDTO,
  LocationsResponse,
  PointStatus,
  ScanDetailResponse,
  ScanPointDTO,
  UsageResponse,
} from "./types";

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------

function isUniqueViolation(e: unknown): boolean {
  return (e as { code?: unknown } | null)?.code === "P2002";
}

/** Trims, drops empty entries, removes case-insensitive duplicates. Throws 400 for a bad list. */
export function normalizeKeywords(raw: unknown): string[] {
  if (!Array.isArray(raw)) throw new LsError("ต้องใส่คำค้นอย่างน้อย 1 คำ", 400, "bad_keywords");
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "string") throw new LsError("คำค้นไม่ถูกต้อง", 400, "bad_keywords");
    const k = item.trim();
    if (!k) continue;
    if (k.length > LS_LIMITS.keywordMaxLength) {
      throw new LsError(`คำค้นยาวได้ไม่เกิน ${LS_LIMITS.keywordMaxLength} ตัวอักษร`, 400, "bad_keywords");
    }
    const low = k.toLowerCase();
    if (seen.has(low)) continue;
    seen.add(low);
    out.push(k);
  }
  if (out.length < 1) throw new LsError("ต้องใส่คำค้นอย่างน้อย 1 คำ", 400, "bad_keywords");
  if (out.length > LS_LIMITS.maxKeywords) throw new LsError(`ใส่คำค้นได้ไม่เกิน ${LS_LIMITS.maxKeywords} คำ`, 400, "bad_keywords");
  return out;
}

function readGridSize(v: unknown): number | null {
  if (v === undefined || v === null) return null;
  const n = numOrNull(v);
  if (n == null || !(GRID_SIZES as readonly number[]).includes(n)) throw new LsError("ขนาดตารางไม่ถูกต้อง", 400, "bad_grid");
  return n;
}

function readRadius(v: unknown): number | null {
  if (v === undefined || v === null) return null;
  const n = numOrNull(v);
  if (n == null || !(RADIUS_OPTIONS_KM as readonly number[]).includes(n)) throw new LsError("รัศมีไม่ถูกต้อง", 400, "bad_radius");
  return n;
}

function cleanText(v: unknown, max: number): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim().slice(0, max);
  return s || null;
}

// ---------------------------------------------------------------------------
// Keywords of one shop
// ---------------------------------------------------------------------------

/** Makes the active keyword list of a shop equal to `list` (case-insensitive match; old ones are kept inactive, not deleted). */
async function syncKeywords(tx: Prisma.TransactionClient, orgId: string, locationId: string, list: string[]): Promise<void> {
  const existing = await tx.lsKeyword.findMany({ where: { locationId, organizationId: orgId }, orderBy: { createdAt: "asc" } });
  const wanted = new Set(list.map((k) => k.toLowerCase()));
  const chosen = new Map<string, LsKeyword>();
  for (const k of [...existing].sort((a, b) => Number(b.active) - Number(a.active))) {
    const low = k.keyword.toLowerCase();
    if (wanted.has(low) && !chosen.has(low)) chosen.set(low, k);
  }
  const chosenIds = new Set(Array.from(chosen.values()).map((k) => k.id));
  const deactivate = existing.filter((k) => k.active && !chosenIds.has(k.id)).map((k) => k.id);
  if (deactivate.length) await tx.lsKeyword.updateMany({ where: { id: { in: deactivate } }, data: { active: false } });
  for (const kw of list) {
    const ex = chosen.get(kw.toLowerCase());
    if (ex) {
      if (!ex.active) await tx.lsKeyword.update({ where: { id: ex.id }, data: { active: true } });
    } else {
      await tx.lsKeyword.create({ data: { organizationId: orgId, locationId, keyword: kw, active: true } });
    }
  }
}

async function locationDto(loc: LsLocation): Promise<LocationDTO> {
  const keywords = await prisma.lsKeyword.findMany({ where: { locationId: loc.id, organizationId: loc.organizationId }, orderBy: { createdAt: "asc" } });
  return toLocationDTO(loc, keywords);
}

// ---------------------------------------------------------------------------
// Lists and details
// ---------------------------------------------------------------------------

const RECENT_SCANS_PER_LOCATION = 8;
const SCANS = Prisma.raw(`"${LS_SCHEMA}"."ls_scans"`);

/** The newest `perLocation` scans of each shop, newest first. Picks ids in SQL so old scans are never loaded. */
async function recentScans(orgId: string, locationIds: string[], perLocation: number) {
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT r."id" FROM (
      SELECT s."id", ROW_NUMBER() OVER (PARTITION BY s."locationId" ORDER BY s."createdAt" DESC) AS rn
      FROM ${SCANS} AS s
      WHERE s."organizationId" = ${orgId} AND s."locationId" = ANY(${locationIds})
    ) AS r
    WHERE r.rn <= ${perLocation}`;
  if (rows.length === 0) return [];
  return prisma.lsScan.findMany({
    where: { organizationId: orgId, id: { in: rows.map((r) => r.id) } },
    orderBy: { createdAt: "desc" },
  });
}

export async function loadLocations(orgId: string): Promise<LocationsResponse> {
  const locations = await prisma.lsLocation.findMany({ where: { organizationId: orgId, archived: false }, orderBy: { createdAt: "desc" } });
  const ids = locations.map((l) => l.id);
  const [keywords, scans, budget] = await Promise.all([
    ids.length
      ? prisma.lsKeyword.findMany({ where: { organizationId: orgId, locationId: { in: ids }, active: true }, orderBy: { createdAt: "asc" } })
      : Promise.resolve([] as LsKeyword[]),
    ids.length ? recentScans(orgId, ids, RECENT_SCANS_PER_LOCATION) : Promise.resolve([]),
    budgetState(orgId),
  ]);

  const kwByLoc = new Map<string, LsKeyword[]>();
  for (const k of keywords) {
    const list = kwByLoc.get(k.locationId) ?? [];
    list.push(k);
    kwByLoc.set(k.locationId, list);
  }
  const scansByLoc = new Map<string, typeof scans>();
  for (const s of scans) {
    const list = scansByLoc.get(s.locationId) ?? [];
    list.push(s);
    scansByLoc.set(s.locationId, list);
  }

  const items: LocationListItemDTO[] = locations.map((loc) => {
    const recent = scansByLoc.get(loc.id) ?? []; // newest first
    const done = recent.filter((s) => s.status === "DONE");
    const trend = done
      .slice(0, 8)
      .reverse()
      .map((s) => {
        const avg = (toScanListItem(s).summary?.overall?.avgRank ?? null) as number | null;
        return typeof avg === "number" && Number.isFinite(avg) ? avg : null;
      });
    return {
      ...toLocationDTO(loc, kwByLoc.get(loc.id) ?? []),
      runningScanId: recent.find((s) => s.status === "RUNNING")?.id ?? null,
      lastScan: done[0] ? toScanListItem(done[0]) : null,
      prevScan: done[1] ? toScanListItem(done[1]) : null,
      trend,
    };
  });
  return { locations: items, budget, providerReady: hasDfsCreds() };
}

export async function loadLocationDetail(orgId: string, id: string): Promise<LocationDetailResponse> {
  const loc = await prisma.lsLocation.findFirst({ where: { id, organizationId: orgId, archived: false } });
  if (!loc) throw new LsError("ไม่พบร้านนี้", 404);
  const [scans, running, budget, location] = await Promise.all([
    prisma.lsScan.findMany({ where: { organizationId: orgId, locationId: loc.id }, orderBy: { createdAt: "desc" }, take: 30 }),
    prisma.lsScan.findFirst({ where: { organizationId: orgId, locationId: loc.id, status: "RUNNING" }, select: { id: true } }),
    budgetState(orgId),
    locationDto(loc),
  ]);
  return { location, scans: scans.map(toScanListItem), runningScanId: running?.id ?? null, budget, providerReady: hasDfsCreds() };
}

const POINT_STATUSES: readonly PointStatus[] = ["PENDING", "RUNNING", "POSTED", "DONE", "FAILED", "SKIPPED"];

export async function loadScanDetail(orgId: string, scanId: string): Promise<ScanDetailResponse> {
  const scan = await prisma.lsScan.findFirst({ where: { id: scanId, organizationId: orgId } });
  if (!scan) throw new LsError("ไม่พบการสแกนนี้", 404);
  const rows = await prisma.lsScanPoint.findMany({ where: { scanId: scan.id, organizationId: orgId }, orderBy: { id: "asc" } });

  const keywords: Array<{ id: string; keyword: string }> = [];
  const seenKw = new Set<string>();
  const placeIds = new Set<string>([scan.placeId]);
  const points: ScanPointDTO[] = rows.map((p) => {
    if (!seenKw.has(p.keywordId)) {
      seenKw.add(p.keywordId);
      keywords.push({ id: p.keywordId, keyword: p.keyword });
    }
    const top3 = readTopPairs(p.top)
      .slice(0, 3)
      .map(([placeId]) => placeId);
    for (const t of top3) placeIds.add(t);
    return {
      id: Number(p.id),
      keywordId: p.keywordId,
      idx: p.idx,
      row: p.row,
      col: p.col,
      lat: p.lat,
      lng: p.lng,
      status: (POINT_STATUSES as readonly string[]).includes(p.status) ? (p.status as PointStatus) : "PENDING",
      rank: p.rank,
      resultsCount: p.resultsCount,
      top3,
    };
  });

  const placeTitles = await titlesOf(orgId, Array.from(placeIds));
  if (!placeTitles[scan.placeId]) {
    const loc = await prisma.lsLocation.findFirst({ where: { id: scan.locationId, organizationId: orgId }, select: { name: true } });
    if (loc) placeTitles[scan.placeId] = loc.name;
  }
  return {
    scan: { ...toScanListItem(scan), locationId: scan.locationId, placeId: scan.placeId, centerLat: scan.centerLat, centerLng: scan.centerLng },
    keywords,
    points,
    placeTitles,
  };
}

async function titlesOf(orgId: string, placeIds: string[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  if (!placeIds.length) return out;
  const places = await prisma.lsPlace.findMany({ where: { organizationId: orgId, placeId: { in: placeIds } }, select: { placeId: true, title: true } });
  for (const p of places) out[p.placeId] = p.title;
  return out;
}

// ---------------------------------------------------------------------------
// Writers
// ---------------------------------------------------------------------------

interface ValidPlace {
  placeId: string;
  cid: string | null;
  title: string;
  address: string | null;
  lat: number;
  lng: number;
  category: string | null;
  rating: number | null;
  votesCount: number | null;
  phone: string | null;
  website: string | null;
}

function readPlace(raw: unknown): ValidPlace {
  const p = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
  const bad = () => new LsError("ข้อมูลร้านไม่ครบ ค้นหาร้านใหม่อีกครั้ง", 400, "bad_place");
  if (!p) throw bad();
  const placeId = cleanText(p.placeId, 300);
  const title = cleanText(p.title, 300);
  if (!placeId || !title) throw bad();
  if (typeof p.lat !== "number" || !Number.isFinite(p.lat) || typeof p.lng !== "number" || !Number.isFinite(p.lng)) throw bad();
  if (p.lat < -90 || p.lat > 90 || p.lng < -180 || p.lng > 180) throw bad();
  const votes = numOrNull(p.votesCount);
  return {
    placeId,
    cid: cleanText(p.cid, 100),
    title,
    address: cleanText(p.address, 500),
    lat: p.lat,
    lng: p.lng,
    category: cleanText(p.category, 200),
    rating: numOrNull(p.rating),
    votesCount: votes == null ? null : Math.round(votes),
    phone: cleanText(p.phone, 60),
    website: cleanText(p.domain, 300) ?? cleanText(p.url, 500),
  };
}

export async function createLocation(ctx: LsCtx, body: Record<string, unknown>): Promise<LocationDTO> {
  const place = readPlace(body.place);
  const keywords = normalizeKeywords(body.keywords);
  const settings = await getSettings(ctx.orgId);
  const gridSize = readGridSize(body.gridSize) ?? settings.defaultGridSize;
  const radiusKm = readRadius(body.radiusKm) ?? settings.defaultRadiusKm;

  const fields = {
    name: place.title,
    cid: place.cid,
    address: place.address,
    lat: place.lat,
    lng: place.lng,
    category: place.category,
    rating: place.rating,
    votesCount: place.votesCount,
    phone: place.phone,
    website: place.website,
    gridSize,
    radiusKm,
    zoom: SCAN_ZOOM,
    language: "th",
    schedule: "manual",
    nextRunAt: null,
  };

  try {
    const loc = await prisma.$transaction(async (tx) => {
      const existing = await tx.lsLocation.findUnique({
        where: { organizationId_placeId: { organizationId: ctx.orgId, placeId: place.placeId } },
      });
      if (existing && !existing.archived) throw new LsError("ร้านนี้ถูกเพิ่มไว้แล้ว", 409, "duplicate");
      const saved = existing
        ? await tx.lsLocation.update({ where: { id: existing.id }, data: { ...fields, archived: false } })
        : await tx.lsLocation.create({
            data: { ...fields, organizationId: ctx.orgId, placeId: place.placeId, createdById: ctx.userId },
          });
      await syncKeywords(tx, ctx.orgId, saved.id, keywords);
      return saved;
    });
    return await locationDto(loc);
  } catch (e) {
    if (isUniqueViolation(e)) throw new LsError("ร้านนี้ถูกเพิ่มไว้แล้ว", 409, "duplicate");
    throw e;
  }
}

export async function updateLocation(ctx: LsCtx, id: string, body: Record<string, unknown>): Promise<LocationDTO> {
  const loc = await prisma.lsLocation.findFirst({ where: { id, organizationId: ctx.orgId, archived: false } });
  if (!loc) throw new LsError("ไม่พบร้านนี้", 404);

  const data: Prisma.LsLocationUpdateInput = {};
  if (body.name !== undefined) {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (name.length < 1 || name.length > 160) throw new LsError("ชื่อร้านต้องยาว 1–160 ตัวอักษร", 400, "bad_name");
    data.name = name;
  }
  const gridSize = readGridSize(body.gridSize);
  if (gridSize != null) data.gridSize = gridSize;
  const radiusKm = readRadius(body.radiusKm);
  if (radiusKm != null) data.radiusKm = radiusKm;

  let scheduleDay = loc.scheduleDay;
  if (body.scheduleDay !== undefined) {
    const d = numOrNull(body.scheduleDay);
    if (d == null || !Number.isInteger(d) || d < 0 || d > 6) throw new LsError("วันที่สแกนต้องเป็น 0–6", 400, "bad_schedule_day");
    scheduleDay = d;
    data.scheduleDay = d;
  }
  let schedule: "manual" | "weekly" = loc.schedule === "weekly" ? "weekly" : "manual";
  if (body.schedule !== undefined) {
    if (body.schedule !== "weekly" && body.schedule !== "manual") throw new LsError("ตารางเวลาไม่ถูกต้อง", 400, "bad_schedule");
    schedule = body.schedule;
    data.schedule = schedule;
  }
  if (schedule === "weekly") {
    if (body.schedule === "weekly" || body.scheduleDay !== undefined) data.nextRunAt = nextWeeklyRun(new Date(), scheduleDay);
  } else if (body.schedule === "manual") {
    data.nextRunAt = null;
  }

  const keywords = body.keywords !== undefined ? normalizeKeywords(body.keywords) : null;

  const saved = await prisma.$transaction(async (tx) => {
    const updated = Object.keys(data).length ? await tx.lsLocation.update({ where: { id: loc.id }, data }) : loc;
    if (keywords) await syncKeywords(tx, ctx.orgId, loc.id, keywords);
    return updated;
  });
  return locationDto(saved);
}

export async function archiveLocation(orgId: string, id: string): Promise<void> {
  const loc = await prisma.lsLocation.findFirst({ where: { id, organizationId: orgId, archived: false }, select: { id: true } });
  if (!loc) throw new LsError("ไม่พบร้านนี้", 404);
  const running = await prisma.lsScan.findFirst({ where: { locationId: loc.id, organizationId: orgId, status: "RUNNING" }, select: { id: true } });
  if (running) throw new LsError("ร้านนี้กำลังสแกนอยู่ ยกเลิกการสแกนก่อน", 409, "scan_running");
  await prisma.lsLocation.update({ where: { id: loc.id }, data: { archived: true, schedule: "manual", nextRunAt: null } });
}

// ---------------------------------------------------------------------------
// Usage panel
// ---------------------------------------------------------------------------

/** DataForSEO account balance in USD (free call). Any failure gives null. */
async function providerBalance(): Promise<number | null> {
  if (!hasDfsCreds()) return null;
  try {
    const resp = await dfsGet<{ tasks?: Array<{ result?: Array<{ money?: { balance?: unknown } }> | null }> }>("/appendix/user_data");
    const b = resp.tasks?.[0]?.result?.[0]?.money?.balance;
    return typeof b === "number" && Number.isFinite(b) ? b : null;
  } catch {
    return null;
  }
}

export async function loadUsageResponse(orgId: string, days: number): Promise<UsageResponse> {
  const now = new Date();
  const [usage, budget, cron, scans, providerBalanceUsd] = await Promise.all([
    loadUsage(orgId, days, now),
    budgetState(orgId, now),
    getCronInfo(),
    prisma.lsScan.count({ where: { organizationId: orgId, createdAt: { gte: bkkMonthStart(now) } } }),
    providerBalance(),
  ]);
  return {
    month: { costUsd: usage.month.costUsd, calls: usage.month.calls, scans },
    budget,
    byKind: usage.byKind,
    months: usage.months,
    daily: usage.daily,
    providerBalanceUsd,
    cron,
  };
}

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

export const EXPORT_HEADERS = [
  "คำค้น",
  "แถว",
  "คอลัมน์",
  "ละติจูด",
  "ลองจิจูด",
  "สถานะ",
  "อันดับ",
  "จำนวนผลลัพธ์",
  "อันดับ 1",
  "อันดับ 2",
  "อันดับ 3",
] as const;

export type ExportCell = string | number;

export async function buildScanExport(orgId: string, scanId: string): Promise<{ headers: string[]; rows: ExportCell[][] }> {
  const detail = await loadScanDetail(orgId, scanId);
  const kw = new Map(detail.keywords.map((k) => [k.id, k.keyword]));
  const rows = detail.points.map((p): ExportCell[] => {
    const t = (i: number) => {
      const id = p.top3[i];
      return id ? detail.placeTitles[id] ?? id : "";
    };
    return [kw.get(p.keywordId) ?? "", p.row, p.col, p.lat, p.lng, p.status, p.rank ?? "", p.resultsCount ?? "", t(0), t(1), t(2)];
  });
  return { headers: [...EXPORT_HEADERS], rows };
}
