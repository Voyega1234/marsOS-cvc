/**
 * Seeding: cleans the brand and competitor lists, whether they come from a form or from the database. Pure.
 */
import { MAX_COMPETITORS, type Competitor } from "./types";

const MAX_COMPETITOR_NAME = 100;
const MAX_ALIASES = 10;
const MAX_ALIAS = 100;

function aliasList(v: unknown, taken: string[]): string[] {
  const out: string[] = [];
  const seen = new Set(taken.map((t) => t.toLowerCase()));
  if (!Array.isArray(v)) return out;
  for (const a of v) {
    if (out.length >= MAX_ALIASES) break;
    const t = typeof a === "string" ? a.trim().slice(0, MAX_ALIAS) : "";
    if (!t || seen.has(t.toLowerCase())) continue;
    seen.add(t.toLowerCase());
    out.push(t);
  }
  return out;
}

/** Other spellings of the own brand: trimmed, no empty or duplicate names, capped. */
export function cleanAliases(v: unknown): string[] {
  return aliasList(v, []);
}

/** Competitors from user input or from the database: trimmed, no empty names, no duplicates (case-insensitive), capped. */
export function cleanCompetitors(v: unknown): Competitor[] {
  if (!Array.isArray(v)) return [];
  const out: Competitor[] = [];
  const seen = new Set<string>();
  for (const raw of v) {
    if (out.length >= MAX_COMPETITORS) break;
    const o = (typeof raw === "string" ? { name: raw } : raw) as { name?: unknown; aliases?: unknown } | null;
    if (!o || typeof o !== "object") continue;
    const name = typeof o.name === "string" ? o.name.trim().slice(0, MAX_COMPETITOR_NAME) : "";
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    out.push({ name, aliases: aliasList(o.aliases, [name]) });
  }
  return out;
}
