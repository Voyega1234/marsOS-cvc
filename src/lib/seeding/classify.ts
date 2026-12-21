/**
 * Seeding: turns a Google result URL into a platform, a kind and a stable post key. Pure; server-only (node:crypto).
 *
 * Hosts are matched on the parsed hostname with an exact or dot-suffix rule, never with `includes`,
 * so `pantip.com.evil.com` is an ordinary website.
 */
import { createHash } from "node:crypto";
import type { Platform, PostKind, SerpHit } from "./types";
import type { RawOrganic } from "./serp";

export interface Classified {
  platform: Platform;
  kind: PostKind;
  answerable: boolean;
  postKey: string;
  domain: string;
}

const MAX_KEY = 500;
const MAX_TITLE = 500;
const MAX_DESCRIPTION = 1000;
const MAX_URL = 2000;

interface Site {
  base: string;
  platform: Platform;
  /** Host used inside keys, so twitter.com and x.com give the same key. */
  canonical: string;
}

const SITES: Site[] = [
  { base: "pantip.com", platform: "pantip", canonical: "pantip.com" },
  { base: "facebook.com", platform: "facebook", canonical: "facebook.com" },
  { base: "fb.com", platform: "facebook", canonical: "facebook.com" },
  { base: "fb.watch", platform: "facebook", canonical: "fb.watch" },
  { base: "tiktok.com", platform: "tiktok", canonical: "tiktok.com" },
  { base: "youtube.com", platform: "youtube", canonical: "youtube.com" },
  { base: "youtu.be", platform: "youtube", canonical: "youtube.com" },
  { base: "lemon8-app.com", platform: "lemon8", canonical: "lemon8-app.com" },
  { base: "reddit.com", platform: "reddit", canonical: "reddit.com" },
  { base: "redd.it", platform: "reddit", canonical: "reddit.com" },
  { base: "instagram.com", platform: "instagram", canonical: "instagram.com" },
  { base: "x.com", platform: "x", canonical: "x.com" },
  { base: "twitter.com", platform: "x", canonical: "x.com" },
  { base: "threads.net", platform: "threads", canonical: "threads.net" },
  { base: "threads.com", platform: "threads", canonical: "threads.net" },
];

const TRACKING_PARAM = /^(utm_|fbclid$|gclid$|srsltid$)/i;
const DIGITS = /^\d+$/;

function findSite(host: string): Site | null {
  for (const s of SITES) if (host === s.base || host.endsWith("." + s.base)) return s;
  return null;
}

function decode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

function limitKey(key: string): string {
  if (key.length <= MAX_KEY) return key;
  return key.slice(0, 440) + "#" + createHash("sha1").update(key).digest("hex");
}

function webQuery(u: URL): string {
  const kept: string[] = [];
  u.searchParams.forEach((v, k) => {
    if (!TRACKING_PARAM.test(k)) kept.push(v === "" ? encodeURIComponent(k) : `${encodeURIComponent(k)}=${encodeURIComponent(v)}`);
  });
  return kept.length ? "?" + kept.join("&") : "";
}

/** Returns the post id of a social URL, or null when the path is not a known post shape. */
function postIdOf(site: Site, host: string, s: string[], q: URLSearchParams): string | null {
  const first = host.split(".")[0];
  switch (site.platform) {
    case "pantip":
      return s[0] === "topic" && s[1] && DIGITS.test(s[1]) ? s[1] : null;

    case "facebook": {
      if (site.base === "fb.watch") return s[0] ? "watch/" + s[0].toLowerCase() : null;
      const numericOrPath = (id: string | undefined | null, path: string): string => (id && DIGITS.test(id) ? id : path.toLowerCase());
      const last = s[s.length - 1] ?? "";
      const lowPath = s.join("/").toLowerCase();
      const head = s[0];
      if (head === "reel" && s[1]) return numericOrPath(s[1], lowPath);
      if (head === "watch") {
        const v = q.get("v");
        return v ? numericOrPath(v, "watch?v=" + v) : null;
      }
      if (head === "photo" || head === "photo.php") {
        const v = q.get("fbid");
        return v ? numericOrPath(v, "photo?fbid=" + v) : null;
      }
      if (head === "permalink.php" || head === "story.php") {
        const v = q.get("story_fbid");
        return v ? numericOrPath(v, "story?story_fbid=" + v) : null;
      }
      if (head === "share") return ["p", "v", "r"].includes(s[1]) && s[2] ? lowPath : null;
      if (head === "groups") {
        if (s[1] && (s[2] === "posts" || s[2] === "permalink") && s[3]) return numericOrPath(s[3], lowPath);
        return null;
      }
      if (!head || ["public", "hashtag", "events", "pages", "people", "search", "marketplace", "stories"].includes(head)) return null;
      if (s[1] === "posts" && s[2]) return numericOrPath(s[2], lowPath);
      if (s[1] === "reel" && s[2]) return numericOrPath(s[2], lowPath);
      if ((s[1] === "videos" || s[1] === "photos") && s.length >= 3) return numericOrPath(last, lowPath);
      return null;
    }

    case "tiktok":
      if ((first === "vt" || first === "vm") && s[0]) return "short/" + s[0];
      if (s[0] === "t" && s[1]) return "short/" + s[1];
      if (s[0]?.startsWith("@") && (s[1] === "video" || s[1] === "photo") && s[2] && DIGITS.test(s[2])) return s[2];
      return null;

    case "youtube":
      if (site.base === "youtu.be") return s[0] ?? null;
      if (s[0] === "watch") return q.get("v") || null;
      if ((s[0] === "shorts" || s[0] === "live") && s[1]) return s[1];
      return null;

    case "lemon8": {
      if (!s[0] || ["experience", "topic", "discover"].includes(s[0])) return null;
      return s.length >= 2 && DIGITS.test(s[1]) ? s[1] : null;
    }

    case "reddit": {
      if (site.base === "redd.it") return s[0] ?? null;
      if ((s[0] === "r" || s[0] === "user" || s[0] === "u") && s[2] === "comments" && s[3]) return s[3];
      if (s[0] === "r" && s[2] === "s" && s[3]) return s[3];
      if (s[0] === "comments" && s[1]) return s[1];
      return null;
    }

    case "instagram": {
      const i = ["p", "reel", "reels", "tv"].includes(s[0]) ? 0 : ["p", "reel", "reels", "tv"].includes(s[1]) ? 1 : -1;
      if (i < 0) return null;
      const code = s[i + 1];
      return code && code !== "audio" ? code : null;
    }

    case "x":
      return s[1] === "status" && s[2] && DIGITS.test(s[2]) ? s[2] : null;

    case "threads":
      return s[0]?.startsWith("@") && s[1] === "post" && s[2] ? s[2] : null;

    default:
      return null;
  }
}

