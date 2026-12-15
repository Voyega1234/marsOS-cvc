"use client";

import { useEffect, useRef } from "react";
import * as L from "leaflet";
import "leaflet/dist/leaflet.css";
import { cn } from "@/lib/utils";
import type { ScanPointDTO } from "@/lib/local-seo/types";
import { rankDotCls } from "./shared";

const DOT_MIN = 22;
const DOT_MAX = 40;
const EDGE = 24;

/** Dot diameter in px: as large as the gap between two neighbouring grid points allows at the current zoom. */
function dotSize(map: L.Map, points: ScanPointDTO[]): number {
  if (points.length < 2) return 36;
  const zoom = map.getZoom();
  const first = map.project([points[0].lat, points[0].lng], zoom);
  let gap = Infinity;
  for (let i = 1; i < points.length; i++) {
    const d = first.distanceTo(map.project([points[i].lat, points[i].lng], zoom));
    if (d > 0 && d < gap) gap = d;
  }
  if (!Number.isFinite(gap)) return 36;
  return Math.max(DOT_MIN, Math.min(DOT_MAX, Math.floor(gap * 0.84)));
}

/**
 * The geo-grid map (Leaflet + OpenStreetMap tiles). Client only: LocationClient loads this file with next/dynamic and ssr: false.
 * One numbered dot per grid point, coloured as a heat map; a point where the shop is first gets a second ring.
 * The shop is the dark pin beside the middle dot. Leaflet's default image markers are not used.
 * padLeft keeps the grid clear of a card that floats over the left side of the map.
 */
export default function GridMap({ points, centerLat, centerLng, radiusKm, selectedId, onSelect, padLeft = 0, className }: {
  points: ScanPointDTO[];
  centerLat: number;
  centerLng: number;
  radiusKm: number;
  selectedId: number | null;
  onSelect: (id: number) => void;
  padLeft?: number;
  className?: string;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

  // Create the map once. React strict mode mounts twice, so the cleanup must remove it completely.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    // zoomSnap 0.25 lets fitBounds fill the box closely, so dots on a phone-width map spread out instead of touching.
    const map = L.map(host, { zoomControl: false, scrollWheelZoom: false, zoomSnap: 0.25 }).setView([centerLat, centerLng], 14);
    L.control.zoom({ position: "bottomright" }).addTo(map);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: "© OpenStreetMap contributors",
    }).addTo(map);
    layerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    // The box changes height between the narrow and the wide layout; Leaflet has to be told.
    const ro = new ResizeObserver(() => map.invalidateSize({ animate: false }));
    ro.observe(host);
    return () => {
      ro.disconnect();
      map.remove();
      mapRef.current = null;
      layerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the view is set by the effect below
  }, []);

  // Shop pin, radius circle and the fit. Every grid point lies inside the circle, so the circle alone sets the view.
  // Runs only when the centre, the radius or the layout changes, so a running scan's refreshes never reset the user's zoom or pan.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const circle = L.circle([centerLat, centerLng], {
      radius: radiusKm * 1000,
      color: "currentColor",
      className: "text-brand-blue",
      weight: 1,
      dashArray: "6 6",
      fillOpacity: 0.03,
      interactive: false,
    }).addTo(map);
    // The pin sits up and to the right of the middle dot, so the rank there stays readable.
    const pin = L.marker([centerLat, centerLng], {
      interactive: false,
      keyboard: false,
      zIndexOffset: 2000,
      icon: L.divIcon({
        className: "ls-shop-pin",
        html:
          '<div class="flex h-[22px] w-[22px] items-center justify-center rounded-full bg-brand-navy text-white shadow-md" style="border:2px solid #fff">' +
          '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
          '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/></svg></div>',
        iconSize: [22, 22],
        iconAnchor: [-3, 25],
      }),
    }).addTo(map);
    map.invalidateSize({ animate: false });
    map.fitBounds(circle.getBounds(), { paddingTopLeft: [EDGE + padLeft, EDGE], paddingBottomRight: [EDGE, EDGE], animate: false });
    return () => {
      circle.remove();
      pin.remove();
    };
  }, [centerLat, centerLng, radiusKm, padLeft]);

  // The numbered dots. Declared after the fit, so the size is measured at the fitted zoom.
  useEffect(() => {
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!map || !layer) return;
    layer.clearLayers();
    const size = dotSize(map, points);
    const font = size >= 36 ? "text-sm" : size >= 28 ? "text-xs" : "text-[10px]";
    for (const p of points) {
      const done = p.status === "DONE";
      const selected = p.id === selectedId;
      const cls = done ? rankDotCls(p.rank) : "border-2 border-dashed border-gray-500 bg-gray-200 text-gray-600";
      const label = done ? (p.rank == null ? "–" : p.rank > 99 ? "99+" : String(p.rank)) : "";
      const ringCls = selected
        ? "ring-4 ring-brand-blue scale-110"
        : done && p.rank === 1
          ? "outline outline-2 outline-emerald-700"
          : "";
      // The white edge is a fixed colour on purpose: the map tiles are light in both themes.
      const edge = done ? "border:2px solid rgba(255,255,255,.92);" : "";
      const marker = L.marker([p.lat, p.lng], {
        keyboard: false,
        icon: L.divIcon({
          className: "ls-dot",
          html: `<div style="width:${size}px;height:${size}px;${edge}" class="flex items-center justify-center rounded-full font-semibold tabular-nums shadow-md transition-transform ${font} ${cls} ${ringCls}">${label}</div>`,
          iconSize: [size, size],
          iconAnchor: [size / 2, size / 2],
        }),
        zIndexOffset: selected ? 1000 : 0,
      });
      marker.on("click", () => onSelectRef.current(p.id));
      marker.addTo(layer);
    }
  }, [points, selectedId, centerLat, centerLng, radiusKm, padLeft]);

  return <div ref={hostRef} className={cn("relative isolate z-0 h-[420px] w-full overflow-hidden rounded-3xl md:h-[500px]", className)} />;
}
