/** Website Monitor: turns pasted text into clean, safe monitor URLs. Pure. */
import net from "node:net";
import { isBlockedAddress } from "./check";

/** Splits on newlines, commas and whitespace; drops empty pieces. */
export function splitUrls(text: string): string[] {
  return text.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);
}

/**
 * One user-typed URL -> canonical URL string, or null when it is not acceptable:
 * http/https only, the host needs a dot (or be a public IP), blocked IP literals are rejected,
 * the host is lower-cased and the #hash is dropped.
 */
export function normalizeMonitorUrl(input: string): string | null {
  let raw = input.trim();
  if (!raw || raw.length > 2000) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) {
    // "mailto:x", "javascript:x" and similar are not URLs we accept; "host:8080/path" is.
    if (/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(raw)) return null;
    raw = `https://${raw}`;
  }
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  if (u.username || u.password) return null;
  const host = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!host) return null;
  if (net.isIP(host)) {
    if (isBlockedAddress(host)) return null;
  } else if (!host.includes(".") || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) {
    return null;
  }
  u.hash = "";
  return u.toString();
}
