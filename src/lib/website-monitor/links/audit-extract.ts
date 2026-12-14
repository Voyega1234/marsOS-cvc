/** Website Monitor, site audit: the facts one HTML page gives to the rules. Pure, never throws. */
import { parse, type HTMLElement, type Node } from "node-html-parser";
import {
  MAX_FACT_TEXT,
  MAX_HREFLANG,
  MAX_IMAGES_NO_ALT_LISTED,
  MAX_MIXED_LISTED,
  MAX_RESOURCES_PER_PAGE,
  type HtmlCrawlFacts,
  type NonLinkArea,
  type PageFacts,
} from "./audit-model";
import { IMG_HAS_ALT, IMG_HAS_DIMENSIONS, IMG_HAS_SRCSET, OG_DESCRIPTION, OG_IMAGE, OG_TITLE, OG_URL, TW_CARD, TW_DESCRIPTION, TW_IMAGE, TW_TITLE } from "./crawler-types";
import { normalizeUrl } from "./url";

/** The visible text of a page is cut here before it is counted. */
const MAX_VISIBLE_TEXT_CHARS = 200_000;
const MAX_SCHEMA_TYPES = 10;
const MAX_SCHEMA_TYPE_CHARS = 60;

function emptyFacts(): PageFacts {
  return {
    title: null,
    description: null,
    h1: null,
    h1Count: 0,
    canonical: null,
    noindex: false,
    nofollow: false,
    ogUrl: null,
    hreflang: [],
    imagesNoAlt: [],
    imagesNoAltCount: 0,
    mixedContent: [],
    resources: [],
  };
}

function cleanText(s: string | null | undefined): string | null {
  const t = (s ?? "").replace(/\s+/g, " ").trim();
  if (!t) return null;
  return t.length > MAX_FACT_TEXT ? t.slice(0, MAX_FACT_TEXT) : t;
}

function attr(el: HTMLElement, name: string): string | null {
  const v = el.getAttribute(name);
  return v === undefined || v === null ? null : v;
}

function relTokens(el: HTMLElement): string[] {
  return (attr(el, "rel") ?? "").toLowerCase().split(/\s+/).filter(Boolean);
}

/** The first URL of a `data-src` value (it may be a srcset-like list). */
function firstUrlOf(value: string): string {
  return value.trim().split(/[\s,]+/)[0] ?? "";
}

function isDecorative(img: HTMLElement): boolean {
  const role = (attr(img, "role") ?? "").trim().toLowerCase();
  if (role === "presentation" || role === "none") return true;
  if ((attr(img, "aria-hidden") ?? "").trim().toLowerCase() === "true") return true;
  if ((attr(img, "width") ?? "").trim() === "1" || (attr(img, "height") ?? "").trim() === "1") return true;
  return false;
}

/**
 * Reads one page. `xRobotsTag` is the X-Robots-Tag response header (or null). URLs are resolved against `<base href>`
 * when the page has one, otherwise against `pageUrl`. Broken HTML gives empty facts.
 */
export function extractPageFacts(html: string, pageUrl: string, xRobotsTag: string | null): PageFacts {
  try {
    return read(html, pageUrl, xRobotsTag);
  } catch {
    return emptyFacts();
  }
}

