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
  type DraftDTO,
  type Platform,
  type PostDTO,
  type ReadablePlatform,
  type SearchDTO,
} from "@/lib/seeding/types";

export type PostView = "answerable" | "selected" | "all";

/** A board column, the skipped posts, or every status. */
export type StageFilter = "all" | "found" | "reply" | "choose" | "ready" | "done" | "skip";

export interface PostFilter {
  view: PostView;
  /** Empty string = every keyword. */
  keyword: string;
  /** "all" = every platform. */
  platform: Platform | "all";
  query: string;
  /** One scan day (see scanDays). Missing or null = every day. */
  scan?: Pick<ScanDay, "searchIds" | "draftIds"> | null;
  /** Missing = every status. Only the summary table sets it. */
  stage?: StageFilter;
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

function matchesScan(p: PostDTO, scan: PostFilter["scan"]): boolean {
  return !scan || p.ranks.some((r) => scan.searchIds.has(r.searchId));
}

function matchesStage(p: PostDTO, stage: StageFilter | undefined): boolean {
  if (!stage || stage === "all") return true;
  if (stage === "skip") return p.answerable && p.workStatus === "skip";
  return stageOf(p) === stage;
}

/** Every filter except the platform and the status, which the chips count on their own. */
function matchesBase(p: PostDTO, f: PostFilter, q: string): boolean {
  return matchesView(p, f.view) && matchesKeyword(p, f.keyword) && matchesScan(p, f.scan) && matchesQuery(p, q);
}

/** Keeps the order the server sent (answerable first, then score). */
export function filterPosts(posts: PostDTO[], f: PostFilter): PostDTO[] {
  const q = f.query.trim().toLowerCase();
  return posts.filter((p) => matchesBase(p, f, q) && (f.platform === "all" || p.platform === f.platform) && matchesStage(p, f.stage));
}

/** Post counts per platform under every filter except the platform one, so the chips show what a click would give. */
export function platformCounts(posts: PostDTO[], f: PostFilter): Map<Platform, number> {
  const q = f.query.trim().toLowerCase();
  const out = new Map<Platform, number>();
  for (const p of posts) {
    if (!matchesBase(p, f, q) || !matchesStage(p, f.stage)) continue;
    out.set(p.platform, (out.get(p.platform) ?? 0) + 1);
  }
  return out;
}

/**
 * The status group of a new Lemon8 post, on the same scale as the replies: "ready" (พร้อมโพสต์) sits with พร้อมตอบ and
 * "done" (โพสต์แล้ว) with ตอบแล้ว. The AI has already written the text, so anything earlier waits for the team to choose.
 */
export function draftStage(d: Pick<DraftDTO, "workStatus">): Stage | null {
  if (d.workStatus === "skip") return null;
  if (d.workStatus === "done") return "done";
  if (d.workStatus === "ready") return "ready";
  return "choose";
}

function draftMatchesScan(d: DraftDTO, scan: PostFilter["scan"]): boolean {
  return !scan || scan.draftIds.has(d.id);
}

function draftMatchesStage(d: DraftDTO, stage: StageFilter | undefined): boolean {
  if (!stage || stage === "all") return true;
  if (stage === "skip") return d.workStatus === "skip";
  return draftStage(d) === stage;
}

function draftMatchesBase(d: DraftDTO, f: PostFilter, q: string): boolean {
  if (f.platform !== "all" && f.platform !== "lemon8") return false;
  return (
    (f.view !== "selected" || d.selected) &&
    (!f.keyword || d.keyword === f.keyword) &&
    draftMatchesScan(d, f.scan) &&
    (!q || [d.title, d.body, d.keyword, d.note ?? "", d.assignee ?? ""].some((t) => t.toLowerCase().includes(q)))
  );
}

/** New Lemon8 posts under the same filter as the replies. They count as Lemon8, so another platform hides them. */
export function filterDrafts(drafts: DraftDTO[], f: PostFilter): DraftDTO[] {
  const q = f.query.trim().toLowerCase();
  return drafts.filter((d) => draftMatchesBase(d, f, q) && draftMatchesStage(d, f.stage));
}

/** Rows per status under every filter except the status one, so the chips show what a click would give. */
export function stageCounts(posts: PostDTO[], drafts: DraftDTO[], f: PostFilter): Record<StageFilter, number> {
  const q = f.query.trim().toLowerCase();
  const out: Record<StageFilter, number> = { all: 0, found: 0, reply: 0, choose: 0, ready: 0, done: 0, skip: 0 };
  for (const p of posts) {
    if (!matchesBase(p, f, q) || (f.platform !== "all" && p.platform !== f.platform)) continue;
    out.all++;
    const s = stageOf(p);
    if (s) out[s]++;
    else if (p.answerable) out.skip++;
  }
  for (const d of drafts) {
    if (!draftMatchesBase(d, f, q)) continue;
    out.all++;
    out[draftStage(d) ?? "skip"]++;
  }
  return out;
}

/** The calendar day in Thailand of a timestamp, as YYYY-MM-DD. Thailand is UTC+7 all year. Empty when the text is not a date. */
export function thaiDay(iso: string): string {
  const t = new Date(iso).getTime();
  return Number.isNaN(t) ? "" : new Date(t + 7 * 3600 * 1000).toISOString().slice(0, 10);
}

const THAI_MONTHS = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];

