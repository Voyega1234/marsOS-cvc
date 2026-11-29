/**
 * Strict allow-list text checker and sanitiser (COMPONENT_SCHEMA §5, rules V-051 / V-053).
 * No HTML sanitiser package is installed, so this is a small hand-written scanner. It accepts
 * only the tags and attributes listed in §5 and requires well-formed nesting.
 */

export type TextClass = "plain" | "inline" | "rich";

const INLINE_TAGS: ReadonlySet<string> = new Set(["strong", "em", "b", "i", "br", "span", "a"]);
const RICH_TAGS: ReadonlySet<string> = new Set([
  ...Array.from(INLINE_TAGS), "p", "ul", "ol", "li", "blockquote", "sub", "sup", "s", "u", "h3", "h4",
]);
const VOID_TAGS: ReadonlySet<string> = new Set(["br"]);
/** Elements whose content is dropped, not only the tags, when removing markup. */
const DROP_CONTENT: ReadonlySet<string> = new Set([
  "script", "style", "iframe", "object", "embed", "svg", "template", "noscript", "textarea", "title", "math", "form",
]);
const URL_SCHEMES: ReadonlySet<string> = new Set(["https", "http", "mailto", "tel"]);

function allowedTags(cls: TextClass): ReadonlySet<string> {
  if (cls === "plain") return new Set();
  return cls === "inline" ? INLINE_TAGS : RICH_TAGS;
}

/**
 * URL allow-list: https, http, mailto, tel, relative paths and "#...".
 * `html` is true for an href inside stored HTML, where only the `&amp;` entity is accepted.
 * Protocol-relative ("//host") URLs and any whitespace, control or quote character are rejected.
 */