function read(html: string, pageUrl: string, xRobotsTag: string | null): PageFacts {
  const facts = emptyFacts();
  const root = parse(html);

  let base = pageUrl;
  const baseHref = root.querySelector("base[href]")?.getAttribute("href");
  if (baseHref) base = normalizeUrl(baseHref, pageUrl) ?? pageUrl;

  facts.title = cleanText(root.querySelector("title")?.text);

  const h1s = root.querySelectorAll("h1");
  facts.h1Count = h1s.length;
  facts.h1 = h1s.length ? cleanText(h1s[0].text) : null;

  // Robots directives.
  const directives: string[] = [];
  if (xRobotsTag) directives.push(xRobotsTag);
  for (const m of root.querySelectorAll("meta")) {
    const name = (attr(m, "name") ?? "").trim().toLowerCase();
    const content = attr(m, "content");
    if (content === null) continue;
    if (name === "robots" || name === "googlebot") directives.push(content);
    if (name === "description" && facts.description === null) facts.description = cleanText(content);
    if ((attr(m, "property") ?? "").trim().toLowerCase() === "og:url" && facts.ogUrl === null) {
      facts.ogUrl = normalizeUrl(content, base);
    }
  }
  for (const d of directives) {
    for (const part of d.toLowerCase().split(",")) {
      const token = part.trim();
      if (token === "noindex" || token === "none") facts.noindex = true;
      if (token === "nofollow" || token === "none") facts.nofollow = true;
    }
  }

  // Canonical and hreflang.
  for (const l of root.querySelectorAll("link")) {
    const rels = relTokens(l);
    const href = attr(l, "href");
    if (!href) continue;
    if (rels.includes("canonical") && facts.canonical === null) {
      facts.canonical = normalizeUrl(href, base);
    } else if (rels.includes("alternate") && attr(l, "hreflang") && facts.hreflang.length < MAX_HREFLANG) {
      const url = normalizeUrl(href, base);
      const lang = (attr(l, "hreflang") ?? "").trim().toLowerCase();
      if (url && lang) facts.hreflang.push({ lang, url });
    }
  }

  // Resources and the things derived from them.
  const seen = new Set<string>();
  const addResource = (url: string, area: NonLinkArea) => {
    if (facts.resources.length >= MAX_RESOURCES_PER_PAGE) return;
    const key = `${area}|${url}`;
    if (seen.has(key)) return;
    seen.add(key);
    facts.resources.push({ url, area });
  };
  const isHttps = pageUrl.startsWith("https://");
  const mixed = new Set<string>();
  const noteMixed = (url: string) => {
    if (isHttps && url.startsWith("http://") && mixed.size < MAX_MIXED_LISTED) mixed.add(url);
  };
  const noAlt = new Set<string>();
  // IMG_HAS_* bits per image URL; the bits of the several tags of one URL are ANDed.
  const imageFlags = new Map<string, number>();

  for (const img of root.querySelectorAll("img")) {
    const src = (attr(img, "src") ?? "").trim();
    let raw = src;
    if (!raw || /^data:/i.test(raw)) {
      const lazy = firstUrlOf(attr(img, "data-src") ?? "");
      raw = lazy && !/^data:/i.test(lazy) ? lazy : "";
    }
    if (!raw) continue;
    const url = normalizeUrl(raw, base);
    if (!url) continue;
    addResource(url, "image");
    noteMixed(url);
    // A decorative image never counts as missing its alt; any other image does when its alt is empty.
    const missingAlt = !isDecorative(img) && (attr(img, "alt") ?? "").trim() === "";
    if (missingAlt) noAlt.add(url);
    const flags = imageFlagsOf(img, !missingAlt);
    const known = imageFlags.get(url);
    imageFlags.set(url, known === undefined ? flags : known & flags);
  }
  for (const res of facts.resources) {
    if (res.area !== "image") continue;
    const flags = imageFlags.get(res.url);
    if (flags !== undefined) res.flags = flags;
  }
  facts.imagesNoAltCount = noAlt.size;
  facts.imagesNoAlt = Array.from(noAlt).slice(0, MAX_IMAGES_NO_ALT_LISTED);

  for (const s of root.querySelectorAll("script[src]")) {
    const raw = (attr(s, "src") ?? "").trim();
    if (!raw) continue;
    const url = normalizeUrl(raw, base);
    if (!url) continue;
    addResource(url, "script");
    noteMixed(url);
  }
  for (const l of root.querySelectorAll("link")) {
    if (!relTokens(l).includes("stylesheet")) continue;
    const raw = (attr(l, "href") ?? "").trim();
    if (!raw) continue;
    const url = normalizeUrl(raw, base);
    if (!url) continue;
    addResource(url, "style");
    noteMixed(url);
  }
  if (facts.canonical && facts.canonical !== pageUrl) addResource(facts.canonical, "canonical");
  for (const h of facts.hreflang) if (h.url !== pageUrl) addResource(h.url, "hreflang");

  facts.mixedContent = Array.from(mixed);

  // The Crawler facts are an extra: when reading them fails, the facts above still stand.
  try {
    facts.crawl = readCrawlFacts(root, html, imageFlags.size);
  } catch {
    // no crawl facts for this page
  }
  return facts;
}