/** A Google redirect whose real address was not resolved. It says nothing about the page behind it. */
export function isGoogleGoto(raw: string): boolean {
  try {
    const u = new URL(String(raw ?? "").trim());
    return /^(www\.)?google\.[a-z.]+$/.test(u.hostname.toLowerCase()) && u.pathname === "/goto";
  } catch {
    return false;
  }
}

/** Null when the text is not an http(s) URL. */
export function classifyUrl(raw: string): Classified | null {
  let u: URL;
  try {
    u = new URL(String(raw ?? "").trim());
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  if (!host) return null;
  const domain = host.replace(/^www\./, "");
  const segments = u.pathname.split("/").filter(Boolean).map(decode);
  const path = segments.length ? "/" + segments.join("/") : "";

  const site = findSite(host);
  if (!site) {
    return { platform: "web", kind: "web", answerable: false, postKey: limitKey("web:" + domain + path + webQuery(u)), domain };
  }

  const id = postIdOf(site, host, segments, u.searchParams);
  if (id !== null) {
    return { platform: site.platform, kind: "post", answerable: true, postKey: limitKey(`${site.platform}:${id}`), domain };
  }
  return {
    platform: site.platform,
    kind: "collection",
    answerable: false,
    postKey: limitKey(`${site.platform}:${site.canonical}${path}`),
    domain,
  };
}

const NUM = String.raw`(\d[\d,]*(?:\.\d+)?)\s*([kKmM])?\s*\+?`;
const COMMENT_PATTERNS: RegExp[] = [
  new RegExp(String.raw`(?<![\w.,])${NUM}\s*(?:comments?|answers?|ความคิดเห็น|คำตอบ)`, "i"),
  new RegExp(String.raw`ความคิดเห็น(?:กว่า)?\s*${NUM}\s*รายการ`, "i"),
];

function toCount(num: string, unit: string | undefined): number | null {
  const n = Number(num.replace(/,/g, ""));
  if (!Number.isFinite(n)) return null;
  const mult = unit ? (unit.toLowerCase() === "k" ? 1_000 : 1_000_000) : 1;
  return Math.round(n * mult);
}

/** Comment count Google prints in a result ("20+ comments", "15 ความคิดเห็น"). The first text with a count wins. */
export function commentHintOf(...texts: (string | null | undefined)[]): number | null {
  for (const t of texts) {
    if (!t) continue;
    let best: { at: number; value: number } | null = null;
    for (const re of COMMENT_PATTERNS) {
      const m = re.exec(t);
      if (!m) continue;
      const value = toCount(m[1], m[2]);
      if (value !== null && (!best || m.index < best.at)) best = { at: m.index, value };
    }
    if (best) return best.value;
  }
  return null;
}

function rankOf(item: RawOrganic, index: number): number {
  for (const v of [item.rank_group, item.rank_absolute, index + 1]) {
    if (typeof v === "number" && Number.isFinite(v) && v > 0) return Math.round(v);
  }
  return index + 1;
}

/** One hit per post (the best rank wins), in input order. Rows without a valid URL and unresolved Google redirects are skipped. */
export function buildHits(items: RawOrganic[]): SerpHit[] {
  const out: SerpHit[] = [];
  const byKey = new Map<string, SerpHit>();
  (items ?? []).forEach((item, index) => {
    const url = typeof item?.url === "string" ? item.url.trim() : "";
    if (!url || isGoogleGoto(url)) return;
    const c = classifyUrl(url);
    if (!c) return;
    const title = (item.title ?? "").trim() || url;
    const description = (item.description ?? "").trim();
    const hit: SerpHit = {
      rank: rankOf(item, index),
      url: url.slice(0, MAX_URL),
      postKey: c.postKey,
      platform: c.platform,
      kind: c.kind,
      answerable: c.answerable,
      title: title.slice(0, MAX_TITLE),
      description: description ? description.slice(0, MAX_DESCRIPTION) : null,
      domain: c.domain,
      commentHint: commentHintOf(item.breadcrumb, item.description, item.title),
    };
    const seen = byKey.get(c.postKey);
    if (!seen) {
      byKey.set(c.postKey, hit);
      out.push(hit);
    } else if (hit.rank < seen.rank) {
      const hint = hit.commentHint ?? seen.commentHint;
      Object.assign(seen, hit, { commentHint: hint });
    } else if (seen.commentHint === null && hit.commentHint !== null) {
      seen.commentHint = hit.commentHint;
    }
  });
  return out;
}
