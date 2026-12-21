/**
 * Seeding: pure list logic for the project page (filtering the posts, reading the text boxes).
 * No React and no fetch here, so it can be tested on its own.
 */
import {
  MAX_COMPETITORS,
  MAX_KEYWORDS_PER_REQUEST,
  SEARCH_MAX_USD,
  type Competitor,
  type Platform,
  type PostDTO,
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

/** Keeps the order the server sent (answerable first, then best rank). */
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