/** IMG_HAS_* bits of one `<img>` tag; `hasAlt` is decided by the caller with the rule of the no-alt count. */
function imageFlagsOf(img: HTMLElement, hasAlt: boolean): number {
  let flags = hasAlt ? IMG_HAS_ALT : 0;
  if ((attr(img, "width") ?? "").trim() !== "" && (attr(img, "height") ?? "").trim() !== "") flags |= IMG_HAS_DIMENSIONS;
  if ((attr(img, "srcset") ?? "").trim() !== "") {
    flags |= IMG_HAS_SRCSET;
  } else {
    const parent = img.parentNode as HTMLElement | null;
    if (parent && parent.tagName && parent.tagName.toUpperCase() === "PICTURE") {
      if (parent.querySelectorAll("source").some((s) => (attr(s, "srcset") ?? "").trim() !== "")) flags |= IMG_HAS_SRCSET;
    }
  }
  return flags;
}

// ---------------------------------------------------------------------------
// Crawler facts
// ---------------------------------------------------------------------------

const SKIPPED_TEXT_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "SVG", "HEAD"]);

/** Text nodes of the body in document order, joined by spaces, without script / style / noscript / template / svg, capped. */
function visibleText(root: HTMLElement): string {
  const start = root.querySelector("body") ?? root;
  const parts: string[] = [];
  let length = 0;
  const stack: Node[] = [start];
  while (stack.length && length < MAX_VISIBLE_TEXT_CHARS) {
    const node = stack.pop() as Node;
    if (node.nodeType === 3) {
      const t = node.text.replace(/\s+/g, " ").trim();
      if (t) {
        parts.push(t);
        length += t.length + 1;
      }
    } else if (node.nodeType === 1) {
      const el = node as HTMLElement;
      if (el !== start && SKIPPED_TEXT_TAGS.has((el.tagName || "").toUpperCase())) continue;
      for (let i = el.childNodes.length - 1; i >= 0; i--) stack.push(el.childNodes[i]);
    }
  }
  const text = parts.join(" ");
  return text.length > MAX_VISIBLE_TEXT_CHARS ? text.slice(0, MAX_VISIBLE_TEXT_CHARS) : text;
}

type WordSegmenter = { segment(input: string): Iterable<{ isWordLike?: boolean }> };
let segmenter: WordSegmenter | null | undefined;

function wordSegmenter(): WordSegmenter | null {
  if (segmenter !== undefined) return segmenter;
  try {
    const Ctor = (Intl as unknown as { Segmenter?: new (locale: string, options: { granularity: string }) => WordSegmenter }).Segmenter;
    segmenter = Ctor ? new Ctor("th", { granularity: "word" }) : null;
  } catch {
    segmenter = null;
  }
  return segmenter;
}

const THAI_LETTER = /[\u0E00-\u0E7F]/g;

/** Words without a segmenter: tokens split by spaces that hold no Thai letter, plus one word per 4 Thai letters. */
function countWordsFallback(text: string): number {
  const thai = (text.match(THAI_LETTER) ?? []).length;
  let tokens = 0;
  for (const token of text.split(/\s+/)) if (token && !/[\u0E00-\u0E7F]/.test(token)) tokens++;
  return tokens + Math.round(thai / 4);
}

/** Words of a text. Thai has no spaces between words, so a word segmenter counts them; without one an estimate is used. */
export function countWords(text: string): number {
  if (!text) return 0;
  const seg = wordSegmenter();
  if (seg) {
    try {
      let n = 0;
      for (const s of Array.from(seg.segment(text))) if (s.isWordLike) n++;
      return n;
    } catch {
      // fall through to the estimate
    }
  }
  return countWordsFallback(text);
}

