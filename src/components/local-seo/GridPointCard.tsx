"use client";

import { useEffect, useState } from "react";
import { ExternalLink, MapPin } from "lucide-react";
import { cn } from "@/lib/utils";
import { coordinateText, googleMapsUrl, offsetText, placeNameFromAddress, pointOffset, reverseGeocodeUrl } from "@/lib/local-seo/point-place";
import type { PointStatus, ScanPointDTO } from "@/lib/local-seo/types";
import { RankDot } from "./shared";

const STATUS_TEXT: Partial<Record<PointStatus, string>> = {
  PENDING: "ยังไม่ได้สแกน",
  RUNNING: "กำลังสแกน",
  POSTED: "รอผลจาก Google Maps",
  FAILED: "สแกนจุดนี้ไม่สำเร็จ",
  SKIPPED: "ข้ามจุดนี้",
};

// Place names already looked up in this tab (null = looked up, no name), so a point is asked for once.
const placeNames = new Map<string, string | null>();
// The public OpenStreetMap geocoder allows one request a second.
const LOOKUP_GAP_MS = 1100;
const LOOKUP_DELAY_MS = 300;
let lastLookupAt = 0;

type PlaceName = { state: "loading" } | { state: "done"; name: string | null };

/** Street and district of a coordinate, from OpenStreetMap. Never throws: no answer reads as no name. */
function usePlaceName(lat: number | null, lng: number | null): PlaceName {
  const key = lat == null || lng == null ? null : `${lat.toFixed(5)},${lng.toFixed(5)}`;
  const [, setLoaded] = useState(0);

  useEffect(() => {
    if (key == null || lat == null || lng == null || placeNames.has(key)) return;
    const controller = new AbortController();
    const wait = Math.max(LOOKUP_DELAY_MS, lastLookupAt + LOOKUP_GAP_MS - Date.now());
    const timer = setTimeout(async () => {
      lastLookupAt = Date.now();
      let name: string | null = null;
      try {
        const res = await fetch(reverseGeocodeUrl(lat, lng), { signal: controller.signal });
        if (res.ok) name = placeNameFromAddress((await res.json())?.address);
      } catch {
        if (controller.signal.aborted) return;
      }
      placeNames.set(key, name);
      setLoaded((n) => n + 1);
    }, wait);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [key, lat, lng]);

  if (key == null) return { state: "done", name: null };
  return placeNames.has(key) ? { state: "done", name: placeNames.get(key) ?? null } : { state: "loading" };
}

/** Side card for the selected map point: our rank there, where the point is, and the first three businesses. */
export default function GridPointCard({ point, ourPlaceId, placeTitles, centerLat, centerLng }: {
  point: ScanPointDTO | null;
  ourPlaceId: string;
  placeTitles: Record<string, string>;
  /** The shop's position: the point's distance and direction are measured from here. */
  centerLat: number;
  centerLng: number;
}) {
  const place = usePlaceName(point?.lat ?? null, point?.lng ?? null);

  if (!point) {
    return (
      <div className="flex h-full min-h-[120px] flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-gray-300 p-4 text-center text-sm text-gray-500 dark:border-gray-600">
        <MapPin className="h-5 w-5" />
        คลิกจุดบนแผนที่เพื่อดูอันดับและคู่แข่งที่จุดนั้น
      </div>
    );
  }
  const done = point.status === "DONE";
  const offset = pointOffset(centerLat, centerLng, point.lat, point.lng);
  const coordinates = coordinateText(point.lat, point.lng);
  return (
    <div className="rounded-2xl border border-input bg-white/80 p-4 dark:bg-white/5">
      <div className="flex items-center gap-3">
        <RankDot rank={done ? point.rank : null} size="lg" />
        <div className="min-w-0">
          <div className="text-sm font-semibold text-brand-navy">
            {!done ? STATUS_TEXT[point.status] ?? "ยังไม่มีผล" : point.rank == null ? "ร้านไม่ติดในจุดนี้" : `ร้านอยู่อันดับ ${point.rank}`}
          </div>
          <div className="text-xs text-gray-500">
            จุดที่ {point.idx + 1}{point.resultsCount != null ? ` · ผลทั้งหมด ${point.resultsCount} ร้าน` : ""}
          </div>
        </div>
      </div>
      <div className="mt-3 flex items-start gap-2 border-t border-input pt-3">
        <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-gray-500" aria-hidden />
        <div className="min-w-0 flex-1">
          <div className="break-words text-sm text-brand-navy">
            {place.state === "loading" ? (
              <span className="text-gray-500">กำลังหาชื่อพื้นที่</span>
            ) : place.name ? (
              // One box per part, so a line breaks after a comma and not in the middle of a Thai word.
              place.name.split(", ").map((part, i, all) => (
                <span key={i} className="mr-1 inline-block max-w-full">{part}{i < all.length - 1 ? "," : ""}</span>
              ))
            ) : coordinates}
          </div>
          {offset ? <div className="mt-0.5 text-xs text-gray-500">{offsetText(offset)}</div> : null}
          <a
            href={googleMapsUrl(point.lat, point.lng)}
            target="_blank"
            rel="noopener noreferrer"
            title={`พิกัด ${coordinates}`}
            className="mt-1 inline-flex items-center gap-1 text-xs text-brand-blue hover:underline"
          >
            เปิดใน Google Maps
            <ExternalLink className="h-3 w-3" aria-hidden />
          </a>
        </div>
      </div>
      {done && point.top3.length > 0 ? (
        <ol className="mt-3 grid grid-cols-1 gap-1.5">
          {point.top3.map((pid, i) => {
            const ours = pid === ourPlaceId;
            return (
              <li
                key={`${pid}-${i}`}
                className={cn(
                  "flex min-w-0 items-center gap-2 rounded-xl px-2.5 py-1.5 text-sm",
                  ours ? "bg-brand-mist font-semibold text-brand-navy" : "text-gray-700 dark:text-gray-200",
                )}
              >
                <span className="w-5 shrink-0 text-xs tabular-nums text-gray-500">{i + 1}</span>
                <span className="min-w-0 flex-1 truncate">{placeTitles[pid] ?? "ไม่ทราบชื่อ"}</span>
                {ours ? <span className="shrink-0 text-xs text-brand-blue">ร้านเรา</span> : null}
              </li>
            );
          })}
        </ol>
      ) : null}
    </div>
  );
}
