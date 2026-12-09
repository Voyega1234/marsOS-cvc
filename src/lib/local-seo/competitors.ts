/**
 * Local SEO — the competitor table of one scan: who holds the grid, joined with what we know about each business.
 */
import type { LsPlace } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { LsError } from "./util";
import { toKeywordDTO, toLocationDTO, toScanListItem } from "./mappers";
import { aggregateCompetitors, readTopPairs, type CompetitorStat } from "./summary";
import type { CompetitorDTO, CompetitorsResponse, LocationDTO } from "./types";

const MAX_COMPETITORS = 30;
const MAX_SCANS = 30;

type ReviewsStatus = CompetitorDTO["reviewsStatus"];

function reviewsStatus(v: string | null | undefined): ReviewsStatus {
  return v === "PENDING" || v === "DONE" || v === "FAILED" ? v : "NONE";
}

function readCategories(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((c): c is string => typeof c === "string" && c.length > 0) : [];
}

/** True when the stored opening-hours JSON holds anything. */
function hasHours(raw: unknown): boolean {
  return raw !== null && raw !== undefined;
}

function toCompetitor(stat: CompetitorStat | null, placeId: string, place: LsPlace | null, isUs: boolean, location: LocationDTO): CompetitorDTO {
  return {
    placeId,
    title: place?.title ?? (isUs ? location.name : "ไม่ทราบชื่อ"),
    isUs,
    appearances: stat?.appearances ?? 0,
    share: stat?.share ?? 0,
    avgRank: stat?.avgRank ?? null,
    bestRank: stat?.bestRank ?? null,
    top3: stat?.top3 ?? 0,
    score: stat?.score ?? 0,
    category: place?.category ?? (isUs ? location.category : null),
    additionalCategories: readCategories(place?.additionalCategories),
    rating: place?.rating ?? (isUs ? location.rating : null),
    votesCount: place?.votesCount ?? (isUs ? location.votesCount : null),
    totalPhotos: place?.totalPhotos ?? null,
    isClaimed: place?.isClaimed ?? null,
    domain: place?.domain ?? (isUs ? location.website : null),
    phone: place?.phone ?? (isUs ? location.phone : null),
    hasHours: hasHours(place?.workHours),
    address: place?.address ?? (isUs ? location.address : null),
    lat: place?.lat ?? (isUs ? location.lat : null),
    lng: place?.lng ?? (isUs ? location.lng : null),
    url: place?.url ?? null,
    reviewsStatus: reviewsStatus(place?.reviewsStatus),
    reviewsFetchedAt: place?.reviewsFetchedAt ? place.reviewsFetchedAt.toISOString() : null,
  };
}

export async function loadCompetitors(orgId: string, locationId: string, scanId?: string | null, keywordId?: string | null): Promise<CompetitorsResponse> {
  const loc = await prisma.lsLocation.findFirst({ where: { id: locationId, organizationId: orgId, archived: false } });
  if (!loc) throw new LsError("ไม่พบร้านนี้", 404);
  const keywords = await prisma.lsKeyword.findMany({ where: { organizationId: orgId, locationId }, orderBy: { createdAt: "asc" } });
  const location = toLocationDTO(loc, keywords.map(toKeywordDTO));

  const scanRows = await prisma.lsScan.findMany({
    where: { organizationId: orgId, locationId, status: "DONE" },
    orderBy: { createdAt: "desc" },
    take: MAX_SCANS,
  });
  const scans = scanRows.map(toScanListItem);
  const chosen = (scanId ? scanRows.find((s) => s.id === scanId) : null) ?? scanRows[0] ?? null;
  if (!chosen) return { location, scans, scanId: null, keywordId: null, points: 0, competitors: [] };

  if (keywordId && !keywords.some((k) => k.id === keywordId)) throw new LsError("ไม่พบคีย์เวิร์ดนี้", 400);
  const keywordOk = keywordId || null;
  const points = await prisma.lsScanPoint.findMany({
    where: { organizationId: orgId, scanId: chosen.id, status: "DONE", ...(keywordOk ? { keywordId: keywordOk } : {}) },
    select: { top: true },
  });
  const stats = aggregateCompetitors(points.map((p) => readTopPairs(p.top)));
  const usStat = stats.find((s) => s.placeId === chosen.placeId) ?? null;
  const others = stats.filter((s) => s.placeId !== chosen.placeId).slice(0, MAX_COMPETITORS - 1);

  const ids = [chosen.placeId, ...others.map((s) => s.placeId)];
  const places = await prisma.lsPlace.findMany({ where: { organizationId: orgId, placeId: { in: ids } } });
  const byId = new Map(places.map((p) => [p.placeId, p]));

  const competitors: CompetitorDTO[] = [
    toCompetitor(usStat, chosen.placeId, byId.get(chosen.placeId) ?? null, true, location),
    ...others.map((s) => toCompetitor(s, s.placeId, byId.get(s.placeId) ?? null, false, location)),
  ];
  return { location, scans, scanId: chosen.id, keywordId: keywordOk, points: points.length, competitors };
}
