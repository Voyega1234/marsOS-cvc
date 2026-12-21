/**
 * Seeding: pure list logic for the project page (filtering the posts, reading the text boxes).
 * No React and no fetch here, so it can be tested on its own.
 */
import {
  MAX_COMPETITORS,
  MAX_KEYWORDS_PER_REQUEST,
  READABLE_PLATFORMS,
  SEARCH_MAX_USD,
  canReadComments,
  commentQuoteUsd,
  type Competitor,
  type Platform,
  type PostDTO,
  type ReadablePlatform,
} from "@/lib/seeding/types";

export type PostView = "answerable" | "selected" | "all";

export interface PostFilter {
  view: PostView;
  /** Empty string = every keyword. */
  keyword: string;
  /** "all" = every platform. */
  platform: Platform | "all";
  query: string;
}

export function bestRank(p: PostDTO): number | null {
  let best: number | null = null;
  for (const r of p.ranks) if (best == null || r.rank < best) best = r.rank;
  return best;
}

function matchesView(p: PostDTO, view: PostView): boolean {
  if (view === "answerable") return p.answerable;
  if (view === "selected") return p.selected;
  return true;
}

function matchesQuery(p: PostDTO, q: string): boolean {
  if (!q) return true;
  return (
    p.title.toLowerCase().includes(q) ||
    p.domain.toLowerCase().includes(q) ||
    p.url.toLowerCase().includes(q) ||
    (p.note ?? "").toLowerCase().includes(q) ||
    (p.assignee ?? "").toLowerCase().includes(q)
  );
}

function matchesKeyword(p: PostDTO, keyword: string): boolean {
  return !keyword || p.ranks.some((r) => r.keyword === keyword);
}

/** Keeps the order the server sent (answerable first, then score). */
export function filterPosts(posts: PostDTO[], f: PostFilter): PostDTO[] {
  const q = f.query.trim().toLowerCase();
  return posts.filter(
    (p) => matchesView(p, f.view) && matchesKeyword(p, f.keyword) && (f.platform === "all" || p.platform === f.platform) && matchesQuery(p, q),
  );
}

/** Post counts per platform under every filter except the platform one, so the chips show what a click would give. */
export function platformCounts(posts: PostDTO[], f: PostFilter): Map<Platform, number> {
  const q = f.query.trim().toLowerCase();
  const out = new Map<Platform, number>();
  for (const p of posts) {
    if (!matchesView(p, f.view) || !matchesKeyword(p, f.keyword) || !matchesQuery(p, q)) continue;
    out.set(p.platform, (out.get(p.platform) ?? 0) + 1);
  }
  return out;
}

export function viewCounts(posts: PostDTO[]): Record<PostView, number> {
  let answerable = 0;
  let selected = 0;
  for (const p of posts) {
    if (p.answerable) answerable++;
    if (p.selected) selected++;
  }
  return { answerable, selected, all: posts.length };
}

/** One keyword per line: trimmed, spaces collapsed, empty lines and case-insensitive duplicates dropped. */
export function parseKeywordLines(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const k = line.replace(/\s+/g, " ").trim();
    if (!k) continue;
    const key = k.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(k);
  }
  return out;
}

/** The highest price of a pull, in USD. A depth-50 search never costs more than the depth-100 price. */
export function maxCostUsd(keywordCount: number): number {
  return keywordCount * SEARCH_MAX_USD;
}

export function keywordLimitMessage(count: number): string | null {
  return count > MAX_KEYWORDS_PER_REQUEST ? `ใส่ได้ครั้งละไม่เกิน ${MAX_KEYWORDS_PER_REQUEST} คำ (ตอนนี้ ${count} คำ)` : null;
}

/** "name, alias, alias" per line. */
export function parseCompetitorLines(text: string): Competitor[] {
  const out: Competitor[] = [];
  for (const line of text.split(/\r?\n/)) {
    const [name, ...aliases] = line.split(",").map((s) => s.trim());
    if (!name) continue;
    out.push({ name, aliases: aliases.filter(Boolean) });
  }
  return out.slice(0, MAX_COMPETITORS);
}

export function formatCompetitorLines(list: Competitor[]): string {
  return list.map((c) => [c.name, ...c.aliases].join(", ")).join("\n");
}

/** Only http and https links may be opened from the table. */
export function isSafeHttpUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

