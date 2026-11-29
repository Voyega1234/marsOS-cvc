import type { JsonObject } from "./types";

export function isRecord(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function hasOwn(obj: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

/** At most 4 fraction digits (V-023). */
export function hasMax4Decimals(n: number): boolean {
  return Number(n.toFixed(4)) === n;
}
