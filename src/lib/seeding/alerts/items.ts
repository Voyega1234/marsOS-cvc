/**
 * Seeding > Google Alerts: turns what a source returned into the rows kept for a project. Pure.
 * One page is one row per project, however many terms or sources find it.
 */
import { classifyUrl } from "../classify";
import { namesIn, type MentionTarget } from "../mentions";
import { hostOfTerm } from "./query";
import type { RawAlertRow } from "./sources";
import type { AlertKind, AlertSource } from "./types";

const MAX_TITLE = 300;
const MAX_SNIPPET = 500;
const DROPPED_PARAM = /^(utm_|fbclid$|gclid$|igshid$)/i;

export interface NewAlertItem {
  urlKey: string;
  url: string;
  title: string;
  snippet: string | null;
  domain: string;
  source: AlertSource;
  platform: string;
  publishedAt: Date | null;
  brandHit: boolean;
  names: string[];
}

function parse(url: string): URL | null {
  try {
    const u = new URL(String(url ?? "").trim());
    return u.protocol === "http:" || u.protocol === "https:" ? u : null;
  } catch {
    return null;
  }
}

/** The host without "www.", or null when the text is not an http(s) address. */
export function domainOf(url: string): string | null {
  const u = parse(url);
  if (!u) return null;
  const host = u.hostname.toLowerCase().replace(/\.$/, "").replace(/^www\./, "");
  return host || null;
}

/**
 * The key two addresses of the same page share: no scheme, no "www.", no hash, no tracking parameters, the other
 * parameters sorted, no trailing slash.
 */
export function urlKeyOf(url: string): string | null {
  const u = parse(url);
  if (!u) return null;
  const host = u.host.toLowerCase().replace(/\.$/, "").replace(/^www\./, "");
  if (!host) return null;
  const path = u.pathname.replace(/\/+$/, "");
  const params: string[] = [];
  u.searchParams.forEach((v, k) => {
    if (!DROPPED_PARAM.test(k)) params.push(v === "" ? encodeURIComponent(k) : `${encodeURIComponent(k)}=${encodeURIComponent(v)}`);
  });
  params.sort();
  return host + path + (params.length ? "?" + params.join("&") : "");
}

export interface ItemContext {
  kind: AlertKind;
  term: string;
  targets: MentionTarget[];
}

export function toItems(rows: RawAlertRow[], ctx: ItemContext): NewAlertItem[] {
  const ownHost = ctx.kind === "url" ? hostOfTerm(ctx.term) : null;
  const ownNames = new Set(ctx.targets.filter((t) => t.own).map((t) => t.name));
  const seen = new Set<string>();
  const out: NewAlertItem[] = [];
  for (const r of rows) {
    const urlKey = urlKeyOf(r.url);
    const domain = domainOf(r.url);
    if (!urlKey || !domain || seen.has(urlKey)) continue;
    if (ownHost && (domain === ownHost || domain.endsWith("." + ownHost))) continue;
    seen.add(urlKey);
    const title = r.title.slice(0, MAX_TITLE);
    const snippet = r.snippet ? r.snippet.slice(0, MAX_SNIPPET) : null;
    const names = namesIn(`${r.title} ${r.snippet ?? ""}`, ctx.targets);
    out.push({
      urlKey,
      url: r.url,
      title,
      snippet,
      domain,
      source: r.source,
      platform: classifyUrl(r.url)?.platform ?? "web",
      publishedAt: r.publishedAt,
      brandHit: names.some((n) => ownNames.has(n)),
      names,
    });
  }
  return out;
}
