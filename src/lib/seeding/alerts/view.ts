/**
 * Seeding > Google Alerts: which found pages the list shows and in what order. Pure.
 */
import { PLATFORMS, type Platform, type PostDTO } from "../types";
import type { AlertItemDTO } from "./types";

/** The Seeding platform of a found page. Anything the list of platforms does not know is a plain website. */
export function alertPlatform(v: string): Platform {
  return (PLATFORMS as readonly string[]).includes(v) ? (v as Platform) : "web";
}

/** Found pages per platform. */
export function alertPlatformCounts(items: readonly Pick<AlertItemDTO, "platform">[]): Map<Platform, number> {
  const out = new Map<Platform, number>();
  for (const i of items) {
    const p = alertPlatform(i.platform);
    out.set(p, (out.get(p) ?? 0) + 1);
  }
  return out;
}

/** No platform chosen = every platform. */
export function matchesPlatforms(item: Pick<AlertItemDTO, "platform">, chosen: ReadonlySet<Platform>): boolean {
  return chosen.size === 0 || chosen.has(alertPlatform(item.platform));
}

export const ALERT_SORTS = ["newest", "oldest", "recommended"] as const;
export type AlertSort = (typeof ALERT_SORTS)[number];

export const ALERT_SORT_LABEL: Record<AlertSort, string> = {
  newest: "ใหม่ไปเก่า",
  oldest: "เก่าไปใหม่",
  recommended: "แนะนำมากไปน้อย",
};

export interface AlertPriority {
  /** 0 to 100. Higher = look at this page first. */
  score: number;
  /** Why, in words for the screen. Empty when nothing speaks for the page. */
  reasons: string[];
}

const ANSWERABLE_POINTS = 40;
const BRAND_POINTS = 25;
const COMPETITOR_POINTS = 15;
/** The share of the Seeding score (0 to 100) that counts: at most 20 points. */
const SEEDING_SHARE = 0.2;

/**
 * How much a found page deserves a look first, from what the alert already knows (nothing is paid for):
 *   40  the page is one post with comments, so a reply can be written there
 *   25  the title or snippet names our own brand
 *   15  it names a competitor
 *   20  at most: the Seeding score of the page, once it is in Seeding and can be answered
 */
export function alertPriority(
  item: Pick<AlertItemDTO, "answerable" | "brandHit" | "names">,
  post?: Pick<PostDTO, "answerable" | "score"> | null,
): AlertPriority {
  let score = 0;
  const reasons: string[] = [];
  if (item.answerable) {
    score += ANSWERABLE_POINTS;
    reasons.push("ตอบ comment ได้");
  }
  if (item.brandHit) {
    score += BRAND_POINTS;
    reasons.push("เอ่ยถึงแบรนด์");
  }
  // The names hold our own brand (one name) and every competitor that was found.
  if (item.names.length - (item.brandHit ? 1 : 0) > 0) {
    score += COMPETITOR_POINTS;
    reasons.push("มีชื่อคู่แข่ง");
  }
  if (post && post.answerable && Number.isFinite(post.score) && post.score > 0) {
    score += Math.round(Math.min(100, post.score) * SEEDING_SHARE);
    reasons.push(`คะแนน Seeding ${post.score}`);
  }
  return { score: Math.min(100, score), reasons };
}

function seenAt(i: Pick<AlertItemDTO, "firstSeenAt">): number {
  const t = new Date(i.firstSeenAt).getTime();
  return Number.isNaN(t) ? 0 : t;
}

/**
 * A new list in the chosen order. The input is not changed.
 * "recommended" puts the highest priority first; pages with the same priority go newest first.
 */
export function sortAlertItems<T extends Pick<AlertItemDTO, "firstSeenAt" | "answerable" | "brandHit" | "names">>(
  items: readonly T[],
  sort: AlertSort,
  postOf: (item: T) => Pick<PostDTO, "answerable" | "score"> | undefined,
): T[] {
  if (sort === "oldest") return [...items].sort((a, b) => seenAt(a) - seenAt(b));
  if (sort === "newest") return [...items].sort((a, b) => seenAt(b) - seenAt(a));
  return items
    .map((item) => ({ item, score: alertPriority(item, postOf(item)).score, at: seenAt(item) }))
    .sort((a, b) => b.score - a.score || b.at - a.at)
    .map((x) => x.item);
}
