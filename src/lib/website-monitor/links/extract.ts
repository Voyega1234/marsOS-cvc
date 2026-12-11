/** Website Monitor layer 2: links out of one HTML page. Pure. */
import { parse, type HTMLElement } from "node-html-parser";
import type { LinkArea } from "./types";
import { normalizeUrl, shouldSkipUrl } from "./url";

export const MAX_ANCHOR_LENGTH = 80;

export interface ExtractedLink {
  /** Normalised absolute URL. */
  url: string;
  /** Text of the first link to this URL on the page, trimmed to 80 characters. */
  anchor: string;
  area: LinkArea;
}

/** The nearest nav/header/footer/main/article ancestor decides: main and article = content, nav and header = menu. */
export function areaOf(el: HTMLElement): LinkArea {
  for (let n = el.parentNode as HTMLElement | null; n; n = n.parentNode as HTMLElement | null) {
    const tag = (n.rawTagName || "").toLowerCase();
    if (tag === "nav" || tag === "header") return "menu";
    if (tag === "footer") return "footer";
    if (tag === "main" || tag === "article") return "content";
  }
  return "page";
}

function anchorText(a: HTMLElement): string {
  let text = a.text.replace(/\s+/g, " ").trim();
  if (!text) {
    // An image link has no text: its alt text is what a person sees named.
    const alt = a.querySelector("img[alt]")?.getAttribute("alt") ?? a.getAttribute("aria-label") ?? a.getAttribute("title") ?? "";
    text = alt.replace(/\s+/g, " ").trim();
  }
  return text.length > MAX_ANCHOR_LENGTH ? text.slice(0, MAX_ANCHOR_LENGTH) : text;
}

/**
 * Every http(s) link of the page, once per URL (the first one wins), resolved against the page's final URL or its
 * `<base href>`. Fragments are dropped, mailto:/tel:/javascript:/data:/sms:/line: and traps (admin, feeds, carts, share
 * buttons, ...) are left out. rel="nofollow" links are kept: a broken one is still broken.
 */
export function extractLinks(html: string, pageUrl: string): ExtractedLink[] {
  const root = parse(html);
  let base = pageUrl;
  const baseHref = root.querySelector("base[href]")?.getAttribute("href");
  if (baseHref) base = normalizeUrl(baseHref, pageUrl) ?? pageUrl;

  const seen = new Set<string>();
  const out: ExtractedLink[] = [];
  for (const a of root.querySelectorAll("a[href]")) {
    const href = (a.getAttribute("href") ?? "").trim();
    if (!href || href.startsWith("#")) continue;
    const url = normalizeUrl(href, base);
    if (!url || seen.has(url)) continue;
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      continue;
    }
    if (shouldSkipUrl(parsed)) continue;
    seen.add(url);
    out.push({ url, anchor: anchorText(a), area: areaOf(a) });
  }
  return out;
}