/** "2026-12-23" as "23 ธ.ค. 2569" (Buddhist year, as the rest of the page shows dates). */
export function scanDayLabel(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  if (!y || !m || !d || !THAI_MONTHS[m - 1]) return day;
  return `${d} ${THAI_MONTHS[m - 1]} ${y + 543}`;
}

export interface ScanDay {
  /** YYYY-MM-DD in Thailand. */
  day: string;
  /** The keyword pulls started on that day that some post or Lemon8 post still points at. */
  searchIds: Set<string>;
  /** The new Lemon8 posts of that day. */
  draftIds: Set<string>;
  /** Answerable posts plus Lemon8 posts of that day. */
  count: number;
}

/**
 * The days the team pulled keywords on, newest first, for the "work only on the new round" filter.
 * A post belongs to the day of the pull that last found it; a Lemon8 post to the day of the pull it was written from
 * (or, when that pull was deleted, to the day it was written).
 */
export function scanDays(searches: Pick<SearchDTO, "id" | "createdAt">[], posts: PostDTO[], drafts: DraftDTO[]): ScanDay[] {
  const dayOf = new Map<string, string>();
  for (const s of searches) {
    const day = thaiDay(s.createdAt);
    if (day) dayOf.set(s.id, day);
  }
  const byDay = new Map<string, ScanDay>();
  const at = (day: string) => {
    let x = byDay.get(day);
    if (!x) byDay.set(day, (x = { day, searchIds: new Set<string>(), draftIds: new Set<string>(), count: 0 }));
    return x;
  };
  for (const p of posts) {
    const days = new Set<string>();
    for (const r of p.ranks) {
      const day = dayOf.get(r.searchId);
      if (!day) continue;
      at(day).searchIds.add(r.searchId);
      days.add(day);
    }
    if (p.answerable) days.forEach((day) => { at(day).count++; });
  }
  for (const d of drafts) {
    // A post whose pull is gone (deleted keyword) falls back to the day it was written.
    const day = (d.searchId ? dayOf.get(d.searchId) : undefined) || thaiDay(d.createdAt);
    if (!day) continue;
    const x = at(day);
    x.draftIds.add(d.id);
    x.count++;
  }
  return Array.from(byDay.values()).sort((a, b) => (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));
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

export const STAGES = ["found", "reply", "choose", "ready", "done"] as const;
export type Stage = (typeof STAGES)[number];
export const STAGE_LABEL: Record<Stage, string> = {
  found: "เจอแล้ว รออ่าน comment",
  reply: "รอคำตอบแนะนำ",
  choose: "รอทีมเลือก",
  ready: "พร้อมตอบ",
  done: "ตอบแล้ว",
};

/** The board column a post belongs to. Null = not on the board (cannot be answered, or skipped). */
export function stageOf(p: PostDTO): Stage | null {
  if (!p.answerable || p.workStatus === "skip") return null;
  if (p.workStatus === "done") return "done";
  if (p.workStatus === "ready") return "ready";
  if (hasReply(p) || p.finalReply?.trim()) return "choose";
  if (p.commentReadAt || !canReadComments(p.platform)) return "reply";
  return "found";
}

export type MoveResult = { workStatus: "todo" | "ready" | "done" } | { error: string };

/**
 * What dropping a post on a column does. Only the team's own status can be moved by hand:
 * the first three columns say what has been read and written, so a card goes back to the one it belongs to.
 */
export function moveTo(p: PostDTO, to: Stage): MoveResult {
  if (to === "done") return { workStatus: "done" };
  if (to === "ready") return replyText(p).trim() ? { workStatus: "ready" } : { error: "ยังไม่มีข้อความตอบ กดแนะนำคำตอบ หรือพิมพ์ข้อความเองก่อน" };
  const natural = stageOf({ ...p, workStatus: "todo" });
  if (natural === to) return { workStatus: "todo" };
  if (p.workStatus === "ready" || p.workStatus === "done") return { workStatus: "todo" };
  if (to === "found") return { error: "โพสต์นี้ผ่านขั้นอ่าน comment แล้ว" };
  if (to === "reply") return { error: natural === "found" ? "ต้องอ่าน comment ของโพสต์นี้ก่อน" : "โพสต์นี้มีคำตอบแนะนำแล้ว" };
  return { error: "ยังไม่มีข้อความตอบให้เลือก กดแนะนำคำตอบก่อน" };
}

/** Posts per board column, best score first, then best Google rank. The input is not changed. */
export function boardColumns(posts: PostDTO[]): Record<Stage, PostDTO[]> {
  const out: Record<Stage, PostDTO[]> = { found: [], reply: [], choose: [], ready: [], done: [] };
  for (const p of posts) {
    const s = stageOf(p);
    if (s) out[s].push(p);
  }
  for (const list of Object.values(out)) {
    list.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      const ra = bestRank(a);
      const rb = bestRank(b);
      if (ra === rb) return 0;
      if (ra == null) return 1;
      if (rb == null) return -1;
      return ra - rb;
    });
  }
  return out;
}