function addSchemaType(into: Set<string>, value: unknown): void {
  if (typeof value !== "string") return;
  const t = value.trim().slice(0, MAX_SCHEMA_TYPE_CHARS);
  if (t && into.size < MAX_SCHEMA_TYPES) into.add(t);
}

/** `@type` of an object of a JSON-LD document, and of the entries of its `@graph`. */
function walkJsonLd(node: unknown, into: Set<string>, depth: number): void {
  if (Array.isArray(node)) {
    for (const item of node) walkJsonLd(item, into, depth);
    return;
  }
  if (!node || typeof node !== "object") return;
  const o = node as Record<string, unknown>;
  const type = o["@type"];
  if (Array.isArray(type)) for (const t of type) addSchemaType(into, t);
  else addSchemaType(into, type);
  // `@graph` holds the real entities of most CMS output; it is not followed deeper than one level of nesting.
  if (depth < 2 && o["@graph"] !== undefined) walkJsonLd(o["@graph"], into, depth + 1);
}

function schemaTypesOf(root: HTMLElement): string[] {
  const found = new Set<string>();
  for (const s of root.querySelectorAll("script")) {
    if ((attr(s, "type") ?? "").trim().toLowerCase() !== "application/ld+json") continue;
    const raw = s.rawText;
    try {
      walkJsonLd(JSON.parse(raw), found, 0);
    } catch {
      for (const m of Array.from(raw.matchAll(/"@type"\s*:\s*(?:"([^"]+)"|\[([^\]]*)\])/g))) {
        if (m[1] !== undefined) addSchemaType(found, m[1]);
        else for (const q of Array.from((m[2] ?? "").matchAll(/"([^"]+)"/g))) addSchemaType(found, q[1]);
      }
    }
  }
  for (const el of root.querySelectorAll("[itemtype]")) {
    const m = /^https?:\/\/(?:www\.)?schema\.org\/(.+?)\/?$/i.exec((attr(el, "itemtype") ?? "").trim());
    if (m) addSchemaType(found, m[1].split("/").pop());
  }
  return Array.from(found);
}

const OG_BITS: Record<string, number> = { "og:title": OG_TITLE, "og:description": OG_DESCRIPTION, "og:image": OG_IMAGE, "og:url": OG_URL };
const TW_BITS: Record<string, number> = { "twitter:card": TW_CARD, "twitter:title": TW_TITLE, "twitter:description": TW_DESCRIPTION, "twitter:image": TW_IMAGE };

function readCrawlFacts(root: HTMLElement, html: string, imageCount: number): HtmlCrawlFacts {
  const text = visibleText(root);

  let og = 0;
  let tw = 0;
  for (const m of root.querySelectorAll("meta")) {
    if ((attr(m, "content") ?? "").trim() === "") continue;
    for (const key of [attr(m, "property"), attr(m, "name")]) {
      const k = (key ?? "").trim().toLowerCase();
      if (OG_BITS[k]) og |= OG_BITS[k];
      if (TW_BITS[k]) tw |= TW_BITS[k];
    }
  }

  let h2Count = 0;
  let emptyHeadings = 0;
  let headingJumps = 0;
  let previous = 0;
  for (const h of root.querySelectorAll("h1,h2,h3,h4,h5,h6")) {
    const level = Number((h.tagName || "").slice(1));
    if (!(level >= 1 && level <= 6)) continue;
    if (level === 2) h2Count++;
    if (previous > 0 && level - previous > 1) headingJumps++;
    previous = level;
    if (h.text.trim() === "" && !h.querySelectorAll("img").some((i) => (attr(i, "alt") ?? "").trim() !== "")) emptyHeadings++;
  }

  const ratio = html.length > 0 ? Math.min(1, text.length / html.length) : 0;
  return {
    words: countWords(text),
    textRatio: Math.round(ratio * 1000) / 1000,
    h2Count,
    emptyHeadings,
    headingJumps,
    schemaTypes: schemaTypesOf(root),
    og,
    tw,
    images: imageCount,
  };
}
