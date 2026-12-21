/**
 * Seeding: the pages of our own website that a reply may link to. Pure, safe in the browser.
 *
 * The model never writes the address itself: it writes [LINK] and the code puts the exact address there,
 * so a link in a reply is always one the team typed in the project (tracking parameters included).
 */
import type { ProjectLink, ReplyVariant } from "./types";

export const MAX_LINKS = 10;
export const MAX_LINK_URL = 500;
const MAX_LINK_LABEL = 120;
export const LINK_MARK = "[LINK]";
const MARK_RE = /\[\s*LINK\s*\]/gi;

/** The address exactly as typed when it is a plain http(s) one, else null. */
export function linkUrl(v: unknown): string | null {
  const t = typeof v === "string" ? v.trim() : "";
  if (!t || t.length > MAX_LINK_URL || /[\s<>"]/.test(t)) return null;
  try {
    const u = new URL(t);
    if ((u.protocol !== "http:" && u.protocol !== "https:") || u.username || u.password || !u.hostname.includes(".")) return null;
    return t;
  } catch {
    return null;
  }
}

/** Links from a form or from the database: valid addresses only, no duplicates, capped. */
export function cleanLinks(v: unknown): ProjectLink[] {
  if (!Array.isArray(v)) return [];
  const out: ProjectLink[] = [];
  for (const raw of v) {
    if (out.length >= MAX_LINKS) break;
    const o = raw as { url?: unknown; label?: unknown } | null;
    const url = linkUrl(o?.url);
    if (!url || out.some((l) => l.url === url)) continue;
    out.push({ url, label: typeof o?.label === "string" ? o.label.replace(/\s+/g, " ").trim().slice(0, MAX_LINK_LABEL) : "" });
  }
  return out;
}

/** The links kept beside the score weights in SdProject.scoreWeights. */
export function linksOf(scoreWeights: unknown): ProjectLink[] {
  return cleanLinks((scoreWeights as { links?: unknown } | null | undefined)?.links);
}

/** The form text: one link per line, "https://... | what the page is about". Bad lines come back in `bad`. */
export function parseLinkLines(text: string): { links: ProjectLink[]; bad: string[] } {
  const bad: string[] = [];
  const rows: ProjectLink[] = [];
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim();
    if (!t) continue;
    const at = t.indexOf("|");
    const url = linkUrl(at < 0 ? t : t.slice(0, at));
    if (url) rows.push({ url, label: at < 0 ? "" : t.slice(at + 1).trim() });
    else bad.push(t);
  }
  return { links: cleanLinks(rows), bad };
}

export function formatLinkLines(links: ProjectLink[]): string {
  return links.map((l) => (l.label ? `${l.url} | ${l.label}` : l.url)).join("\n");
}

/** The project link that stands in a text. The longest one wins, so a home page never hides a deeper page. */
export function linkInText(text: string | null | undefined, links: ProjectLink[]): string | null {
  if (!text) return null;
  return links.map((l) => l.url).filter((u) => text.includes(u)).sort((a, b) => b.length - a.length)[0] ?? null;
}

/**
 * Puts the link into the replies that speak for the brand. "helpful" stays without a link.
 * A reply where the model forgot the mark gets the link on a line of its own; a second mark is dropped.
 */
export function placeLink(variants: ReplyVariant[], url: string | null): ReplyVariant[] {
  return variants.map((v) => {
    const parts = v.text.split(MARK_RE);
    if (!url || v.tone === "helpful") {
      return parts.length === 1 ? v : { ...v, text: tidy(parts.join(" ")) };
    }
    if (parts.length === 1) return v.text.includes(url) ? v : { ...v, text: `${v.text.trimEnd()}\n${url}` };
    const [head, ...rest] = parts;
    const tail = rest.join(" ");
    // Spaces around the address: Thai has none between words, and a site would read the next word as part of the link.
    const before = head === "" || /\s$/.test(head) ? "" : " ";
    const after = tail === "" || /^\s/.test(tail) ? "" : " ";
    return { ...v, text: `${tidy(head, false)}${before}${url}${after}${tidy(tail, false)}`.trim() };
  });
}

function tidy(s: string, trim = true): string {
  const t = s.replace(/[ \t]{2,}/g, " ");
  return trim ? t.trim() : t;
}