/** "name, name": comma separated, trimmed, empty and case-insensitive duplicates dropped. Commas written in Thai text boxes may be full-width. */
export function parseAliasList(text: string, max = 30): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of text.split(/[,，、\n]/)) {
    const a = part.replace(/\s+/g, " ").trim();
    if (!a) continue;
    const key = a.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(a);
  }
  return out.slice(0, max);
}

export function formatAliasList(list: string[]): string {
  return list.join(", ");
}

/** Reads a 0-100 weight from a text box. Empty or not a number = null. */
export function parseWeight(text: string): number | null {
  const t = text.trim();
  if (!t) return null;
  const n = Number(t);
  if (!Number.isFinite(n)) return null;
  return Math.min(100, Math.max(0, Math.round(n)));
}

export interface CommentPlan {
  /** Posts that will be read, grouped by platform. */
  groups: { platform: ReadablePlatform; ids: string[]; maxUsd: number }[];
  readCount: number;
  totalUsd: number;
  /** Posts that exist in the selection but were left out, with the reason. */
  unsupported: number;
  noApify: number;
  alreadyRead: number;
  running: number;
  /** Ticked posts that were read before (whatever the checkbox says). */
  readBefore: number;
}

/** What "อ่าน comment" would do for these posts. Pure: the dialog shows it and the click sends it. */
export function planCommentRead(posts: PostDTO[], opts: { perPost: number; reread: boolean; apifyReady: boolean }): CommentPlan {
  const byPlatform = new Map<ReadablePlatform, string[]>();
  let unsupported = 0;
  let noApify = 0;
  let alreadyRead = 0;
  let running = 0;
  let readBefore = 0;
  for (const p of posts) {
    if (!p.answerable) continue;
    if (!canReadComments(p.platform)) { unsupported++; continue; }
    if (p.commentStatus === "done") readBefore++;
    if (p.platform !== "pantip" && !opts.apifyReady) { noApify++; continue; }
    if (p.commentStatus === "running") { running++; continue; }
    if (p.commentStatus === "done" && !opts.reread) { alreadyRead++; continue; }
    const list = byPlatform.get(p.platform) ?? [];
    list.push(p.id);
    byPlatform.set(p.platform, list);
  }
  const groups = READABLE_PLATFORMS.filter((pl) => byPlatform.has(pl)).map((platform) => {
    const ids = byPlatform.get(platform) as string[];
    return { platform, ids, maxUsd: commentQuoteUsd(platform, ids.length, opts.perPost) };
  });
  return {
    groups,
    readCount: groups.reduce((n, g) => n + g.ids.length, 0),
    totalUsd: groups.reduce((n, g) => n + g.maxUsd, 0),
    unsupported,
    noApify,
    alreadyRead,
    running,
    readBefore,
  };
}

export interface AiPlan {
  ids: string[];
  /** Reply: ids whose comments have not been read. */
  unread: number;
  /** Left out because it already has the result and overwrite is off. */
  hasResult: number;
  /** Image only: no reply yet. */
  needsReply: number;
  running: number;
  /** Ticked posts that already have the result (whatever the checkbox says). */
  hadBefore: number;
}

export function hasReply(p: PostDTO): boolean {
  return p.replyStatus === "done" || !!p.suggestedReply;
}

export function planReply(posts: PostDTO[], overwrite: boolean): AiPlan {
  const plan: AiPlan = { ids: [], unread: 0, hasResult: 0, needsReply: 0, running: 0, hadBefore: 0 };
  for (const p of posts) {
    if (!p.answerable) continue;
    if (hasReply(p)) plan.hadBefore++;
    if (p.replyStatus === "running") { plan.running++; continue; }
    if (hasReply(p) && !overwrite) { plan.hasResult++; continue; }
    plan.ids.push(p.id);
    if (!p.commentReadAt) plan.unread++;
  }
  return plan;
}

export function planImage(posts: PostDTO[], overwrite: boolean): AiPlan {
  const plan: AiPlan = { ids: [], unread: 0, hasResult: 0, needsReply: 0, running: 0, hadBefore: 0 };
  for (const p of posts) {
    if (!p.answerable) continue;
    if (p.imageId) plan.hadBefore++;
    if (p.imageStatus === "running") { plan.running++; continue; }
    if (!hasReply(p)) { plan.needsReply++; continue; }
    if (p.imageId && !overwrite) { plan.hasResult++; continue; }
    plan.ids.push(p.id);
  }
  return plan;
}
