/**
 * Seeding: reads the comments of a batch of posts of one platform. Server-only.
 * Pantip is read directly from its own public comment feed and costs nothing; the others are Apify scrapers.
 */
import { parse } from "node-html-parser";
import { classifyUrl } from "./classify";
import { runActor } from "./apify";
import { cleanText, normalizePantip, normalizeRows, type PostRead, type PostRef } from "./normalize-comments";
import { commentQuoteUsd, type ReadablePlatform } from "./types";

export interface BatchRequest {
  platform: ReadablePlatform;
  posts: PostRef[];
  perPost: number;
  /** Makes author keys useless outside this project. */
  salt: string;
}

export interface BatchResult {
  /** Posts that gave something back. */
  reads: Map<string, PostRead>;
  /** Reason per post, when that post could not be read. */
  errors: Map<string, string>;
  /** Reason for the whole batch. Posts that were read before it stopped are still in `reads`. */
  error: string | null;
  costUsd: number;
  /** True when a paid provider was used, even if it failed. */
  paid: boolean;
}

type ApifyPlatform = Exclude<ReadablePlatform, "pantip">;

interface Source {
  actor: string;
  input: (posts: PostRef[], perPost: number) => Record<string, unknown>;
  limit: (posts: number, perPost: number) => number;
  /** What a run really costs on our Apify plan (read 2026-12-21). Used when Apify's own figure is late. */
  cost: (rows: number) => number;
  /** The scraper refuses a spending cap below this. It is a cap, not a price. */
  minCap: number;
}

const urls = (posts: PostRef[]) => posts.map((p) => p.url);

const SOURCES: Record<ApifyPlatform, Source> = {
  facebook: {
    actor: "scraper_one/facebook-comments-scraper",
    input: (p, n) => ({ postUrls: urls(p), resultsLimit: n }),
    limit: (p, n) => p * (n + 1),
    cost: (rows) => 0.00005 + rows * 0.0005,
    minCap: 0.01,
  },
  tiktok: {
    actor: "clockworks/tiktok-comments-scraper",
    input: (p, n) => ({ postURLs: urls(p), commentsPerPost: n, maxRepliesPerComment: 0 }),
    limit: (p, n) => p * (n + 1),
    cost: (rows) => rows * 0.00075,
    minCap: 0.01,
  },
  instagram: {
    actor: "apify/instagram-comment-scraper",
    input: (p, n) => ({ directUrls: urls(p), resultsLimit: n, includeNestedComments: false }),
    limit: (p, n) => p * (n + 1),
    cost: (rows) => rows * 0.0021,
    minCap: 0.01,
  },
  youtube: {
    actor: "streamers/youtube-comments-scraper",
    input: (p, n) => ({ startUrls: p.map((x) => ({ url: x.url })), maxComments: n, sortCommentsBy: "TOP_COMMENTS" }),
    limit: (p, n) => p * (n + 1),
    cost: (rows) => rows * 0.0012,
    minCap: 0.5,
  },
  reddit: {
    actor: "fatihtahta/reddit-scraper-search-fast",
    input: (p, n) => ({ urls: urls(p), scrapeComments: true, maxComments: n, maxPosts: 1 }),
    limit: (p, n) => p * (n + 2),
    cost: (rows) => rows * 0.00129,
    minCap: 0.01,
  },
  lemon8: {
    actor: "abotapi/lemon8-discover-scraper",
    input: (p) => ({
      // Required by the scraper even in "post" mode, where it is not used.
      searchTerm: "post",
      mode: "post",
      postUrls: urls(p),
      region: "th",
      limit: p.length,
      getDetails: true,
      detailsLimit: p.length,
      commentExpansionTimeout: 30,
    }),
    limit: (p) => p + 2,
    cost: (rows) => 0.03 + rows * 0.0017,
    minCap: 0.05,
  },
};

export async function readCommentBatch(req: BatchRequest): Promise<BatchResult> {
  return req.platform === "pantip" ? readPantipBatch(req) : readApifyBatch(req.platform, req);
}

async function readApifyBatch(platform: ApifyPlatform, req: BatchRequest): Promise<BatchResult> {
  const src = SOURCES[platform];
  const n = req.posts.length;
  const res = await runActor({
    actor: src.actor,
    input: src.input(req.posts, req.perPost),
    maxUsd: Math.max(src.minCap, commentQuoteUsd(platform, n, req.perPost) * 1.2),
    limit: src.limit(n, req.perPost),
  });
  const reads = normalizeRows(platform, res.items, req.posts, req.salt);
  for (const r of Array.from(reads.values())) r.comments = r.comments.slice(0, req.perPost);
  return {
    reads,
    errors: new Map(),
    error: res.error,
    costUsd: res.started ? Math.max(res.usageUsd, res.items.length || !res.error ? src.cost(res.items.length) : 0) : 0,
    paid: res.started,
  };
}

