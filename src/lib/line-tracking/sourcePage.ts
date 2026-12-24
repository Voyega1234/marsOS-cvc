// Which page of the customer's website a LINE friend came from. Pure functions only.
//
// Two facts can answer that, the better one first:
//   pressed: the page the LINE button was pressed on (sent by embed.js with the press)
//   entry:   the page the visit started on (AdClick.landingUrl). All there is for a press
//            recorded before embed.js sent the page, and for a visit without a press.
// Both arrive through a public endpoint, so they are parsed before they are kept or shown.

const MAX_PAGE_LENGTH = 1000;

export type SourcePageKind = "pressed" | "entry" | "direct" | "unknown";

export type SourcePage = {
  kind: SourcePageKind;
  /** Same page, same key: host without "www." plus the path. "direct" / "unknown" for the rest. */
  key: string;
  /** What to print: the readable path, or a sentence when there is no website page. */
  label: string;
  /** The website the page is on. Null when there is no website page. */
  host: string | null;
  /** An http(s) address without query or hash, safe to use as a link. Null when there is none. */
  href: string | null;
};

const DIRECT: SourcePage = {
  kind: "direct",
  key: "direct",
  label: "ลิงก์ตรงเข้า LINE (ไม่ผ่านหน้าเว็บ)",
  host: null,
  href: null,
};

export const UNKNOWN_PAGE: SourcePage = {
  kind: "unknown",
  key: "unknown",
  label: "ไม่ทราบหน้า",
  host: null,
  href: null,
};

/** Thai paths arrive percent-encoded. A path that does not decode is left as it is. */
function readable(path: string): string {
  try {
    return decodeURI(path);
  } catch {
    return path;
  }
}

function parsePage(raw: unknown): { host: string; path: string; href: string } | null {
  if (typeof raw !== "string") return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if ((url.protocol !== "https:" && url.protocol !== "http:") || !url.hostname) return null;
  const path = readable(url.pathname).replace(/\/+$/, "") || "/";
  return { host: url.host.replace(/^www\./, ""), path, href: `${url.origin}${url.pathname}` };
}

/** The page address as it is stored: no query, no hash, no login part. Undefined when unusable. */
export function cleanPageUrl(raw: unknown): string | undefined {
  if (typeof raw !== "string" || raw.length > MAX_PAGE_LENGTH * 9) return undefined;
  const page = parsePage(raw);
  if (!page) return undefined;
  const readableUrl = readable(page.href);
  return readableUrl.length <= MAX_PAGE_LENGTH ? readableUrl : undefined;
}

function websitePage(kind: "pressed" | "entry", page: { host: string; path: string; href: string }): SourcePage {
  return {
    kind,
    key: `${page.host}${page.path}`,
    label: page.path === "/" ? "หน้าแรก ( / )" : page.path,
    host: page.host,
    href: page.href,
  };
}

/** The page behind one click, from the pressed page and the address the visit started on. */
export function sourcePageOf(pressedPage: string | null | undefined, landingUrl: string | null | undefined): SourcePage {
  const pressed = parsePage(pressedPage);
  if (pressed) return websitePage("pressed", pressed);
  // /go/<slug> and /t/<slug> store their own path; the LIFF page stores its own address.
  if (landingUrl?.startsWith("/")) return DIRECT;
  const landing = parsePage(landingUrl);
  if (!landing) return UNKNOWN_PAGE;
  if (/^\/liff\/[^/]+$/.test(landing.path)) return DIRECT;
  return websitePage("entry", landing);
}

export type PageFunnelRow = {
  page: SourcePage;
  btnClicks: number;
  leads: number;
  contacted: number;
  qualified: number;
  quoted: number;
  purchases: number;
  revenue: number;
  /** How many of `leads` are counted on their entry page because the pressed page is not known. */
  entryLeads: number;
};

const COUNTS = ["btnClicks", "leads", "contacted", "qualified", "quoted", "purchases", "revenue", "entryLeads"] as const;

export function emptyPageRow(page: SourcePage): PageFunnelRow {
  return { page, btnClicks: 0, leads: 0, contacted: 0, qualified: 0, quoted: 0, purchases: 0, revenue: 0, entryLeads: 0 };
}

const isWebsite = (r: PageFunnelRow) => r.page.host !== null;

/** Website pages first, most added friends on top; direct links and unknown pages close the list. */
export function sortPageRows(rows: PageFunnelRow[]): PageFunnelRow[] {
  return [...rows].sort(
    (a, b) =>
      Number(isWebsite(b)) - Number(isWebsite(a)) ||
      b.leads - a.leads ||
      b.purchases - a.purchases ||
      b.revenue - a.revenue ||
      b.btnClicks - a.btnClicks ||
      a.page.key.localeCompare(b.page.key),
  );
}

export type PageTableRow = { cur: PageFunnelRow; prev: PageFunnelRow | null };

/**
 * The rows of a page table: at most `limit` website pages, the others added up in one
 * "other pages" row so the columns still sum to the totals. With a comparison period
 * (`before`), a page that only had activity then is listed with zeros for this period.
 */
export function pageTableRows(rows: PageFunnelRow[], before: PageFunnelRow[] | null, limit: number): PageTableRow[] {
  const beforeByKey = new Map((before ?? []).map((r) => [r.page.key, r]));
  const have = new Set(rows.map((r) => r.page.key));
  const all = [
    ...sortPageRows(rows),
    ...sortPageRows((before ?? []).filter((r) => !have.has(r.page.key))).map((r) => emptyPageRow(r.page)),
  ].map((cur) => ({ cur, prev: before ? beforeByKey.get(cur.page.key) ?? emptyPageRow(cur.page) : null }));

  const website = all.filter((r) => isWebsite(r.cur));
  const rest = all.filter((r) => !isWebsite(r.cur));
  // One page too many is listed: an "other pages" row for it would take the same space.
  if (website.length <= limit + 1) return [...website, ...rest];

  const others = website.slice(limit);
  const page: SourcePage = { kind: "entry", key: "others", label: `หน้าอื่น ๆ (${others.length.toLocaleString()} หน้า)`, host: null, href: null };
  const sum = (list: PageFunnelRow[]) => {
    const total = emptyPageRow(page);
    for (const r of list) for (const k of COUNTS) total[k] += r[k];
    return total;
  };
  return [
    ...website.slice(0, limit),
    { cur: sum(others.map((r) => r.cur)), prev: before ? sum(others.map((r) => r.prev!)) : null },
    ...rest,
  ];
}
