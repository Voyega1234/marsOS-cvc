/**
 * Seeding: how much a post deserves a reply, from 0 to 100. Pure.
 * Three parts, each 0 to 100, then a weighted average with the weights of the project:
 *   rank        best Google position over all keywords (1 = 100, falls fast, like clicks do)
 *   comments    people who commented, or the count Google shows while the comments are unread (100 people = 100)
 *   competitor  a competitor that looks like it is seeding = 100, one that is only named = 70, none = 0
 */
import { DEFAULT_WEIGHTS, type MentionSummary, type ScoreWeights } from "./types";

const clamp = (n: number) => Math.max(0, Math.min(100, n));

export function rankPart(rank: number | null): number {
  if (rank === null || !Number.isFinite(rank) || rank < 1) return 0;
  return clamp(100 * (1 - Math.log(rank) / Math.log(101)));
}

export function commentsPart(people: number | null): number {
  if (people === null || !Number.isFinite(people) || people <= 0) return 0;
  return clamp((100 * Math.log(1 + people)) / Math.log(101));
}

export function competitorPart(m: MentionSummary): number {
  if (m.competitors.some((c) => c.signals.length > 0)) return 100;
  return m.competitors.length ? 70 : 0;
}

export function scorePost(input: { rank: number | null; people: number | null; mentions: MentionSummary; weights: ScoreWeights }): number {
  const w = input.weights;
  const sum = w.rank + w.comments + w.competitor;
  if (sum <= 0) return 0;
  const total = w.rank * rankPart(input.rank) + w.comments * commentsPart(input.people) + w.competitor * competitorPart(input.mentions);
  return Math.round(total / sum);
}

/** Weights from the database or from user input: whole numbers 0 to 100, not all zero. Null = not valid. */
export function parseWeights(v: unknown): ScoreWeights | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const read = (k: keyof ScoreWeights): number | null => {
    const n = o[k];
    return typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n) : null;
  };
  const rank = read("rank");
  const comments = read("comments");
  const competitor = read("competitor");
  if (rank === null || comments === null || competitor === null || rank + comments + competitor === 0) return null;
  return { rank, comments, competitor };
}

export function weightsOf(v: unknown): ScoreWeights {
  return parseWeights(v) ?? DEFAULT_WEIGHTS;
}
