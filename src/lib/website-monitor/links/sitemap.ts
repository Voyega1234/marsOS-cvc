/** Website Monitor layer 2: robots.txt and sitemap parsing. Pure. */

export const SITEMAP_FALLBACK_PATHS = ["/sitemap.xml", "/sitemap_index.xml", "/wp-sitemap.xml"];
export const MAX_SITEMAP_FILES = 50;

/** The `Sitemap:` lines of a robots.txt. */
export function robotsSitemaps(robots: string): string[] {
  const out: string[] = [];
  for (const line of robots.split(/\r?\n/)) {
    const m = /^\s*sitemap\s*:\s*(\S+)/i.exec(line);
    if (m) out.push(m[1]);
  }
  return out;
}

function decodeXml(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

/** `kind` index = the locs are other sitemap files, urlset = the locs are pages. */
export function parseSitemap(xml: string): { kind: "index" | "urlset"; locs: string[] } {
  const kind = /<sitemapindex[\s>]/i.test(xml) ? "index" : "urlset";
  const locs: string[] = [];
  for (const m of Array.from(xml.matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([^<\]]+?)\s*(?:\]\]>)?\s*<\/loc>/gi))) {
    locs.push(decodeXml(m[1].trim()));
  }
  return { kind, locs };
}

/** gzip sitemaps are not read. */
export function isGzipSitemap(url: string): boolean {
  try {
    return /\.gz$/i.test(new URL(url).pathname);
  } catch {
    return false;
  }
}
