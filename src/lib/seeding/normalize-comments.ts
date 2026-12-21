/**
 * Seeding: turns the rows of each comment scraper into one common shape. Pure; server-only (node:crypto).
 *
 * People are never stored by name: authorKey is a one-way hash that only tells "the same person" apart
 * inside one project.
 */
import { createHash } from "node:crypto";
import { classifyUrl } from "./classify";
import type { ReadablePlatform } from "./types";

export interface RawComment {
  externalId: string | null;
  authorKey: string | null;
  text: string;
  likes: number | null;
  isReply: boolean;
  postedAt: Date | null;
}

export interface PostRef {
  id: string;
  url: string;
  postKey: string;
}

export interface PostRead {
  comments: RawComment[];
  /** Comments the post has in total, when the platform says so. */
  total: number | null;
  body: string | null;
  /** The scraper answered for this post, even when it has no comments. */
  answered: boolean;
}

type Row = Record<string, unknown>;

const MAX_TEXT = 3000;
const MAX_BODY = 8000;

const s = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : "");
const obj = (v: unknown): Row => (v && typeof v === "object" && !Array.isArray(v) ? (v as Row) : {});
const arr = (v: unknown): Row[] => (Array.isArray(v) ? v.filter((x): x is Row => !!x && typeof x === "object") : []);

/** Drops what Postgres refuses (NUL) and halves of emoji, then trims and caps. */
export function cleanText(v: unknown, max = MAX_TEXT): string {
  const t = s(v)
    .replace(/\u0000/g, "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, max);
  return t.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "");
}

/** "2", "1,204", "1.2K" or a number. */
export function toInt(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) && v >= 0 ? Math.min(2_000_000_000, Math.round(v)) : null;
  if (typeof v !== "string") return null;
  const m = /^\s*(\d[\d,]*(?:\.\d+)?)\s*([km])?\+?\s*$/i.exec(v);
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, "")) * (m[2] ? (m[2].toLowerCase() === "k" ? 1_000 : 1_000_000) : 1);
  return Number.isFinite(n) ? Math.min(2_000_000_000, Math.round(n)) : null;
}

/** Epoch seconds, epoch milliseconds or an ISO text. */
export function toDate(v: unknown): Date | null {
  let d: Date | null = null;
  if (typeof v === "number" && Number.isFinite(v) && v > 0) d = new Date(v > 1e11 ? v : v * 1000);
  else if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v)) d = new Date(v);
  if (!d || Number.isNaN(d.getTime())) return null;
  const y = d.getUTCFullYear();
  return y >= 2000 && y <= 2100 ? d : null;
}

export function authorKeyOf(salt: string, platform: string, author: unknown): string | null {
  const a = s(author).trim().toLowerCase();
  if (!a || a === "[deleted]") return null;
  return createHash("sha256").update(`${salt}:${platform}:${a}`).digest("hex").slice(0, 24);
}

function looseUrl(u: string): string {
  let t = u.trim();
  try {
    t = decodeURIComponent(t);
  } catch {
    /* keep as is */
  }
  return t.replace(/^https?:\/\/(www\.|m\.)?/i, "").replace(/\/+$/, "").toLowerCase();
}

/** Finds the post a row belongs to: by the URL we sent, then by post key. A batch of one post owns every row. */
export function matcher(posts: PostRef[]): (...urls: unknown[]) => PostRef | null {
  const byUrl = new Map(posts.map((p) => [looseUrl(p.url), p]));
  const byKey = new Map(posts.map((p) => [p.postKey, p]));
  return (...urls) => {
    const list = urls.map(s).filter(Boolean);
    for (const u of list) {
      const hit = byUrl.get(looseUrl(u));
      if (hit) return hit;
    }
    for (const u of list) {
      const c = classifyUrl(u);
      const hit = c ? byKey.get(c.postKey) : undefined;
      if (hit) return hit;
    }
    return posts.length === 1 ? posts[0] : null;
  };
}

