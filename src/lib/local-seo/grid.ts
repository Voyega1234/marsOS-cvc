/**
 * Geo-grid: a size × size lattice over a square of side 2 × radius, cut to the circle of that radius.
 * Row 0 is the northern edge, column 0 the western edge. Pure.
 */

export interface GridPoint {
  idx: number;
  row: number;
  col: number;
  lat: number;
  lng: number;
}

// Same sphere as distanceKm below, so a point placed at the radius measures as the radius.
const EARTH_RADIUS_KM = 6371;
const KM_PER_DEG_LAT = (EARTH_RADIUS_KM * Math.PI) / 180;
const KM_PER_DEG_LNG_EQUATOR = KM_PER_DEG_LAT;

export function buildGrid(centerLat: number, centerLng: number, radiusKm: number, size: number): GridPoint[] {
  if (!Number.isFinite(centerLat) || !Number.isFinite(centerLng)) return [];
  const n = Math.max(1, Math.floor(size));
  if (n === 1) return [{ idx: 0, row: 0, col: 0, lat: round6(centerLat), lng: round6(centerLng) }];
  const k = (n - 1) / 2;
  const stepKm = (2 * radiusKm) / (n - 1);
  const kmPerDegLng = KM_PER_DEG_LNG_EQUATOR * Math.cos((centerLat * Math.PI) / 180);
  const out: GridPoint[] = [];
  for (let row = 0; row < n; row++) {
    for (let col = 0; col < n; col++) {
      const dy = k - row; // north positive
      const dx = col - k; // east positive
      if (dx * dx + dy * dy > k * k + 1e-9) continue;
      out.push({
        idx: out.length,
        row,
        col,
        lat: round6(centerLat + (dy * stepKm) / KM_PER_DEG_LAT),
        lng: round6(centerLng + (dx * stepKm) / kmPerDegLng),
      });
    }
  }
  return out;
}

/** Great-circle distance in km. */
export function distanceKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const rad = Math.PI / 180;
  const dLat = (bLat - aLat) * rad;
  const dLng = (bLng - aLng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLng / 2) ** 2;
  return EARTH_RADIUS_KM * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

function round6(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}
