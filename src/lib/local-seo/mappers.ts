/**
 * Local SEO — database rows to the JSON the pages read (types.ts). Pure.
 */
import type { LsKeyword, LsLocation, LsScan } from "@prisma/client";
import type { KeywordDTO, LocationDTO, LsSchedule, ScanListItemDTO, ScanMode, ScanStatus, ScanSummary, ScanTrigger } from "./types";

const iso = (d: Date | null | undefined): string | null => (d ? d.toISOString() : null);

export function toKeywordDTO(k: Pick<LsKeyword, "id" | "keyword" | "active">): KeywordDTO {
  return { id: k.id, keyword: k.keyword, active: k.active };
}

export function toLocationDTO(l: LsLocation, keywords: Array<Pick<LsKeyword, "id" | "keyword" | "active">>): LocationDTO {
  return {
    id: l.id,
    name: l.name,
    placeId: l.placeId,
    cid: l.cid,
    address: l.address,
    lat: l.lat,
    lng: l.lng,
    category: l.category,
    rating: l.rating,
    votesCount: l.votesCount,
    phone: l.phone,
    website: l.website,
    gridSize: l.gridSize,
    radiusKm: l.radiusKm,
    language: l.language,
    schedule: (l.schedule === "weekly" ? "weekly" : "manual") as LsSchedule,
    scheduleDay: l.scheduleDay,
    nextRunAt: iso(l.nextRunAt),
    lastScanAt: iso(l.lastScanAt),
    createdAt: l.createdAt.toISOString(),
    keywords: keywords.filter((k) => k.active).map(toKeywordDTO),
  };
}

export function toScanListItem(s: LsScan): ScanListItemDTO {
  return {
    id: s.id,
    status: s.status as ScanStatus,
    mode: (s.mode === "live" ? "live" : "queue") as ScanMode,
    trigger: (s.trigger === "weekly" ? "weekly" : "manual") as ScanTrigger,
    gridSize: s.gridSize,
    radiusKm: s.radiusKm,
    pointsTotal: s.pointsTotal,
    pointsDone: s.pointsDone,
    pointsFailed: s.pointsFailed,
    costUsd: s.costUsd,
    estimatedCostUsd: s.estimatedCostUsd,
    summary: (s.summary as unknown as ScanSummary | null) ?? null,
    error: s.error,
    createdAt: s.createdAt.toISOString(),
    finishedAt: iso(s.finishedAt),
  };
}