export function isAllowedUrl(url: string, html = false): boolean {
  if (url.length === 0 || url.length > 2048) return false;
  if (/[\u0000- \u007f-\u009f"'<>`\\]/.test(url)) return false;
  if (html && (/&#/.test(url) || /&(?!amp;)[A-Za-z][A-Za-z0-9]*;/.test(url))) return false;
  const m = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(url);
  if (m) {
    const scheme = (m[1] ?? "").toLowerCase();
    if (!URL_SCHEMES.has(scheme)) return false;
    if (scheme === "http" || scheme === "https") return /^https?:\/\/[^/?#]+/i.test(url);
    return url.length > scheme.length + 1;
  }
  return !url.startsWith("//");
}

interface Attr {
  name: string;
  value: string | null;
}

type Token =
  | { kind: "text"; raw: string }
  | { kind: "comment"; raw: string }
  | { kind: "bogus"; raw: string }
  | { kind: "tag"; raw: string; name: string; closing: boolean; selfClosing: boolean; attrs: Attr[]; malformed: boolean };

const WS = /\s/;
const isLetter = (c: string | undefined): boolean => c !== undefined && /[A-Za-z]/.test(c);

function readTag(src: string, start: number): { token: Token; end: number } {
  let i = start + 1;
  let closing = false;
  if (src[i] === "/") {
    closing = true;
    i++;
  }
  const nameStart = i;
  while (i < src.length && /[A-Za-z0-9:-]/.test(src[i] ?? "")) i++;
  const name = src.slice(nameStart, i).toLowerCase();
  const attrs: Attr[] = [];
  let selfClosing = false;
  for (;;) {
    while (i < src.length && WS.test(src[i] ?? "")) i++;
    if (i >= src.length) {
      return { token: { kind: "tag", raw: src.slice(start), name, closing, selfClosing, attrs, malformed: true }, end: src.length };
    }
    const c = src[i];
    if (c === ">") {
      i++;
      break;
    }
    if (c === "/") {
      if (src[i + 1] === ">") {
        selfClosing = true;
        i += 2;
        break;
      }
      i++;
      continue;
    }
    const aStart = i;
    while (i < src.length && !/[\s"'<>/=]/.test(src[i] ?? "")) i++;
    if (i === aStart) i++; // stray quote, '<' or '=': skip it so the loop always advances
    const aName = src.slice(aStart, i).toLowerCase();
    let j = i;
    while (j < src.length && WS.test(src[j] ?? "")) j++;
    let value: string | null = null;
    if (src[j] === "=") {
      j++;
      while (j < src.length && WS.test(src[j] ?? "")) j++;
      const q = src[j];
      if (q === '"' || q === "'") {
        const close = src.indexOf(q, j + 1);
        if (close === -1) {
          return { token: { kind: "tag", raw: src.slice(start), name, closing, selfClosing, attrs, malformed: true }, end: src.length };
        }
        value = src.slice(j + 1, close);
        j = close + 1;
      } else {
        const vStart = j;
        while (j < src.length && !/[\s>]/.test(src[j] ?? "")) j++;
        value = src.slice(vStart, j);
      }
      i = j;
    }
    if (aName) attrs.push({ name: aName, value });
  }
  return { token: { kind: "tag", raw: src.slice(start, i), name, closing, selfClosing, attrs, malformed: false }, end: i };
}

function tokenize(src: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const lt = src.indexOf("<", i);
    if (lt === -1) {
      out.push({ kind: "text", raw: src.slice(i) });
      break;
    }
    if (lt > i) out.push({ kind: "text", raw: src.slice(i, lt) });
    const next = src[lt + 1];
    if (src.startsWith("<!--", lt)) {
      const close = src.indexOf("-->", lt + 4);
      const end = close === -1 ? src.length : close + 3;
      out.push({ kind: "comment", raw: src.slice(lt, end) });
      i = end;
    } else if (next === "!" || next === "?") {
      const close = src.indexOf(">", lt);
      const end = close === -1 ? src.length : close + 1;
      out.push({ kind: "bogus", raw: src.slice(lt, end) });
      i = end;
    } else if (isLetter(next) || (next === "/" && isLetter(src[lt + 2]))) {
      const { token, end } = readTag(src, lt);
      out.push(token);
      i = end;
    } else {
      out.push({ kind: "text", raw: "<" });
      i = lt + 1;
    }
  }
  return out;
}

const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

function attrViolations(tagName: string, attrs: Attr[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const a of attrs) {
    if (seen.has(a.name)) out.push(`attr-dup:${a.name}`);
    seen.add(a.name);
    if (tagName !== "a") {
      out.push(`attr:${a.name}`);
    } else if (a.name === "href") {
      if (a.value === null || !isAllowedUrl(a.value, true)) out.push("url:href");
    } else if (a.name === "target") {
      if (a.value !== "_blank") out.push("attr:target");
    } else {
      out.push(`attr:${a.name}`);
    }
  }
  return out;
}

/** Violations of the §5 allow-list; an empty array means the text is clean. */
export function findTextViolations(input: string, cls: TextClass): string[] {
  const allowed = allowedTags(cls);
  const out: string[] = [];
  const stack: string[] = [];
  for (const t of tokenize(input)) {
    if (t.kind === "text") {
      if (CONTROL.test(t.raw)) out.push("control-char");
    } else if (t.kind === "comment") {
      out.push("comment");
    } else if (t.kind === "bogus") {
      out.push("markup-declaration");
    } else if (t.malformed) {
      out.push(`malformed:${t.name}`);
    } else if (!allowed.has(t.name)) {
      out.push(`tag:${t.name}`);
    } else if (t.closing) {
      if (t.attrs.length > 0) out.push(`attr-on-close:${t.name}`);
      if (VOID_TAGS.has(t.name) || stack.pop() !== t.name) out.push(`unbalanced:${t.name}`);
    } else {
      out.push(...attrViolations(t.name, t.attrs));
      if (VOID_TAGS.has(t.name)) continue;
      if (t.selfClosing) out.push(`self-closing:${t.name}`);
      else stack.push(t.name);
    }
  }
  for (const open of stack) out.push(`unclosed:${open}`);
  return out;
}

export interface SanitizeResult {
  value: string;
  /** What was removed, for the W-051 report. */
  removed: string[];
}

/**
 * Removes everything that is not on the allow-list (AI and import input). Output is always clean:
 * removal can glue text into new markup ("<<b>b>"), so passes repeat until nothing is left to remove
 * and the result is empty if that does not converge.
 */
export function sanitizeText(input: string, cls: TextClass): SanitizeResult {
  const removed: string[] = [];
  let value = input;
  for (let pass = 0; pass < 8; pass++) {
    const r = sanitizePass(value, cls);
    removed.push(...r.removed);
    value = r.value;
    if (r.removed.length === 0 && findTextViolations(value, cls).length === 0) return { value, removed };
  }
  removed.push("unsanitisable");
  return { value: "", removed };
}

function sanitizePass(input: string, cls: TextClass): SanitizeResult {
  const allowed = allowedTags(cls);
  const removed: string[] = [];
  const tokens = tokenize(input);
  let out = "";
  const stack: { name: string; emitted: boolean }[] = [];
  let skipUntil: string | null = null;

  for (const t of tokens) {
    if (skipUntil !== null) {
      if (t.kind === "tag" && t.closing && t.name === skipUntil) skipUntil = null;
      continue;
    }
    if (t.kind === "text") {
      out += t.raw.replace(new RegExp(CONTROL.source, "g"), "");
      continue;
    }
    if (t.kind === "comment" || t.kind === "bogus") {
      removed.push(t.kind);
      continue;
    }
    if (t.malformed) {
      removed.push(`malformed:${t.name}`);
      continue;
    }
    if (!allowed.has(t.name)) {
      removed.push(`tag:${t.name}`);
      if (!t.closing && !t.selfClosing && DROP_CONTENT.has(t.name)) skipUntil = t.name;
      continue;
    }
    if (t.closing) {
      const at = stack.map((s) => s.name).lastIndexOf(t.name);
      if (at === -1 || VOID_TAGS.has(t.name)) {
        removed.push(`unbalanced:${t.name}`);
        continue;
      }
      while (stack.length > at) {
        const s = stack.pop();
        if (s?.emitted) out += `</${s.name}>`;
      }
      continue;
    }
    // Allowed opening tag: keep only allow-listed attributes.
    let attrText = "";
    let keep = true;
    const seen = new Set<string>();
    for (const a of t.attrs) {
      const dup = seen.has(a.name);
      seen.add(a.name);
      if (t.name === "a" && a.name === "href" && !dup) {
        if (a.value !== null && isAllowedUrl(a.value, true)) attrText += ` href="${a.value}"`;
        else {
          removed.push("url:href");
          keep = false; // a link without a safe href is unwrapped
        }
      } else if (t.name === "a" && a.name === "target" && a.value === "_blank" && !dup) {
        attrText += ` target="_blank"`;
      } else {
        removed.push(`attr:${a.name}`);
      }
    }
    if (VOID_TAGS.has(t.name)) {
      out += `<${t.name}>`;
      continue;
    }
    if (keep) out += `<${t.name}${attrText}>`;
    stack.push({ name: t.name, emitted: keep });
  }
  while (stack.length > 0) {
    const s = stack.pop();
    if (s?.emitted) out += `</${s.name}>`;
  }
  return { value: out, removed };
}
