/** Website Monitor layer 2: small pure helpers of the crawl that need no database. */
import { hasAssetExtension, isSameSite } from "./url";

/** The rows to insert for a batch of discovered URLs, given how many rows the scan already holds. */
export interface PlannedUrl {
  url: string;
  hash: string;
  kind: "page" | "target";
  internal: boolean;
  foundOn: string;
}

export interface PlanInput {
  items: { url: string; hash: string; foundOn: string; resource?: boolean }[];
  siteHost: string;
  checkExternal: boolean;
  maxPages: number;
  maxRows: number;
  pageRows: number;
  totalRows: number;
}

/**
 * Internal URLs become pages until the scan holds `maxPages` page rows; after that they become status-only targets
 * and `truncated` is set. `maxPages` of 0 or less means no page limit: every internal URL is a page. Files (images, pdf, ...) and resources (`resource: true`, things a page loads) are always targets and never count as truncation.
 * External URLs are kept only when checkExternal is on, always as targets. `maxRows` is a safety cap on the whole working set.
 */
export function planUrls(input: PlanInput): { rows: PlannedUrl[]; truncated: boolean } {
  let pages = input.pageRows;
  let total = input.totalRows;
  let truncated = false;
  const pageLimit = input.maxPages > 0 ? input.maxPages : Infinity;
  const rows: PlannedUrl[] = [];
  for (const it of input.items) {
    let internal: boolean;
    let asset: boolean;
    try {
      const u = new URL(it.url);
      internal = isSameSite(u, input.siteHost);
      asset = hasAssetExtension(u.pathname);
    } catch {
      continue;
    }
    if (!internal && !input.checkExternal) continue;
    if (total >= input.maxRows) {
      truncated = true;
      continue;
    }
    let kind: "page" | "target" = "target";
    if (internal && !asset && !it.resource) {
      if (pages < pageLimit) {
        kind = "page";
        pages++;
      } else {
        truncated = true;
      }
    }
    total++;
    rows.push({ url: it.url, hash: it.hash, kind, internal, foundOn: it.foundOn });
  }
  return { rows, truncated };
}

/** Sort key of a source page when only some can be kept: article text first, then loose page links, menus and footers last. */
export function areaRank(area: string): number {
  return area === "content" ? 0 : area === "page" ? 1 : area === "menu" ? 2 : area === "footer" ? 3 : 4;
}
