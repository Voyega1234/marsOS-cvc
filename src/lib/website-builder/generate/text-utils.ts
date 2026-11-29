/** Small text helpers. Everything the trees carry as text goes through these. */

const CONTROL = new RegExp("[\\u0000-\\u0008\\u000b\\u000c\\u000e-\\u001f\\u007f-\\u009f\\u200b-\\u200d\\ufeff]", "g");

/** NFC, no control or zero-width characters, single spaces, trimmed. Keeps line breaks as "\n". */
export function clean(value: unknown): string {
  if (typeof value !== "string") return "";
  return value
    .normalize("NFC")
    .replace(CONTROL, "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .trim();
}

/** One line of plain text: no markup characters, no line breaks. */
export function plain(value: unknown, max = 200): string {
  return truncate(clean(value).replace(/[<>]/g, "").replace(/\s+/g, " ").trim(), max);
}

/** Text for an `inline` / `rich` field: markup characters become entities. */
export function esc(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** At most `max` characters (code points); a cut ends with an ellipsis. */
export function truncate(value: string, max: number): string {
  const chars = Array.from(value);
  if (chars.length <= max) return value;
  return `${chars.slice(0, Math.max(1, max - 1)).join("").trimEnd()}…`;
}

/** Placeholder text in square brackets. */
export const bracket = (text: string): string => `[${text}]`;

/** First paragraph, cut at a sentence end or a space when it is longer than `max`. */
export function snippet(value: string, max = 160): string {
  const first = (value.split("\n")[0] ?? "").trim();
  const chars = Array.from(first);
  if (chars.length <= max) return first;
  const head = chars.slice(0, max).join("");
  const stop = Math.max(head.lastIndexOf(". "), head.lastIndexOf("。"), head.lastIndexOf("! "), head.lastIndexOf("? "));
  if (stop >= max * 0.5) return head.slice(0, stop + 1).trim();
  const space = head.lastIndexOf(" ");
  return `${(space >= max * 0.5 ? head.slice(0, space) : head).trimEnd()}…`;
}

/** Paragraphs of a text, split on blank lines (or single line breaks). */
export function paragraphs(value: string): string[] {
  return value.split(/\n+/).map((p) => p.trim()).filter((p) => p.length > 0);
}

/** Text that Yoast stores unchanged: no markup, control characters, "%%", percent codes, double or edge spaces. */
export function seoText(value: string, max: number): string {
  const t = plain(value, 10_000).replace(/%(?=%|[a-f0-9]{2})/gi, "").replace(/\s+/g, " ").trim();
  return truncate(t, max).trim();
}
