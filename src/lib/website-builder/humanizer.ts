/**
 * Humanizer for Website Builder: keeps a generated site from reading or looking machine-made.
 *
 * Two parts:
 *  - humanVoiceRules / humanVoiceReviewRule: instruction text added to the AI prompts, so the model writes plain
 *    copy in the first place.
 *  - stripAiDecoration: the server-side guarantee. Whatever the model answers, emoji, pictographs, decorative
 *    symbols, arrows and em or en dashes never reach a page, a profile value or SEO metadata.
 *
 * Pure functions, no server imports: the generator, the AI operations and the unit tests all use this file.
 */
import type { ProjectLanguage } from "./types";

export interface StripOptions {
  /** "title" keeps a separator ("Page - Company") where a sentence gets a comma. Default "sentence". */
  dash?: "sentence" | "title";
}

/** Private-use sentinels that stand in for HTML tags while the text is cleaned. */
const INLINE = "";
const BLOCK = "";
const INLINE_TAGS: ReadonlySet<string> = new Set(["strong", "em", "b", "i", "span", "a", "s", "u", "sub", "sup"]);

const SP = "[ \\t\\u00a0]*";
const EN_DASH = "\\u2012\\u2013";
const EM_DASH = "\\u2014\\u2015\\u2E3A\\u2E3B\\uFE58";
const ARROW = "\\u2190-\\u21FF\\u27F0-\\u27FF\\u2900-\\u297F\\u2794\\u2798-\\u27AF\\u27B1-\\u27BE\\u2B05-\\u2B0D\\u2B95";
const CONNECT = `[${EN_DASH}${EM_DASH}${ARROW}]\\uFE0F?`;
/** Every pictograph except the legal marks a company really uses. */
const PICTO = "(?![\\u00A9\\u00AE\\u2122])\\p{Extended_Pictographic}";
const MOD = "[\\uFE0E\\uFE0F\\u{1F3FB}-\\u{1F3FF}\\u{E0020}-\\u{E007F}]";
const EMOJI = `(?:[\\u{1F1E6}-\\u{1F1FF}]|${PICTO}${MOD}*(?:\\u200D${PICTO}${MOD}*)*)`;
/** Box drawing, blocks, geometric shapes, misc symbols, dingbats, misc symbols and arrows. "•" and "·" are outside. */
const SYMBOL = "[\\u2500-\\u25FF\\u2600-\\u26FF\\u2700-\\u27BF\\u2B00-\\u2BFF]";
const STRAY = "[\\uFE0E\\uFE0F\\u20E3\\u{1F3FB}-\\u{1F3FF}\\u{E0020}-\\u{E007F}]";
/** Dashes and arrows are connectors: they are replaced by punctuation, not removed like the rest. */
const JUNK = `(?![${EN_DASH}${EM_DASH}${ARROW}])(?:${EMOJI}|${SYMBOL}|${STRAY})`;

const NAMED: Readonly<Record<string, string>> = {
  mdash: "—", ndash: "–", horbar: "―",
  rarr: "→", larr: "←", harr: "↔", uarr: "↑", darr: "↓", rArr: "⇒", lArr: "⇐", hArr: "⇔",
  check: "✓", cross: "✗", starf: "★", star: "☆", hearts: "♥",
};
const NAMED_SRC = `&(${Object.keys(NAMED).join("|")});`;

