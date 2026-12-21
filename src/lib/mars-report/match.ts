/**
 * Mars Report: finds which project, website or branch a sentence is about, separately for each source. No AI and no
 * network, runs in the browser. One clear match = used; none or several = the chat asks the user to pick.
 */
import type { SourceId, SourceTarget, SourceTargets } from "./types";

export interface TargetMatch {
  source: SourceId;
  /** exactly one = confident */
  matches: SourceTarget[];
}

// Built from a string: the project's TypeScript target rejects the "u" flag on a regex literal.
const NOT_WORD = new RegExp("[^\\p{L}\\p{M}\\p{N}]+", "gu");

/** lower case, one space between words, no punctuation; Thai marks stay */
export function normName(s: string): string {
  return s.normalize("NFC").toLowerCase().replace(NOT_WORD, " ").trim();
}

const isLatin = (c: string | undefined): boolean => c !== undefined && /[a-z0-9]/.test(c);

/** `needle` inside `hay`; a Latin name must not start or end in the middle of a Latin word ("art" is not in "start"). */
function containsName(hay: string, needle: string): boolean {
  if (!needle) return false;
  for (let i = hay.indexOf(needle); i !== -1; i = hay.indexOf(needle, i + 1)) {
    const end = i + needle.length;
    const startOk = !(isLatin(needle[0]) && isLatin(hay[i - 1]));
    const endOk = !(isLatin(needle[needle.length - 1]) && isLatin(hay[end]));
    if (startOk && endOk) return true;
  }
  return false;
}

export function hostKey(domain: string | undefined): string {
  if (!domain) return "";
  return domain.trim().toLowerCase().replace(/^sc-domain:/, "").replace(/^https?:\/\//, "").replace(/^www\./, "").split(/[/?#:]/)[0];
}

/** words that say nothing about which project is meant */
const FILLER = /^(?:ทั้งหมด|นี้|เรา|ลูกค้า|โปรเจ็?กต์?|โปรเจค|เว็บ(?:ไซต์)?|แบรนด์|the|our|all|project|client|website|site|brand)$/;
const LEAD = /(?:โปรเจ็?กต์|โปรเจ็?ค|ลูกค้า|แบรนด์|เว็บไซต์|เว็บ|สาขา|ของ|project|client|brand|website|site|for|of)\s*[:：]?\s*/gi;
/** where a name ends: the period, a joining word, punctuation */
const STOP = /\s*(?:เดือน|ช่วง|ประจำ|ไตรมาส|สัปดาห์|วันที่|ตั้งแต่|ย้อนหลัง|ล่าสุด|โดย|พร้อม|และ|เทียบ|ในปี|ปี\s?\d|ให้|ด้วย|หน่อย|ครับ|ค่ะ|\d+\s*(?:วัน|เดือน)|\d{4}|\bin\b|\bfrom\b|\bduring\b|\blast\b|\bwith\b|\band\b|[,.;:()"“”\n])[\s\S]*$/i;

/** Phrases that look like the name of a project: what follows "โปรเจค", "ของ", "ลูกค้า", "project"... */
export function namePhrases(text: string): string[] {
  const out: string[] = [];
  LEAD.lastIndex = 0;
  for (let m = LEAD.exec(text); m; m = LEAD.exec(text)) {
    let rest = text.slice(m.index + m[0].length);
    // "ของโปรเจค Example" : the name follows the second word
    rest = rest.replace(/^(?:โปรเจ็?กต์|โปรเจ็?ค|ลูกค้า|แบรนด์|เว็บไซต์|เว็บ|สาขา|project|client|brand)\s*[:：]?\s*/i, "");
    const phrase = normName(rest.replace(STOP, ""));
    if (phrase.length >= 3 && !FILLER.test(phrase) && !out.includes(phrase)) out.push(phrase);
  }
  return out;
}

function scoreTarget(t: SourceTarget, text: string, rawText: string, phrases: string[]): number {
  let score = 0;
  const name = normName(t.name);
  if (name.length >= 2 && containsName(text, name)) score = Math.max(score, 100 + name.length);
  // The same name typed without spaces ("ConvertCake")
  const tight = name.replace(/ /g, "");
  if (tight.length >= 5 && containsName(text.replace(/ /g, ""), tight)) score = Math.max(score, 95 + tight.length);

  const host = hostKey(t.domain);
  if (host) {
    if (rawText.includes(host)) score = Math.max(score, 100 + host.length);
    const label = host.split(".")[0];
    if (label.length >= 4 && containsName(text, normName(label))) score = Math.max(score, 80 + label.length);
    if (label.length >= 4 && phrases.some((p) => p.replace(/ /g, "") === label.replace(/-/g, ""))) score = Math.max(score, 90 + label.length);
  }
  // The user wrote part of the name: "โปรเจค Example" for "Example Shop Co., Ltd."
  for (const p of phrases) if (containsName(name, p)) score = Math.max(score, 60 + p.length);
  return score;
}

/** Targets of one source named in the text, best first; ties stay together because the user must choose. */
export function matchTargets(text: string, targets: SourceTarget[]): SourceTarget[] {
  const norm = normName(text);
  const raw = text.toLowerCase();
  const phrases = namePhrases(text);
  const scored = targets.map((t) => ({ t, s: scoreTarget(t, norm, raw, phrases) })).filter((x) => x.s > 0);
  if (!scored.length) return [];
  const best = Math.max(...scored.map((x) => x.s));
  return scored.filter((x) => x.s === best).map((x) => x.t);
}

/**
 * All sources at once. A website found with certainty in one source also finds the same customer in the others, where
 * the name may be written differently.
 */
export function matchAll(text: string, lists: SourceTargets[]): TargetMatch[] {
  const first = lists.map((l) => ({ source: l.source, matches: matchTargets(text, l.targets) }));
  const hosts = new Set(first.filter((m) => m.matches.length === 1).map((m) => hostKey(m.matches[0].domain)).filter(Boolean));
  const names = new Set(first.filter((m) => m.matches.length === 1).map((m) => normName(m.matches[0].name)));
  return first.map((m, i) => {
    if (m.matches.length === 1) return m;
    const pool = m.matches.length ? m.matches : lists[i].targets;
    const byHost = pool.filter((t) => hosts.has(hostKey(t.domain)));
    if (byHost.length === 1) return { source: m.source, matches: byHost };
    const byName = pool.filter((t) => names.has(normName(t.name)));
    if (byName.length === 1) return { source: m.source, matches: byName };
    return m.matches.length ? m : { source: m.source, matches: byHost };
  });
}

/** Name shown on the report: the one most sources agree on. */
export function subjectOf(targets: SourceTarget[]): string {
  const count = new Map<string, { name: string; n: number }>();
  for (const t of targets) {
    const k = normName(t.name);
    const e = count.get(k);
    if (e) e.n++;
    else count.set(k, { name: t.name, n: 1 });
  }
  let best = { name: "", n: 0 };
  count.forEach((e) => { if (e.n > best.n) best = e; });
  return best.name;
}
