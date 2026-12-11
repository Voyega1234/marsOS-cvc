/** Website Monitor, site audit: the facts one HTML page gives to the rules. Pure, never throws. */
import { parse, type HTMLElement } from "node-html-parser";
import {
  MAX_FACT_TEXT,
  MAX_HREFLANG,
  MAX_IMAGES_NO_ALT_LISTED,
  MAX_MIXED_LISTED,
  MAX_RESOURCES_PER_PAGE,
  type NonLinkArea,
  type PageFacts,
} from "./audit-model";
import { normalizeUrl } from "./url";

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
    if (isDecorative(img)) continue;
    if ((attr(img, "alt") ?? "").trim() === "") {
      noAlt.add(url);
    }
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
  return facts;
}