const TRIGGER = new RegExp(`${CONNECT}|${JUNK}|&#|${NAMED_SRC}|\\*\\*|!!|\\s--\\s`, "u");
const TARGET_CHAR = new RegExp(`^(?:${CONNECT}|${JUNK})$`, "u");
const NAMED_RE = new RegExp(NAMED_SRC, "g");
const NUMERIC_RE = /&#(x[0-9a-fA-F]{1,6}|[0-9]{1,7});/g;
const KEYCAP_RE = new RegExp("([0-9#*])\\uFE0F?\\u20E3", "gu");
const CONNECT_RE = new RegExp(`${SP}(${CONNECT})(?:${SP}${CONNECT})*${SP}`, "gu");
const JUNK_RE = new RegExp(`${SP}${JUNK}(?:${SP}${JUNK})*${SP}`, "gu");
/** Only leftover selectors or modifiers, with no space around them: nothing visible was there. */
const STRAY_ONLY_RE = new RegExp(`^${STRAY}+$`, "u");
const EN_DASH_RE = new RegExp(`^[${EN_DASH}]`, "u");
const ARROW_RE = new RegExp(`^[${ARROW}]`, "u");
const TAG_RE = /<\/?[A-Za-z][^<>]*>/g;
const SENTINEL_RE = /[]/g;
const BOLD_RE = /\*\*(?=\S)([^*\n]*?\S)\*\*/g;
const DIGIT = /[0-9๐-๙]/;
const THAI = /[฀-๿]/;
const SPACE_AT_START = /^[ \t ]/;
const SPACE_AT_END = /[ \t ]$/;

/**
 * The nearest character that counts as text, looking left (step -1) or right (step 1) from `from`. Spaces and
 * inline tags are skipped. "" means a boundary: the start or end of the text, a line break, or a block tag.
 */
function edge(text: string, from: number, step: 1 | -1): string {
  for (let i = from; i >= 0 && i < text.length; i += step) {
    const c = text[i] ?? "";
    if (c === INLINE || c === " " || c === "\t" || c === " ") continue;
    if (c === BLOCK || c === "\n" || c === "\r") return "";
    return c;
  }
  return "";
}

/** True when a space already sits on that side of a match, behind inline tags only ("word <strong>✅ text"). */
function spaceBeyond(text: string, from: number, step: 1 | -1): boolean {
  let i = from;
  while (text[i] === INLINE) i += step;
  const c = text[i];
  return i !== from && (c === " " || c === "\t" || c === " ");
}

