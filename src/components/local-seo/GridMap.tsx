"use client";

import { useEffect, useRef } from "react";
import * as L from "leaflet";
import "leaflet/dist/leaflet.css";
import { rankBand } from "@/lib/local-seo/config";
import type { ScanPointDTO } from "@/lib/local-seo/types";
import { RANK_DOT } from "./shared";

/**
 * The geo-grid map (Leaflet + OpenStreetMap tiles). Client only: LocationClient loads this file with next/dynamic and ssr: false.
 * One numbered dot per grid point; the shop is the navy ring in the middle. Leaflet's default image markers are not used.
 */
export default function GridMap({ points, centerLat, centerLng, radiusKm, selectedId, onSelect }: {
  points: ScanPointDTO[];
  centerLat: number;
  centerLng: number;
  radiusKm: number;
  selectedId: number | null;
  onSelect: (id: number) => void;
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
    const map = L.map(host, { zoomControl: true, scrollWheelZoom: false, zoomSnap: 0.25 }).setView([centerLat, centerLng], 14);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: "© OpenStreetMap contributors",
    }).addTo(map);
    layerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
      layerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the view is set by the effect below
  }, []);

  // Shop ring, radius circle and the fit. Every grid point lies inside the circle, so the circle alone sets the view.
  // Runs only when the centre or radius changes, so a running scan's refreshes never reset the user's zoom or pan.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const circle = L.circle([centerLat, centerLng], {
      radius: radiusKm * 1000,
      color: "currentColor",
      className: "text-brand-blue",
      weight: 1.5,
      dashArray: "6 6",
      fillOpacity: 0.04,
      interactive: false,
    }).addTo(map);
    const ring = L.marker([centerLat, centerLng], {
      interactive: false,
      keyboard: false,
      zIndexOffset: 500,
      icon: L.divIcon({
        className: "ls-shop-ring",
        html: '<div class="h-11 w-11 rounded-full border-[3px] border-brand-navy dark:border-white"></div>',
        iconSize: [44, 44],
        iconAnchor: [22, 22],
      }),
    }).addTo(map);
    map.fitBounds(circle.getBounds(), { padding: [24, 24] });
    return () => {
      circle.remove();
      ring.remove();
    };
  }, [centerLat, centerLng, radiusKm]);

  // The numbered dots.
  useEffect(() => {
    const layer = layerRef.current;
    if (!layer) return;
    layer.clearLayers();
    for (const p of points) {
      const done = p.status === "DONE";
      const selected = p.id === selectedId;
      const cls = done
        ? RANK_DOT[rankBand(p.rank)]
        : "border-2 border-dashed border-gray-500 bg-gray-200 text-gray-600";
      const label = done ? (p.rank == null ? "–" : p.rank > 99 ? "99+" : String(p.rank)) : "";
      const ringCls = selected ? "ring-4 ring-brand-blue/60 scale-110" : "shadow";
      const marker = L.marker([p.lat, p.lng], {
        keyboard: false,
        icon: L.divIcon({
          className: "ls-dot",
          html: `<div class="flex h-7 w-7 items-center justify-center rounded-full text-[11px] font-semibold ${cls} ${ringCls}">${label}</div>`,
          iconSize: [28, 28],
          iconAnchor: [14, 14],
        }),
        zIndexOffset: selected ? 1000 : 0,
      });
      marker.on("click", () => onSelectRef.current(p.id));
      marker.addTo(layer);
    }
  }, [points, selectedId]);

  return <div ref={hostRef} className="relative isolate z-0 h-[420px] w-full overflow-hidden rounded-2xl md:h-[500px]" />;
}
