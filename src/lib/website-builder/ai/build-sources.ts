/**
 * Prepares the project sources for the site-build prompts. Pure: no database, no network.
 *
 * Every Word document numbers its own sections from S1, so the documents are renumbered here with one
 * counter. The model then points at a section with a single reference (S7) that is unique in the project.
 */
import { CHANNEL_KINDS } from "../sources/types";
import type { ChannelKind, ChannelLinks } from "../sources/types";
import { channelValue } from "./blueprint/compile";
import { youtubeId } from "./blueprint/validate";

export const BUILD_SOURCE_LIMITS = { totalChars: 60_000, pageChars: 30_000, maxRefs: 999 } as const;

export interface NumberedSources {
  /** All documents as one text, sections marked `## [S<n>] heading`. */
  text: string;
  /** Section reference -> the text of that section (heading line and body). */
  refs: Map<string, string>;
  /** True when some source text did not fit. */
  truncated: boolean;
}

const MARKER = /^## \[S\d{1,4}\](.*)$/;

interface RawSection {
  heading: string;
  body: string[];
}

function splitSections(name: string, text: string): RawSection[] {
  const out: RawSection[] = [];
  let current: RawSection | null = null;
  for (const line of text.split(/\r?\n/)) {
    const m = MARKER.exec(line);
    if (m) {
      current = { heading: (m[1] ?? "").trim(), body: [] };
      out.push(current);
      continue;
    }
    if (!current) {
      if (!line.trim()) continue;
      current = { heading: name, body: [] };
      out.push(current);
    }
    current.body.push(line);
  }
  return out;
}

/** Joins the documents into one text with project-wide section numbers, cut to `maxChars`. */
export function numberSources(docs: ReadonlyArray<{ name: string; text: string }>, maxChars: number = BUILD_SOURCE_LIMITS.totalChars): NumberedSources {
  const parts: string[] = [];
  const refs = new Map<string, string>();
  let used = 0;
  let n = 0;
  let truncated = false;

  outer: for (const doc of docs) {
    const sections = splitSections(doc.name, doc.text);
    if (!sections.length) continue;
    const fileLine = `# File: ${doc.name}`;
    if (used + fileLine.length + 1 > maxChars) {
      truncated = true;
      break;
    }
    parts.push(fileLine);
    used += fileLine.length + 1;
    for (const sec of sections) {
      if (n >= BUILD_SOURCE_LIMITS.maxRefs) {
        truncated = true;
        break outer;
      }
      const ref = `S${n + 1}`;
      const head = sec.heading ? `## [${ref}] ${sec.heading}` : `## [${ref}]`;
      const room = maxChars - used - head.length - 1;
      // Too little room left for a header and a useful piece of body.
      if (room < 40) {
        truncated = true;
        break outer;
      }
      let body = sec.body.join("\n").trim();
      if (body.length > room) {
        body = body.slice(0, room).trimEnd();
        truncated = true;
      }
      const block = body ? `${head}\n${body}` : head;
      n += 1;
      parts.push(block);
      refs.set(ref, block);
      used += block.length + 1;
    }
  }
  return { text: parts.join("\n"), refs, truncated };
}

/** The source text for one page: the sections its plan refers to, or the start of everything when it refers to none. */
export function sourcesForPage(numbered: NumberedSources, refs: readonly string[], max: number = BUILD_SOURCE_LIMITS.pageChars): string {
  const seen = new Set<string>();
  const parts: string[] = [];
  let used = 0;
  for (const ref of refs) {
    if (seen.has(ref)) continue;
    seen.add(ref);
    const block = numbered.refs.get(ref);
    if (!block) continue;
    if (used + block.length + 2 > max) {
      const room = max - used - 2;
      if (room > 200) parts.push(block.slice(0, room));
      break;
    }
    parts.push(block);
    used += block.length + 2;
  }
  if (!parts.length) return numbered.text.slice(0, max);
  return parts.join("\n\n");
}

const URL_RE = /https?:\/\/[^\s<>"')\]]+/g;

/** Every http(s) URL written in the texts, with trailing punctuation removed. */
export function collectUrls(texts: readonly string[]): Set<string> {
  const out = new Set<string>();
  for (const t of texts) {
    if (typeof t !== "string") continue;
    for (const m of t.match(URL_RE) ?? []) {
      const url = m.replace(/[.,;:!?]+$/, "");
      if (url.length > 10) out.add(url);
    }
  }
  return out;
}

const isHttp = (v: string): boolean => /^https?:\/\//i.test(v);

/** The http(s) values stored in the channels. */
export function channelUrls(ch: ChannelLinks): string[] {
  return [...ch.youtube, ch.youtubeChannel, ch.facebook, ch.instagram, ch.tiktok, ch.line, ch.mapUrl].filter((v) => typeof v === "string" && isHttp(v));
}

/** URLs a button may point at: only ones the owner wrote in a source, the note or the channels. */
export function allowedUrlsOf(sourceTexts: readonly string[], ch: ChannelLinks): Set<string> {
  const out = collectUrls(sourceTexts);
  for (const u of channelUrls(ch)) out.add(u);
  return out;
}

/** YouTube videos the site may embed: video id -> the first URL seen for it. Channel videos come first. */
export function allowedVideos(ch: ChannelLinks, urls: Iterable<string>): Map<string, string> {
  const out = new Map<string, string>();
  for (const u of ch.youtube.concat(Array.from(urls))) {
    const id = youtubeId(u);
    if (id && !out.has(id)) out.set(id, u);
  }
  return out;
}

/** Channel kinds that have a link, so a `channel:<kind>` button can work. */
export function availableChannelKinds(ch: ChannelLinks): ChannelKind[] {
  return CHANNEL_KINDS.filter((k) => Boolean(channelValue(ch, k)?.url));
}

/** Contact values as plain lines, for visible text only. */
export function contactText(ch: ChannelLinks): string {
  const lines: string[] = [];
  if (ch.phones.length) lines.push(`Phone: ${ch.phones.join(", ")}`);
  if (ch.emails.length) lines.push(`Email: ${ch.emails.join(", ")}`);
  if (ch.address) lines.push(`Address: ${ch.address}`);
  return lines.join("\n");
}