function decodeNumeric(match: string, body: string): string {
  const cp = body[0] === "x" || body[0] === "X" ? parseInt(body.slice(1), 16) : parseInt(body, 10);
  if (!Number.isFinite(cp) || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return match;
  const ch = String.fromCodePoint(cp);
  return TARGET_CHAR.test(ch) ? ch : match;
}

/**
 * Removes the decoration a language model adds to copy: emoji, pictographs, check marks, stars and other
 * decorative symbols, arrows, em and en dashes, "**bold**" markers and repeated exclamation marks.
 *
 * - Text without any of these is returned unchanged (the same string).
 * - HTML tags are never altered, so an href keeps every character.
 * - "©", "®", "™", "•", "·", the hyphen and currency signs are kept.
 * - A dash or arrow between digits becomes a hyphen ("9:00 - 18:00"). An en dash becomes a hyphen. An em dash or
 *   arrow between words becomes a comma, or a space after Thai text; at the start or end of a line it is removed.
 */
const SPACE_BEFORE_TAGGED_COMMA = new RegExp(`[ \\t]+(${INLINE}+)(?=,)`, "g");

export function stripAiDecoration(input: string, opts: StripOptions = {}): string {
  if (typeof input !== "string" || input === "") return "";
  if (!TRIGGER.test(input)) return input;
  const title = opts.dash === "title";

  const tags: string[] = [];
  const masked = input.replace(SENTINEL_RE, "").replace(TAG_RE, (tag) => {
    tags.push(tag);
    const name = (/^<\/?([A-Za-z0-9]+)/.exec(tag)?.[1] ?? "").toLowerCase();
    return INLINE_TAGS.has(name) ? INLINE : BLOCK;
  });

  let s = masked
    .replace(NAMED_RE, (m, name: string) => NAMED[name] ?? m)
    .replace(NUMERIC_RE, decodeNumeric)
    .replace(/(\s)--(?=\s)/g, "$1—")
    .replace(KEYCAP_RE, "$1");

  // Emoji and symbols first, so a dash or arrow next to one is judged by the words around it.
  s = s.replace(JUNK_RE, (m: string, offset: number, whole: string) => {
    const prev = edge(whole, offset - 1, -1);
    const next = edge(whole, offset + m.length, 1);
    if (!prev || !next) return "";
    if (/[,;:.!?)\]]/.test(next) || /[(\[]/.test(prev)) return "";
    if (STRAY_ONLY_RE.test(m)) return "";
    return spaceBeyond(whole, offset - 1, -1) || spaceBeyond(whole, offset + m.length, 1) ? "" : " ";
  });

  s = s.replace(CONNECT_RE, (m: string, first: string, offset: number, whole: string) => {
    const prev = edge(whole, offset - 1, -1);
    const next = edge(whole, offset + m.length, 1);
    if (!prev || !next) return "";
    // A range ("9:00 - 18:00", "Mon-Fri") keeps its meaning as a hyphen, with the spacing of the source.
    const hyphen = `${SPACE_AT_START.test(m) ? " " : ""}-${SPACE_AT_END.test(m) ? " " : ""}`;
    if (DIGIT.test(prev) && DIGIT.test(next)) return hyphen;
    if (EN_DASH_RE.test(first)) return hyphen;
    if (/[,;:.!?)\]]/.test(next) || /[(\[]/.test(prev)) return "";
    if (/[,;:.!?]/.test(prev)) return " ";
    if (title && !ARROW_RE.test(first)) return " - ";
    return THAI.test(prev) ? " " : ", ";
  });

  s = s.replace(BOLD_RE, "$1").replace(/!{2,}/g, "!");

  // A dash that opened an inline tag ("Fast <strong>— reliable</strong>") leaves the space before the tag: no space before a comma.
  if (s !== masked) s = s.replace(SPACE_BEFORE_TAGGED_COMMA, "$1");

  if (s === masked) return input;
  let i = 0;
  return s.replace(SENTINEL_RE, () => tags[i++] ?? "").trim();
}

/** stripAiDecoration for a value of unknown type: a string is cleaned, anything else is returned as it is. */
export function stripDecorationIn(value: unknown, opts?: StripOptions): unknown {
  return typeof value === "string" ? stripAiDecoration(value, opts) : value;
}

// ---------- prompt rules ----------

/** Thai phrases that mark machine-written marketing copy. */
export const HYPE_TH: readonly string[] = [
  "ในยุคปัจจุบัน", "ในยุคดิจิทัล", "ในโลกปัจจุบัน", "ครบวงจร", "ครบจบในที่เดียว", "ตอบโจทย์", "ยกระดับ", "ปลดล็อก",
  "ไม่ว่าจะเป็น", "อย่ารอช้า", "ที่คุณไม่ควรพลาด", "ก้าวไปอีกขั้น", "เหนือระดับ", "พลิกโฉม", "มืออาชีพระดับแนวหน้า",
];

/** English words and phrases that mark machine-written marketing copy. */
export const HYPE_EN: readonly string[] = [
  "unlock", "unleash", "elevate", "empower", "seamless", "cutting-edge", "state-of-the-art", "world-class", "game-changer",
  "revolutionize", "tailored solutions", "take your business to the next level", "look no further", "in today's digital age",
  "we are passionate about", "your trusted partner", "one-stop",
];

export type HumanVoiceKind = "copy" | "meta" | "facts";
/** "page" is for an edit of an existing page, where the language is whatever the page already uses. */
export type HumanVoiceLanguage = ProjectLanguage | "page";

const quoted = (list: readonly string[]): string => list.map((w) => `"${w}"`).join(", ");
const hypeLine = (exception: string): string =>
  `- No hype and no filler. Do not use these words and phrases or close variants of them. English: ${quoted(HYPE_EN)}. Thai: ${quoted(HYPE_TH)}. ${exception}`;
const NO_SYMBOLS = "- No emoji, no pictographs and no decorative symbols (check marks, stars, arrows, sparkles), anywhere.";
const NO_DASH = "- No em dash and no en dash. Use a comma, a full stop or a new sentence.";
const THAI_LINE = "- Thai text must read like a Thai copywriter wrote it: natural Thai word order, and no sentence translated word for word from English.";

/**
 * The HUMAN VOICE block of an AI prompt.
 *  - "copy": the words of a page (site copy, chat edits).
 *  - "meta": SEO title and description.
 *  - "facts": company profile values.
 * The block changes how the text reads. It never changes the JSON shape, node ids, allowed tags or length limits.
 */
export function humanVoiceRules(kind: HumanVoiceKind, language: HumanVoiceLanguage): string {
  const thai = language !== "en";
  const lines: string[] = [];
  if (kind === "copy") {
    lines.push("HUMAN VOICE (how the text must read. This never changes the JSON shape, the node ids, the allowed tags or the length limits):");
    if (language === "page") lines.push("- Write in the language the page already uses.");
    lines.push(
      "- Write like a person who works at this company talking to one customer. Say the concrete thing: what the company does, for whom, and how to reach it.",
      "- When there is no detail for a spot, write a shorter plain sentence. Never add a fact, number, year, award, guarantee or claim to fill space.",
      "- Follow the tone of voice in the profile, inside these rules.",
      `${NO_SYMBOLS.slice(0, -1)}, including headings, list items and buttons.`,
      NO_DASH,
      "- At most one exclamation mark on the page, and none in a heading or a button.",
      hypeLine("A listed phrase is allowed only when it is the literal name of a product or service of the company."),
      `- No "not just X, but Y". No question that the next sentence answers. No one-line slogan that repeats the paragraph before it. No list of three written out of habit: list what the company really has, also when that is two or four items.`,
      `- Do not open with "Welcome to" or with the era ("In today's world", "ในยุคปัจจุบัน").`,
      "- A heading names what the section holds, in plain words. A button says the action in two to four words.",
      "- Use <strong> only on a term the visitor must not miss, at most once in a text block.",
      `- No chat leftovers: no "Here is", no note to the reader, no placeholder.`,
    );
  } else if (kind === "meta") {
    lines.push(
      "HUMAN VOICE (how the text must read. This never changes the JSON shape or the length limits):",
      "- Write the title and the description the way a person at the company would: say what the page offers and for whom, in plain words.",
      `- No emoji, no pictographs, no decorative symbols, no em dash, no en dash and no exclamation mark. A plain hyphen or "|" may separate the page name from the company name in the title.`,
      hypeLine("A listed phrase is allowed only when it is the literal name of a product or service of the company."),
      `- Do not start with "Welcome to" and do not end with a slogan.`,
    );
  } else {
    lines.push(
      "HUMAN VOICE (how the values must read. This never changes the JSON shape or the rule to use only stated facts):",
      "- Write every value as a plain statement of fact, the way the owner would say it to a colleague.",
      NO_SYMBOLS,
      NO_DASH,
      hypeLine("Keep such a phrase only when the source uses it as the name of a product or service."),
      "- Services and selling points are short plain phrases without exclamation marks. Their number follows the source: do not pad a list to three.",
    );
  }
  if (thai) lines.push(THAI_LINE);
  return lines.join("\n");
}

/** One instruction for the page review: report text and decoration that look machine-made as findings. */
export function humanVoiceReviewRule(): string {
  return `Also report, as findings with area "copy", text that reads machine-written: hype or filler words (for example ${quoted(HYPE_EN.slice(0, 5))}, ${quoted(HYPE_TH.slice(0, 5))}), "not just X, but Y", a slogan that repeats the paragraph before it, a list of three written out of habit, em or en dashes, and any emoji or decorative symbol in a heading, list item, button or paragraph. In each suggestion give the plain wording to use instead, using only facts from the profile.`;
}
