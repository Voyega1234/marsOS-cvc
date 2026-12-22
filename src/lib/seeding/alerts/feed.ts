/**
 * Seeding > Google Alerts: reads a Google Alerts RSS (Atom) feed the team made in their own Google account. Free, no API.
 * Only links of the shape https://www.google.com/alerts/feeds/... are ever fetched, so a pasted link cannot make the server call another host.
 */
import { ALERT_FEED_PREFIX } from "./types";
import type { RawAlertRow } from "./sources";

const MAX_FEED_URL = 500;
const MAX_BYTES = 2 * 1024 * 1024;
const TIMEOUT_MS = 15_000;

export function isAlertFeedUrl(v: unknown): v is string {
  if (typeof v !== "string" || v.length > MAX_FEED_URL || !v.startsWith(ALERT_FEED_PREFIX)) return false;
  try {
    const u = new URL(v);
    return u.protocol === "https:" && u.hostname === "www.google.com" && !u.username && !u.password;
  } catch {
    return false;
  }
}

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", hellip: "…", ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”" };

/** One pass of entity decoding: &amp; &lt; &#39; &#x27; and the usual named ones. Unknown entities stay as they are. */
function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, body: string) => {
    if (body[0] === "#") {
      const code = body[1].toLowerCase() === "x" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return all;
      try {
        return String.fromCodePoint(code);
      } catch {
        return all;
      }
    }
    return NAMED[body.toLowerCase()] ?? all;
  });
}

function unCdata(s: string): string {
  const m = s.match(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/);
  return m ? m[1] : decodeEntities(s);
}

/** The text of an element whose content is HTML inside XML: decode the XML, drop the tags, decode the HTML entities. */
function htmlText(raw: string | null): string {
  if (!raw) return "";
  const html = unCdata(raw);
  const noTags = html.replace(/<[^>]*>/g, " ");
  return decodeEntities(noTags).replace(/\s+/g, " ").trim();
}

function tagContent(xml: string, tag: string): string | null {
  const m = xml.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "i"));
  return m ? m[1] : null;
}

/** The page a Google Alerts link points to: the url parameter of the google.com/url redirect, or the link itself. */
function realUrl(href: string): string | null {
  const link = decodeEntities(href).trim();
  try {
    const u = new URL(link);
    if (/^(www\.)?google\.[a-z.]+$/i.test(u.hostname) && u.pathname === "/url") {
      const target = u.searchParams.get("url") ?? u.searchParams.get("q");
      if (target && /^https?:\/\//i.test(target)) return target;
      return null;
    }
    return /^https?:$/.test(u.protocol) ? link : null;
  } catch {
    return null;
  }
}

export function parseAlertFeed(xml: string): { title: string | null; rows: RawAlertRow[] } {
  if (typeof xml !== "string" || !/<feed[\s>]/i.test(xml)) throw new Error("ไฟล์ที่ได้ไม่ใช่ Google Alerts RSS");
  const firstEntry = xml.search(/<entry[\s>]/i);
  const head = firstEntry < 0 ? xml : xml.slice(0, firstEntry);
  const rawTitle = htmlText(tagContent(head, "title"));
  const title = rawTitle.replace(/^Google Alert\s*-\s*/i, "").trim() || null;

  const rows: RawAlertRow[] = [];
  for (const m of Array.from(xml.matchAll(/<entry[\s>][\s\S]*?<\/entry>/gi))) {
    const entry = m[0];
    const href = entry.match(/<link\b[^>]*?\bhref\s*=\s*"([^"]*)"/i)?.[1] ?? entry.match(/<link\b[^>]*?\bhref\s*=\s*'([^']*)'/i)?.[1];
    const url = href ? realUrl(href) : null;
    const entryTitle = htmlText(tagContent(entry, "title"));
    if (!url || !entryTitle) continue;
    const published = tagContent(entry, "published") ?? tagContent(entry, "updated");
    const at = published ? new Date(decodeEntities(published).trim()) : null;
    const snippet = htmlText(tagContent(entry, "content"));
    rows.push({
      url,
      title: entryTitle,
      snippet: snippet || null,
      publishedAt: at && !Number.isNaN(at.getTime()) ? at : null,
      source: "rss",
    });
  }
  return { title, rows };
}

export type AlertFeedResult = { ok: true; title: string | null; rows: RawAlertRow[] } | { ok: false; error: string };

/** Reads at most MAX_BYTES of the body. */
async function readLimited(res: Response): Promise<string> {
  if (!res.body) return (await res.text()).slice(0, MAX_BYTES);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done || !value) break;
    chunks.push(value);
    size += value.byteLength;
    if (size >= MAX_BYTES) {
      await reader.cancel().catch(() => {});
      break;
    }
  }
  return new TextDecoder("utf-8").decode(Buffer.concat(chunks.map((c) => Buffer.from(c))).subarray(0, MAX_BYTES));
}

/** Never throws. */
export async function fetchAlertFeed(url: string): Promise<AlertFeedResult> {
  if (!isAlertFeedUrl(url)) return { ok: false, error: "ลิงก์ Google Alerts RSS ไม่ถูกต้อง (ต้องขึ้นต้นด้วย https://www.google.com/alerts/feeds/)" };
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      redirect: "manual",
      signal: ctl.signal,
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; MarsOS/1.0)",
        Accept: "application/atom+xml, application/xml;q=0.9, text/xml;q=0.8",
      },
    });
    if (res.status !== 200) return { ok: false, error: `อ่าน Google Alerts RSS ไม่ได้ (HTTP ${res.status})` };
    const parsed = parseAlertFeed(await readLimited(res));
    return { ok: true, title: parsed.title, rows: parsed.rows };
  } catch (e) {
    if ((e as { name?: string } | null)?.name === "AbortError") return { ok: false, error: "Google Alerts RSS ใช้เวลานานเกินไป" };
    return { ok: false, error: e instanceof Error && /Google Alerts RSS/.test(e.message) ? e.message : "อ่าน Google Alerts RSS ไม่สำเร็จ" };
  } finally {
    clearTimeout(timer);
  }
}