/** The ticked posts of a column if any, else its first `size` posts. */
export function nextBatch(column: PostDTO[], size = 10): PostDTO[] {
  const ticked = column.filter((p) => p.selected);
  return ticked.length > 0 ? ticked : column.slice(0, size);
}

/** The text to post: the team's own version when there is one, else the recommended one. */
export function replyText(p: PostDTO): string {
  return p.finalReply?.trim() ? p.finalReply : p.suggestedReply ?? "";
}

/** The picture of a YouTube link, or null for any other address. */
export function youtubeThumb(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  const host = u.hostname.toLowerCase();
  let id: string | null = null;
  if (host === "youtu.be") {
    id = u.pathname.split("/")[1] ?? null;
  } else if (host === "youtube.com" || host === "www.youtube.com" || host === "m.youtube.com") {
    const parts = u.pathname.split("/");
    if (u.pathname === "/watch") id = u.searchParams.get("v");
    else if (["shorts", "live", "embed"].includes(parts[1] ?? "")) id = parts[2] ?? null;
  }
  if (!id || !/^[\w-]{11}$/.test(id)) return null;
  return `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
}

const THAI_LEADING_VOWELS = "เแโใไ";

/** Up to two characters for an avatar. Thai leading vowels are skipped so the letter shown is a consonant. */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean).map((w) => {
    const chars = Array.from(w);
    let i = 0;
    while (i < chars.length - 1 && THAI_LEADING_VOWELS.includes(chars[i])) i++;
    return chars.slice(i);
  });
  if (words.length === 0) return "";
  if (words.length === 1) return words[0].slice(0, 2).join("");
  return words[0][0] + words[1][0];
}

export type VerdictTone = "ok" | "info" | "warn" | "muted";

/** Whether a post is worth answering now, in words for the summary table. */
export function verdict(p: PostDTO): { label: string; tone: VerdictTone } {
  if (!p.answerable) return { label: "ตอบไม่ได้", tone: "muted" };
  if (p.workStatus === "done") return { label: "ตอบแล้ว", tone: "muted" };
  if (p.workStatus === "ready") return { label: "พร้อมตอบ", tone: "ok" };
  if (p.workStatus === "skip") return { label: "ข้าม", tone: "muted" };
  if (p.scoreProvisional && canReadComments(p.platform)) return { label: "อ่าน comment ก่อน", tone: "warn" };
  if (p.score >= 60) return { label: "ควรไปตอบก่อน", tone: "ok" };
  if (p.score >= 40) return { label: "น่าไปตอบ", tone: "info" };
  return { label: "ไว้ทีหลัง", tone: "muted" };
}

/** Short reasons behind the score, joined for one line of the table. */
export function reasonFor(p: PostDTO): string {
  if (!p.answerable) return "";
  const parts: string[] = [];
  const best = bestRank(p);
  if (best != null) parts.push(`อันดับ Google ${best}`);
  if (p.commentReadAt) parts.push(`คนคุย ${p.commenters ?? 0} คน`);
  else if (p.commentHint != null) parts.push(`comment ประมาณ ${p.commentHint}`);
  const { competitors, own } = p.mentions;
  [...competitors]
    .filter((c) => c.count > 0)
    .sort((a, b) => b.count - a.count)
    .slice(0, 2)
    .forEach((c) => parts.push(`พูดถึง ${c.name} ${c.count} ครั้ง`));
  if (competitors.some((c) => c.signals.length > 0)) parts.push("น่าจะมีคู่แข่งมา seeding");
  if (p.commentReadAt) {
    if (own) parts.push("มีคนพูดถึงเราแล้ว");
    else if (competitors.length > 0) parts.push("ยังไม่มีใครพูดถึงเรา");
  }
  return parts.join(" · ");
}
