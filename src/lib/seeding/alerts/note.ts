/**
 * Seeding > Google Alerts: the note a post gets when it comes from Google Alerts. No imports, so the browser export
 * (export.ts) can use it without pulling in the server-side URL classifier.
 */

const MAX_NOTE_TERM = 120;

/** The text cut to at most max characters (whole characters, not UTF-16 halves). */
export function cut(v: string, max: number): string {
  const chars = Array.from(v);
  return chars.length > max ? chars.slice(0, max).join("") : v;
}

/** The note a post gets when it comes from Google Alerts, so the team sees in Seeding where it is from. */
export function alertNote(term: string): string {
  const t = cut(term.trim(), MAX_NOTE_TERM);
  return t ? `จาก Google Alerts (คำ: ${t})` : "จาก Google Alerts";
}