// ─── Pantip ──────────────────────────────────────────────────────────────────

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";
const PANTIP_MAX_PAGES = 3;
const PANTIP_PARALLEL = 2;

export function htmlToText(html: string): string {
  if (!html) return "";
  const root = parse(html.replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|li)>/gi, "$&\n"));
  root.querySelectorAll("script,style").forEach((e) => e.remove());
  // A link may hide its address behind other words, and an address is what tells an advert apart.
  root.querySelectorAll("a").forEach((a) => {
    const href = a.getAttribute("href") ?? "";
    if (/^https?:\/\//i.test(href) && !/^https?:\/\/([\w-]+\.)*pantip\.com\//i.test(href) && !/https?:|www\./i.test(a.text)) {
      a.set_content(`${a.text} ${href}`);
    }
  });
  return root.text.replace(/ /g, " ");
}

async function pantipPage(tid: string, page: number): Promise<unknown> {
  const param = page > 1 ? `page${page}` : "";
  const res = await fetch(`https://pantip.com/forum/topic/render_comments?tid=${tid}&param=${param}&type=3&time=${Math.random()}`, {
    headers: { "User-Agent": UA, "X-Requested-With": "XMLHttpRequest", Referer: `https://pantip.com/topic/${tid}` },
    signal: AbortSignal.timeout(20_000),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Pantip ไม่ตอบ (HTTP ${res.status})`);
  try {
    return await res.json();
  } catch {
    throw new Error("Pantip ตอบกลับมาในรูปแบบที่อ่านไม่ได้");
  }
}

async function pantipBody(tid: string): Promise<string | null> {
  try {
    const res = await fetch(`https://pantip.com/topic/${tid}`, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(20_000), cache: "no-store" });
    if (!res.ok) return null;
    const root = parse(await res.text());
    const story = root.querySelector(".display-post-story");
    return cleanText(story ? htmlToText(story.innerHTML) : root.querySelector('meta[property="og:description"]')?.getAttribute("content"), 8000) || null;
  } catch {
    return null;
  }
}

async function readPantip(post: PostRef, perPost: number, salt: string): Promise<PostRead> {
  const tid = /^pantip:(\d+)$/.exec(classifyUrl(post.url)?.postKey ?? post.postKey)?.[1];
  if (!tid) throw new Error("ลิงก์กระทู้ไม่ถูกต้อง");
  const [first, body] = await Promise.all([pantipPage(tid, 1), pantipBody(tid)]);
  const p1 = normalizePantip(first, salt, htmlToText);
  const comments = p1.comments;
  const seen = new Set(comments.map((c) => c.externalId));
  let replies = p1.replies;
  let read = p1.topLevel;
  for (let page = 2; page <= PANTIP_MAX_PAGES && comments.length < perPost && read < (p1.total ?? 0); page++) {
    const next = normalizePantip(await pantipPage(tid, page), salt, htmlToText);
    const fresh = next.comments.filter((c) => !seen.has(c.externalId));
    if (!fresh.length) break;
    fresh.forEach((c) => seen.add(c.externalId));
    comments.push(...fresh);
    replies += next.replies;
    read += next.topLevel;
  }
  return { comments, total: p1.total === null ? null : p1.total + replies, body, answered: true };
}

async function readPantipBatch(req: BatchRequest): Promise<BatchResult> {
  const out: BatchResult = { reads: new Map(), errors: new Map(), error: null, costUsd: 0, paid: false };
  const queue = req.posts.slice();
  const worker = async () => {
    for (let p = queue.shift(); p; p = queue.shift()) {
      try {
        out.reads.set(p.id, await readPantip(p, req.perPost, req.salt));
      } catch (e) {
        const timedOut = e instanceof Error && e.name === "TimeoutError";
        const text = e instanceof Error && /^(Pantip|ลิงก์)/.test(e.message) ? e.message : "ติดต่อ Pantip ไม่ได้";
        out.errors.set(p.id, timedOut ? "Pantip ไม่ตอบภายใน 20 วินาที" : text);
      }
    }
  };
  await Promise.all(Array.from({ length: PANTIP_PARALLEL }, worker));
  return out;
}
