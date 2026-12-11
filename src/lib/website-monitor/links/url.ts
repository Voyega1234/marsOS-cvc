/** Website Monitor layer 2: URL normalisation, hashing and the rules for what is never crawled. Pure, no I/O. */
import { createHash } from "node:crypto";

export const MAX_URL_LENGTH = 2000;

/** A path ending in one of these is a file: it is status-checked when linked, never read as a page. */
const ASSET_EXT =
  /\.(jpe?g|png|gif|webp|avif|svg|ico|bmp|pdf|zip|rar|7z|gz|mp4|mov|avi|webm|mp3|wav|ogg|css|js|json|xml|txt|woff2?|ttf|eot|docx?|xlsx?|pptx?|csv)$/i;

export function hasAssetExtension(pathname: string): boolean {
  return ASSET_EXT.test(pathname);
}

/** md5 hex of an already normalised URL. */
export function urlHash(normalizedUrl: string): string {
  return createHash("md5").update(normalizedUrl).digest("hex");
}

/** Host without a leading "www.", lower case: "www.Example.com" and "example.com" are the same site. */
export function siteKey(host: string): string {
  return host.toLowerCase().replace(/^www\./, "");
}

export function isSameSite(url: string | URL, siteHost: string): boolean {
  try {
    const u = typeof url === "string" ? new URL(url) : url;
    return siteKey(u.hostname) === siteKey(siteHost);
  } catch {
    return false;
  }
}

const TRAP_PATH = /^\/(wp-admin|wp-json|feed|cart|checkout|my-account)(\/|$)/i;
const TRAP_ANYWHERE = /(^|\/)(xmlrpc\.php|wp-login\.php|feed)(\/|$)|\/feed\/?$/i;
const LOGOUT = /(^|[/_-])(log-?out|signout|sign-out)([/_.-]|$)/i;

/** Hosts and paths of "share this page" buttons: pointing at them says nothing about the site's own links. */
const SHARE_INTENTS: { host: RegExp; path?: RegExp }[] = [
  { host: /(^|\.)facebook\.com$/, path: /^\/(sharer|share|dialog\/share)/i },
  { host: /(^|\.)(twitter|x)\.com$/, path: /^\/(intent|share)/i },
  { host: /(^|\.)linkedin\.com$/, path: /^\/(sharearticle|sharing|shareArticle)/i },
  { host: /(^|\.)pinterest\.com$/, path: /^\/pin\/create/i },
  { host: /^api\.whatsapp\.com$/, path: /^\/send/i },
  { host: /^(wa\.me)$/ },
  { host: /^line\.me$/, path: /^\/r\/(msg|share)/i },
  { host: /^social-plugins\.line\.me$/ },
  { host: /^t\.me$/, path: /^\/share/i },
  { host: /^(www\.)?reddit\.com$/, path: /^\/submit/i },
  { host: /^(www\.)?tumblr\.com$/, path: /^\/(share|widgets\/share)/i },
];

/** True for URLs that are never queued and never checked: admin, login, feeds, carts, logout, share intents. */
export function shouldSkipUrl(u: URL): boolean {
  const path = u.pathname;
  if (TRAP_PATH.test(path) || TRAP_ANYWHERE.test(path)) return true;
  const q = u.searchParams;
  if (q.has("replytocom") || q.has("add-to-cart") || q.has("share")) return true;
  if (q.get("action")?.toLowerCase() === "logout") return true;
  if (LOGOUT.test(path)) return true;
  const host = u.hostname.toLowerCase();
  return SHARE_INTENTS.some((s) => s.host.test(host) && (!s.path || s.path.test(path)));
}

/**
 * The normalised form of `href` read against `base`: fragment dropped, host lower case (the URL parser does this),
 * http and https only. Null for anything else (mailto:, tel:, javascript:, data:, sms:, line:, ...), for a URL with
 * credentials and for a URL longer than 2000 characters. The query string is kept. Skip rules are separate (shouldSkipUrl).
 */
export function normalizeUrl(href: string, base: string): string | null {
  const raw = href.trim();
  if (!raw || raw.length > MAX_URL_LENGTH) return null;
  let u: URL;
  try {
    u = new URL(raw, base);
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  if (u.username || u.password) return null;
  u.hash = "";
  const out = u.toString();
  return out.length > MAX_URL_LENGTH ? null : out;
}

/** "/path?query" of a URL for display; the whole input when it does not parse. */
export function pathOf(url: string): string {
  try {
    const u = new URL(url);
    return `${u.pathname}${u.search}` || "/";
  } catch {
    return url;
  }
}
