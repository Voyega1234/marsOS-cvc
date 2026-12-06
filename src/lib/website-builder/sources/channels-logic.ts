/** Cleaning of the contact and media links an owner types in. Pure: no server imports. */
import { CHANNEL_LIMITS, EMPTY_CHANNELS, type ChannelLinks } from "./types";
import { youtubeId } from "../tree/video";

// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u001f\u007f-\u009f]/g;

const clean = (v: unknown): string => (typeof v === "string" ? v.replace(CONTROL_RE, "").replace(/[<>]/g, "").trim() : "");

function toList(v: unknown): unknown[] {
  if (Array.isArray(v)) return v;
  if (typeof v === "string" && v.trim()) return [v];
  return [];
}

/** Adds https:// when missing and accepts only http and https URLs within the length cap. */
function cleanUrl(raw: unknown): URL | null {
  const s = clean(raw);
  if (!s || s.length > CHANNEL_LIMITS.urlChars) return null;
  const withScheme = /^[A-Za-z][A-Za-z0-9+.-]*:/.test(s) && !/^[^/]*:\d+(\/|$)/.test(s) ? s : `https://${s.replace(/^\/\//, "")}`;
  try {
    const u = new URL(withScheme);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    if (!u.hostname.includes(".")) return null;
    return u;
  } catch {
    return null;
  }
}

const hostIs = (u: URL, domains: string[]): boolean => {
  const h = u.hostname.toLowerCase();
  return domains.some((d) => h === d || h.endsWith(`.${d}`));
};

function urlField(raw: unknown, domains: string[] | null, label: string, problems: string[]): string {
  if (clean(raw) === "") return "";
  const u = cleanUrl(raw);
  if (!u || (domains && !hostIs(u, domains))) {
    problems.push(`ลิงก์ ${label} ไม่ถูกต้อง`);
    return "";
  }
  return u.toString();
}

export function normalizeChannels(input: unknown): { value: ChannelLinks; problems: string[] } {
  const value: ChannelLinks = { ...EMPTY_CHANNELS, youtube: [], phones: [], emails: [] };
  const problems: string[] = [];
  if (!input || typeof input !== "object" || Array.isArray(input)) return { value, problems };
  const o = input as Record<string, unknown>;

  const seen = new Set<string>();
  for (const item of toList(o.youtube)) {
    if (clean(item) === "") continue;
    const id = youtubeId(clean(item));
    if (!id) {
      problems.push("ลิงก์ วิดีโอ YouTube ไม่ถูกต้อง");
      continue;
    }
    if (seen.has(id)) continue;
    if (seen.size >= CHANNEL_LIMITS.youtube) {
      problems.push(`ใส่วิดีโอ YouTube ได้สูงสุด ${CHANNEL_LIMITS.youtube} ลิงก์`);
      break;
    }
    seen.add(id);
    value.youtube.push(`https://www.youtube.com/watch?v=${id}`);
  }

  value.youtubeChannel = urlField(o.youtubeChannel, ["youtube.com"], "ช่อง YouTube", problems);
  value.facebook = urlField(o.facebook, ["facebook.com", "fb.com", "fb.me", "m.me"], "Facebook", problems);
  value.instagram = urlField(o.instagram, ["instagram.com"], "Instagram", problems);
  value.tiktok = urlField(o.tiktok, ["tiktok.com"], "TikTok", problems);
  value.mapUrl = urlField(o.mapUrl, null, "แผนที่", problems);

  const line = clean(o.line);
  if (line) {
    const idMatch = /^(@?)([A-Za-z0-9._-]{2,40})$/.exec(line);
    if (idMatch) {
      value.line = idMatch[1] ? `https://line.me/R/ti/p/@${idMatch[2]}` : `https://line.me/R/ti/p/~${idMatch[2]}`;
    } else {
      value.line = urlField(line, ["line.me", "lin.ee"], "LINE", problems);
    }
  }

  const phones: string[] = [];
  for (const item of toList(o.phones)) {
    const p = clean(item).replace(/[^0-9+\- ]/g, "").trim();
    if (!p) continue;
    if (p.length < 6 || p.length > 20 || p.replace(/\D/g, "").length < 6) {
      problems.push("เบอร์โทรศัพท์ไม่ถูกต้อง");
      continue;
    }
    if (phones.includes(p)) continue;
    if (phones.length >= CHANNEL_LIMITS.phones) {
      problems.push(`ใส่เบอร์โทรได้สูงสุด ${CHANNEL_LIMITS.phones} เบอร์`);
      break;
    }
    phones.push(p);
  }
  value.phones = phones;

  const emails: string[] = [];
  for (const item of toList(o.emails)) {
    const e = clean(item).toLowerCase();
    if (!e) continue;
    if (e.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) {
      problems.push("อีเมลไม่ถูกต้อง");
      continue;
    }
    if (emails.includes(e)) continue;
    if (emails.length >= CHANNEL_LIMITS.emails) {
      problems.push(`ใส่อีเมลได้สูงสุด ${CHANNEL_LIMITS.emails} รายการ`);
      break;
    }
    emails.push(e);
  }
  value.emails = emails;

  value.address = clean(o.address).slice(0, CHANNEL_LIMITS.addressChars);
  return { value, problems };
}

/** How many fields hold a value. An array counts once when it is not empty. */
export function channelsFilled(ch: ChannelLinks): number {
  let n = 0;
  for (const v of Object.values(ch)) {
    if (Array.isArray(v) ? v.length > 0 : typeof v === "string" && v !== "") n++;
  }
  return n;
}
