import type { ChipTone } from "@/components/ds";
import type { AlertKind } from "@/lib/seeding/alerts/types";

/** Chip colour of each kind of term. */
export const ALERT_KIND_TONE: Record<AlertKind, ChipTone> = {
  brand: "info",
  keyword: "muted",
  url: "warn",
};

/** One term per line, trimmed, blanks dropped, repeats (ignoring case) dropped. */
export function parseTermLines(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const t = raw.trim();
    if (!t) continue;
    const key = t.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
  }
  return out;
}
