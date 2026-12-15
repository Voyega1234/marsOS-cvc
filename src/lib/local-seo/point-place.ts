/**
 * Where a grid point is: its distance and compass direction from the shop, and a place name built
 * from an OpenStreetMap (Nominatim) reverse-geocode answer. Pure.
 */
import { distanceKm } from "./grid";

const DIRECTIONS = [
  "เหนือ",
  "ตะวันออกเฉียงเหนือ",
  "ตะวันออก",
  "ตะวันออกเฉียงใต้",
  "ใต้",
  "ตะวันตกเฉียงใต้",
  "ตะวันตก",
  "ตะวันตกเฉียงเหนือ",
] as const;

/** Closer than this, the point is the shop itself (the centre point of an odd-sized grid). */
const AT_SHOP_KM = 0.03;

export interface PointOffset {
  km: number;
  /** null = the point is at the shop. */
  direction: string | null;
}

export function pointOffset(centerLat: number, centerLng: number, lat: number, lng: number): PointOffset | null {
  if (![centerLat, centerLng, lat, lng].every(Number.isFinite)) return null;
  const km = distanceKm(centerLat, centerLng, lat, lng);
  if (km < AT_SHOP_KM) return { km: 0, direction: null };
  const rad = Math.PI / 180;
  const north = lat - centerLat;
  const east = (lng - centerLng) * Math.cos(centerLat * rad);
  const deg = (Math.atan2(east, north) / rad + 360) % 360; // 0 = north, clockwise
  return { km, direction: DIRECTIONS[Math.round(deg / 45) % 8] };
}

/** Metres to the nearest 10 below 1 km, km with one decimal from there. */
export function formatDistance(km: number): string {
  const metres = Math.round(km * 100) * 10;
  return metres < 1000 ? `${metres} ม.` : `${km.toFixed(1)} กม.`;
}

export function offsetText(offset: PointOffset): string {
  if (offset.direction == null) return "ตรงตำแหน่งร้าน";
  return `ห่างจากร้าน ${formatDistance(offset.km)} ทางทิศ${offset.direction}`;
}

// Nominatim names the same level differently from place to place, so each level takes the first key it has.
const ADDRESS_LEVELS: string[][] = [
  ["road", "pedestrian", "footway", "path", "residential"],
  ["quarter", "neighbourhood", "village", "hamlet"],
  ["suburb", "city_district", "town", "municipality", "county", "district"],
  ["city", "state", "province"],
];

/** Street, sub-district, district, province from a Nominatim `address` object; null when it has none of them. */
export function placeNameFromAddress(address: unknown): string | null {
  if (!address || typeof address !== "object") return null;
  const a = address as Record<string, unknown>;
  const parts: string[] = [];
  for (const keys of ADDRESS_LEVELS) {
    for (const key of keys) {
      const value = a[key];
      if (typeof value !== "string") continue;
      const text = value.trim();
      if (!text) continue;
      if (!parts.includes(text)) parts.push(text);
      break;
    }
  }
  return parts.length > 0 ? parts.join(", ") : null;
}

export function coordinateText(lat: number, lng: number): string {
  return `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
}

export function googleMapsUrl(lat: number, lng: number): string {
  return `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
}

export function reverseGeocodeUrl(lat: number, lng: number): string {
  return `https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1&zoom=16&accept-language=th&lat=${lat}&lon=${lng}`;
}
