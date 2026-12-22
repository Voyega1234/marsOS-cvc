/**
 * Seeding > Google Alerts: cleaning a term, the search text sent to Google, and the terms suggested from the project. Pure.
 */
import {
  MAX_ALERT_TERM_LENGTH,
  type AlertKind,
  type AlertSuggestion,
} from "./types";

const MAX_KEYWORD_SUGGESTIONS = 10;

/** One line, single spaces, cut to the longest allowed term. */
export function cleanTerm(v: unknown): string {
  if (typeof v !== "string") return "";
  return v.replace(/\s+/g, " ").trim().slice(0, MAX_ALERT_TERM_LENGTH).trim();
}

function fold(s: string): string {
  return s.normalize("NFC").toLowerCase();
}

/**
 * The domain of "example.com", "www.example.com" or "https://www.example.com/path"; null when the text is not a domain.
 * Spaces make it a phrase, not a domain.
 */
export function hostOfTerm(term: string): string | null {
  const t = String(term ?? "").trim();
  if (!t || /\s/.test(t)) return null;
  let u: URL;
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `https://${t}`);
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  const host = u.hostname.toLowerCase().replace(/\.$/, "").replace(/^www\./, "");
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host)) return null;
  const tld = host.slice(host.lastIndexOf(".") + 1);
  if (!/^[a-z]{2,}$/.test(tld) && !/^xn--[a-z0-9-]+$/.test(tld)) return null;
  return host;
}

/** The key two terms are compared by: a domain is its host, anything else is the folded text. */
export function termKeyOf(kind: AlertKind, term: string): string {
  if (kind === "url") return hostOfTerm(term) ?? fold(cleanTerm(term));
  return fold(cleanTerm(term));
}

/** The text sent to Google for a term. */
export function buildQuery(kind: AlertKind, term: string): string {
  const t = cleanTerm(term);
  if (kind === "brand") return `"${t.replace(/"/g, "")}"`;
  if (kind === "url") {
    const host = hostOfTerm(t) ?? t;
    return `"${host}" -site:${host}`;
  }
  return t;
}

export interface SuggestInput {
  brandName: string | null;
  brandAliases: string[];
  /** Newest first. */
  keywords: string[];
  linkUrls: string[];
}

/** Terms taken from the project's own data that are not watched yet. Nothing twice. */
export function suggestTerms(input: SuggestInput, existing: { kind: AlertKind; termKey: string }[]): AlertSuggestion[] {
  const seen = new Set(existing.map((e) => `${e.kind}:${e.termKey}`));
  const out: AlertSuggestion[] = [];
  const add = (kind: AlertKind, raw: string | null | undefined, from: string) => {
    const term = kind === "url" ? hostOfTerm(raw ?? "") ?? "" : cleanTerm(raw);
    if (!term) return;
    const key = `${kind}:${termKeyOf(kind, term)}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ term, kind, from });
  };

  add("brand", input.brandName, "ชื่อแบรนด์ของโปรเจกต์");
  for (const a of input.brandAliases) add("brand", a, "ชื่อเรียกอื่นของแบรนด์");

  let keywords = 0;
  for (const k of input.keywords) {
    if (keywords >= MAX_KEYWORD_SUGGESTIONS) break;
    const before = out.length;
    add("keyword", k, "Keyword ที่เคยค้นในโปรเจกต์");
    if (out.length > before) keywords++;
  }

  for (const u of input.linkUrls) add("url", u, "เว็บไซต์ของโปรเจกต์");
  return out;
}