/** Rows of one Apify run, grouped by post. Posts without any row are missing from the map. */
export function normalizeRows(platform: Exclude<ReadablePlatform, "pantip">, rows: Row[], posts: PostRef[], salt: string): Map<string, PostRead> {
  const out = new Map<string, PostRead>();
  const find = matcher(posts);
  const key = (author: unknown) => authorKeyOf(salt, platform, author);
  const read = (p: PostRef): PostRead => {
    let r = out.get(p.id);
    if (!r) {
      r = { comments: [], total: null, body: null, answered: false };
      out.set(p.id, r);
    }
    return r;
  };
  const seen = new Set<string>();
  const push = (p: PostRef, c: RawComment) => {
    if (!c.text) return;
    if (c.externalId) {
      const k = p.id + ":" + c.externalId;
      if (seen.has(k)) return;
      seen.add(k);
    }
    read(p).comments.push(c);
  };

  for (const it of rows) {
    switch (platform) {
      case "facebook": {
        const p = find(it.inputUrl, it.postUrl);
        if (!p) break;
        if (it.error) break;
        read(p).answered = true;
        const author = obj(it.author);
        push(p, {
          externalId: s(it.id) || s(it.legacyId) || null,
          authorKey: key(author.id || author.name),
          text: cleanText(it.commentText),
          likes: toInt(it.reactionsCount) ?? toInt(obj(it.reactions).like),
          isReply: false,
          postedAt: toDate(it.timestamp),
        });
        break;
      }
      case "tiktok": {
        const p = find(it.submittedVideoUrl, it.input, it.videoWebUrl);
        if (!p) break;
        if (it.error && !it.cid) break;
        read(p).answered = true;
        push(p, {
          externalId: s(it.cid) || null,
          authorKey: key(it.uid || it.uniqueId),
          text: cleanText(it.text),
          likes: toInt(it.diggCount),
          isReply: !!it.repliesToId,
          postedAt: toDate(it.createTimeISO) ?? toDate(it.createTime),
        });
        break;
      }
      case "instagram": {
        const p = find(it.postUrl, it.inputUrl, it.commentUrl);
        if (!p) break;
        if (it.error && !it.id) break;
        read(p).answered = true;
        const owner = obj(it.owner);
        push(p, {
          externalId: s(it.id) || null,
          authorKey: key(owner.id || it.ownerUsername || owner.username),
          text: cleanText(it.text),
          likes: toInt(it.likesCount),
          isReply: false,
          postedAt: toDate(it.timestamp),
        });
        break;
      }
      case "youtube": {
        const vid = s(it.videoId);
        const p = find(it.pageUrl, vid ? `https://www.youtube.com/watch?v=${vid}` : "");
        if (!p) break;
        if (!it.cid) break;
        const r = read(p);
        r.answered = true;
        r.total = toInt(it.commentsCount) ?? r.total;
        push(p, {
          externalId: s(it.cid),
          authorKey: key(it.author),
          text: cleanText(it.comment),
          likes: toInt(it.voteCount),
          isReply: !!it.replyToCid,
          postedAt: null,
        });
        break;
      }
      case "reddit": {
        const p = find(it.query, it.kind === "post" ? it.url : it.postUrl, it.permalink, it.canonical_url);
        if (!p) break;
        if (it.kind === "post") {
          const r = read(p);
          r.answered = true;
          r.total = toInt(it.num_comments) ?? r.total;
          r.body = cleanText(it.body, MAX_BODY) || r.body;
        } else if (it.kind === "comment") {
          read(p).answered = true;
          if (it.is_deleted_or_removed) break;
          push(p, {
            externalId: s(it.id) || null,
            authorKey: key(it.author),
            text: cleanText(it.body),
            likes: toInt(it.score),
            isReply: typeof it.depth === "number" ? it.depth > 0 : !s(it.parentId).startsWith("t3_"),
            postedAt: toDate(it.created_utc),
          });
        }
        break;
      }
      case "lemon8": {
        const p = find(it.postUrl, it.url);
        if (!p) break;
        const r = read(p);
        r.answered = true;
        r.total = toInt(it.commentCount) ?? r.total;
        r.body = cleanText(it.content, MAX_BODY) || r.body;
        const all = arr(it.allComments);
        const walk = (list: Row[], isReply: boolean) => {
          for (const c of list) {
            const text = cleanText(s(c.content) || s(c.text));
            push(p, { externalId: null, authorKey: key(c.author), text, likes: toInt(c.likes), isReply, postedAt: null });
            if (!isReply) walk(arr(c.replies), true);
          }
        };
        walk(all.length ? all : arr(it.topComments), false);
        break;
      }
    }
  }
  return out;
}

/** Pantip writes dates as "03/13/2024 09:34:37" in Thai time. */
function pantipDate(v: unknown): Date | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}:\d{2}:\d{2})$/.exec(s(v));
  return m ? toDate(`${m[3]}-${m[1]}-${m[2]}T${m[4]}+07:00`) : null;
}

/** One page of Pantip's own comment feed. `html` turns the message HTML into text. */
export function normalizePantip(page: unknown, salt: string, html: (v: string) => string): { comments: RawComment[]; topLevel: number; replies: number; total: number | null } {
  const o = obj(page);
  const list = arr(o.comments);
  const comments: RawComment[] = [];
  let replies = 0;
  const one = (c: Row, isReply: boolean) => {
    const user = obj(c.user);
    const text = cleanText(html(s(c.message)));
    if (!text) return;
    const id = isReply ? s(c.reply_id) : s(c._id) || s(c.comment_id);
    comments.push({
      externalId: id ? (isReply ? "r" : "c") + id : null,
      authorKey: authorKeyOf(salt, "pantip", s(user.mid) || s(user.name)),
      text,
      likes: toInt(c.point) ?? toInt(obj(c.emotion).sum),
      isReply,
      postedAt: pantipDate(c.data_utime) ?? toDate(c.created_time),
    });
  };
  for (const c of list) {
    one(c, false);
    replies += toInt(c.reply_count) ?? 0;
    for (const r of arr(c.replies)) one(r, true);
  }
  return { comments, topLevel: list.length, replies, total: toInt(o.count) };
}
