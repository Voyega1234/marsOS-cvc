/**
 * Website Monitor: domain registration expiry, read from the public RDAP service (no key, no cost).
 * rdap.org redirects to the registry that owns the TLD; the answer carries an "expiration" event.
 * There is no WHOIS fallback: a TLD without RDAP is reported as "Not found in RDAP".
 */
import { isIP } from "node:net";

const RDAP_BASE = "https://rdap.org/domain/";
const REQUEST_TIMEOUT_MS = 8_000;
const MAX_BODY_BYTES = 1_000_000;
/** rdap.org answers 403 to a request without a named client (the default of the Node runtime). */
const USER_AGENT = "website-monitor/1.0";
const LABEL = /^[a-z0-9-]{1,63}$/;

export type DomainLookup =
  | { ok: true; domain: string; expiresAt: Date | null; registrar: string | null }
  | { ok: false; error: string };

/**
 * Names to ask RDAP about, longest first: "shop.example.co.th" gives
 * ["shop.example.co.th", "example.co.th", "co.th"]. The registry answers 404 for a name that is not
 * a registered domain, so the first hit is the registrable one and no public-suffix list is needed.
 * An IP address or a single-label host has no domain and gives [].
 */
export function domainCandidates(url: string): string[] {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return [];
  }
  host = host.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!host || isIP(host)) return [];
  if (host.startsWith("www.")) host = host.slice(4);
  let labels = host.split(".");
  if (labels.length < 2 || labels.some((l) => !LABEL.test(l))) return [];
  if (labels.length > 4) labels = labels.slice(-4);
  const out: string[] = [];
  for (let i = 0; labels.length - i >= 2; i++) out.push(labels.slice(i).join("."));
  return out;
}

/** Reads the expiry date and the registrar name out of an RDAP domain answer. */
export function parseRdap(json: unknown): { expiresAt: Date | null; registrar: string | null } {
  const root = (json && typeof json === "object" ? json : {}) as { events?: unknown; entities?: unknown };
  let expiresAt: Date | null = null;
  if (Array.isArray(root.events)) {
    for (const e of root.events as { eventAction?: unknown; eventDate?: unknown }[]) {
      if (e && e.eventAction === "expiration" && typeof e.eventDate === "string") {
        const d = new Date(e.eventDate);
        if (!Number.isNaN(d.getTime())) {
          expiresAt = d;
          break;
        }
      }
    }
  }
  let registrar: string | null = null;
  if (Array.isArray(root.entities)) {
    for (const ent of root.entities as { roles?: unknown; vcardArray?: unknown }[]) {
      if (!ent || !Array.isArray(ent.roles) || !ent.roles.includes("registrar")) continue;
      const props = Array.isArray(ent.vcardArray) ? (ent.vcardArray as unknown[])[1] : null;
      if (!Array.isArray(props)) continue;
      const fn = (props as unknown[]).find((p) => Array.isArray(p) && p[0] === "fn") as unknown[] | undefined;
      if (fn && typeof fn[3] === "string" && fn[3].trim()) {
        registrar = fn[3].trim().slice(0, 200);
        break;
      }
    }
  }
  return { expiresAt, registrar };
}

/** Whole days until the date; negative once it has passed. */
export function daysLeft(expiresAt: Date, now: Date): number {
  return Math.floor((expiresAt.getTime() - now.getTime()) / 86400000);
}

/** Alert stage for a number of days left: 7, 14, 30, or null when further away. Expired counts as 7. */
export function expiryStage(days: number): number | null {
  return days <= 7 ? 7 : days <= 14 ? 14 : days <= 30 ? 30 : null;
}

/** One alert per stage: alert when a stage is entered for the first time or a tighter one is reached. */
export function shouldAlert(stage: number | null, prevStage: number | null): boolean {
  return stage !== null && (prevStage === null || stage < prevStage);
}

async function readCapped(res: Response): Promise<string | null> {
  const reader = res.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * Looks up the registration of the site's domain. Never throws.
 * `deadlineMs` is an absolute time (Date.now() scale) after which no new request starts.
 */
export async function lookupDomain(url: string, deadlineMs: number): Promise<DomainLookup> {
  const candidates = domainCandidates(url);
  if (candidates.length === 0) return { ok: false, error: "No registrable domain (IP address or local name)" };
  let lastError = "Not found in RDAP";
  for (const name of candidates) {
    const budget = Math.min(REQUEST_TIMEOUT_MS, deadlineMs - Date.now());
    if (budget < 500) return { ok: false, error: "Lookup timed out" };
    try {
      const res = await fetch(RDAP_BASE + encodeURIComponent(name), {
        headers: { Accept: "application/rdap+json", "User-Agent": USER_AGENT },
        redirect: "follow",
        cache: "no-store",
        signal: AbortSignal.timeout(budget),
      });
      if (res.status === 404) {
        await res.body?.cancel().catch(() => {});
        lastError = "Not found in RDAP";
        continue;
      }
      if (!res.ok) {
        await res.body?.cancel().catch(() => {});
        lastError = `RDAP answered HTTP ${res.status}`;
        continue;
      }
      const text = await readCapped(res);
      if (text === null) {
        lastError = "RDAP answer too large";
        continue;
      }
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        lastError = "RDAP answer is not JSON";
        continue;
      }
      const parsed = parseRdap(json);
      return { ok: true, domain: name, expiresAt: parsed.expiresAt, registrar: parsed.registrar };
    } catch (e) {
      const nameOf = (e as { name?: string } | null)?.name;
      lastError = nameOf === "TimeoutError" || nameOf === "AbortError" ? "Lookup timed out" : "RDAP lookup failed";
    }
  }
  return { ok: false, error: lastError };
}
