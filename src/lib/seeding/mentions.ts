/**
 * Seeding: finds the competitors and the own brand in a post and its comments, and marks mentions that look like
 * seeding. Pure, no AI: the same comments always give the same answer. "Looks like seeding" is a hint for a person
 * to check, never a fact.
 */
import type { Competitor, MentionEntry, MentionSummary, SeedingSignal } from "./types";

export interface MentionTarget {
  name: string;
  own: boolean;
  test: (text: string) => boolean;
}

const MAX_SAMPLE = 240;
const LATIN = /[a-z0-9]/;

function fold(s: string): string {
  return s.normalize("NFC").toLowerCase();
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * A name in any spacing or hyphenation ("La Roche-Posay" also finds "larocheposay").
 * A Latin edge needs a word boundary, so "Eve" is not found inside "every"; Thai has no spaces, so it matches anywhere.
 */
function termPattern(term: string): string | null {
  const parts = fold(term).split(/[\s\-_.]+/).filter(Boolean);
  if (!parts.length) return null;
  const joined = parts.join("");
  if (joined.length < 2) return null;
  const body = parts.map(escapeRe).join(String.raw`[\s\-_.]*`);
  const before = LATIN.test(joined[0]) ? "(?<![a-z0-9])" : "";
  const after = LATIN.test(joined[joined.length - 1]) ? "(?![a-z0-9])" : "";
  return before + body + after;
}

function target(name: string, aliases: string[], own: boolean): MentionTarget | null {
  const patterns = [name, ...aliases].map(termPattern).filter((x): x is string => x !== null);
  if (!patterns.length) return null;
  const re = new RegExp(patterns.join("|"), "u");
  return { name, own, test: (text) => re.test(fold(text)) };
}

export function buildTargets(p: { brandName: string | null; brandAliases: string[]; competitors: Competitor[] }): MentionTarget[] {
  const out: MentionTarget[] = [];
  const ownName = p.brandName?.trim() || p.brandAliases[0] || "";
  if (ownName) {
    const t = target(ownName, p.brandAliases, true);
    if (t) out.push(t);
  }
  for (const c of p.competitors) {
    const t = target(c.name, c.aliases, false);
    if (t) out.push(t);
  }
  return out;
}

export function namesIn(text: string, targets: MentionTarget[]): string[] {
  return targets.filter((t) => t.test(text)).map((t) => t.name);
}

const PROMO: RegExp[] = [
  /https?:\/\/|www\.|\b(?:shopee|lazada|shp\.ee|s\.shopee|lin\.ee|line\.me|bit\.ly|linktr\.ee)\b/i,
  /(?:line|ไลน์|ไลน)\s*(?:id|ไอดี|oa|@|:|：)/i,
  /(?:^|\s)@[a-z0-9][a-z0-9._-]{3,}/i,
  /ทัก(?:แชท|แชต|ไลน์|มา|เข้ามา|inbox|ib)|อินบ็อกซ์|อินบอกซ์|\binbox\b|\bib\b|แอดไลน์|\bdm\b/i,
  /(?<!\d)0[689]\d[-\s]?\d{3}[-\s]?\d{4}(?!\d)/,
  /โค้ดส่วนลด|โค๊ดส่วนลด|โค้ดลด|ส่วนลดพิเศษ|โปรโมชั่น|โปรโมชัน|สั่งซื้อ(?:ได้|ที่|เลย)|พิกัด|กดสั่ง|ตัวแทนจำหน่าย|\bdiscount code\b|\bpromo code\b/i,
];

/** The comment also sells something: a link, a LINE id, "ทักแชท", a phone number or a discount code. */
export function hasPromo(text: string): boolean {
  return PROMO.some((re) => re.test(text));
}

export interface CommentLite {
  postId: string;
  authorKey: string | null;
  text: string;
}

/** For each target name, the posts in which each person named it. Built from every comment of the project. */
export type AuthorIndex = Map<string, Map<string, Set<string>>>;

export function buildAuthorIndex(comments: CommentLite[], targets: MentionTarget[]): AuthorIndex {
  const out: AuthorIndex = new Map();
  for (const c of comments) {
    if (!c.authorKey) continue;
    for (const name of namesIn(c.text, targets)) {
      const people = out.get(name) ?? new Map<string, Set<string>>();
      const posts = people.get(c.authorKey) ?? new Set<string>();
      posts.add(c.postId);
      people.set(c.authorKey, posts);
      out.set(name, people);
    }
  }
  return out;
}

const SIGNAL_ORDER: SeedingSignal[] = ["promo", "repeat", "cross"];

export function analyseMentions(input: {
  postText: string;
  comments: CommentLite[];
  targets: MentionTarget[];
  index?: AuthorIndex;
}): MentionSummary {
  const entries: Array<MentionEntry & { own: boolean }> = [];
  for (const t of input.targets) {
    const hits = input.comments.filter((c) => t.test(c.text));
    const inPost = t.test(input.postText);
    if (!hits.length && !inPost) continue;

    const byAuthor = new Map<string, number>();
    let unknown = 0;
    for (const h of hits) {
      if (h.authorKey) byAuthor.set(h.authorKey, (byAuthor.get(h.authorKey) ?? 0) + 1);
      else unknown++;
    }
    const signals = new Set<SeedingSignal>();
    const promo = hits.find((h) => hasPromo(h.text));
    if (promo) signals.add("promo");
    const authors = Array.from(byAuthor.entries());
    if (authors.some(([, n]) => n >= 2)) signals.add("repeat");
    const people = input.index?.get(t.name);
    if (people && authors.some(([a]) => (people.get(a)?.size ?? 0) >= 2)) signals.add("cross");

    const sample = (promo ?? hits[0])?.text ?? null;
    entries.push({
      name: t.name,
      own: t.own,
      count: hits.length,
      people: byAuthor.size + unknown,
      inPost,
      signals: SIGNAL_ORDER.filter((s) => signals.has(s)),
      sample: sample ? sample.replace(/\s+/g, " ").trim().slice(0, MAX_SAMPLE) : null,
    });
  }
  const strip = ({ own: _own, ...e }: MentionEntry & { own: boolean }): MentionEntry => e;
  const own = entries.find((e) => e.own);
  return {
    competitors: entries
      .filter((e) => !e.own)
      .sort((a, b) => b.signals.length - a.signals.length || b.count - a.count)
      .map(strip),
    own: own ? strip(own) : null,
  };
}

/** Reads a stored summary back; anything of another shape counts as "no summary". */
export function parseMentions(v: unknown): MentionSummary | null {
  if (!v || typeof v !== "object") return null;
  const o = v as { competitors?: unknown; own?: unknown };
  if (!Array.isArray(o.competitors)) return null;
  return { competitors: o.competitors as MentionEntry[], own: (o.own as MentionEntry | null) ?? null };
}
