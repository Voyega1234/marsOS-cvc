/**
 * Website Monitor Crawler: the contract shared by the stored crawl, the API and the page.
 * The Crawler has no scan of its own: it shows what the Site Audit / broken-link scan of a site already crawled,
 * split into pages, links and images. Only the latest finished scan of a site is kept.
 */
import type { LinkArea, LinkScanDto } from "./types";

export const CRAWLER_TABS = ["pages", "links", "images"] as const;
export type CrawlerTab = (typeof CRAWLER_TABS)[number];
export const CRAWLER_TAB_LABEL: Record<CrawlerTab, string> = { pages: "Pages", links: "Links", images: "Images" };

export const CRAWLER_PAGE_SIZE = 50;

// ---------------------------------------------------------------------------
// Thresholds
// ---------------------------------------------------------------------------

export const TITLE_MIN_CHARS = 30;
export const DESCRIPTION_MIN_CHARS = 70;
/** A page with fewer words than this is thin content. */
export const THIN_CONTENT_WORDS = 200;
/** Visible text divided by the size of the HTML; below this the page is mostly markup. */
export const LOW_TEXT_RATIO = 0.1;
/** Clicks from the start page; this deep or deeper is a deep page. */
export const DEEP_PAGE_DEPTH = 4;

// ---------------------------------------------------------------------------
// Facts the crawl stores per page (keys of the `facts` JSON of wm_audit_pages, next to the older keys)
// ---------------------------------------------------------------------------

/** Value of `facts.v` written by a scan that stores the keys below. A page without it was scanned before the Crawler existed. */
export const CRAWL_FACTS_VERSION = 2;

/** Bits of `facts.og`: which Open Graph tags the page has. */
export const OG_TITLE = 1;
export const OG_DESCRIPTION = 2;
export const OG_IMAGE = 4;
export const OG_URL = 8;
export const OG_ALL = OG_TITLE | OG_DESCRIPTION | OG_IMAGE | OG_URL;

/** Bits of `facts.tw`: which Twitter card tags the page has. */
export const TW_CARD = 1;
export const TW_TITLE = 2;
export const TW_DESCRIPTION = 4;
export const TW_IMAGE = 8;
export const TW_ALL = TW_CARD | TW_TITLE | TW_DESCRIPTION | TW_IMAGE;

/** Bits of `facts.sec`: which security response headers the page answered with. */
export const SEC_HSTS = 1;
export const SEC_CSP = 2;
export const SEC_X_FRAME_OPTIONS = 4;
export const SEC_X_CONTENT_TYPE_OPTIONS = 8;

/**
 * The keys a scan adds to the `facts` JSON of an HTML page that was read. Every key is absent on a page scanned
 * before this feature, so a reader must treat a missing key as "not known", never as zero.
 */
export interface CrawlPageFacts {
  /** CRAWL_FACTS_VERSION */
  v: number;
  /** Words of the visible text (Thai is counted with a word segmenter, not by spaces). */
  words: number;
  /** Visible text length / HTML length, 0 to 1, three decimals. */
  textRatio: number;
  h2Count: number;
  /** Headings (h1 to h6) with no text. */
  emptyHeadings: number;
  /** Times a heading skips a level going down (h2 straight to h4). */
  headingJumps: number;
  /** schema.org types found in JSON-LD or microdata, at most 10. */
  schemaTypes: string[];
  /** OG_* bits */
  og: number;
  /** TW_* bits */
  tw: number;
  /** SEC_* bits */
  sec: number;
  /** Links of the page to the same site / to other sites (one per target URL). */
  linksIn: number;
  linksOut: number;
  /** Images of the page (one per image URL). */
  images: number;
}

// ---------------------------------------------------------------------------
// What the crawl stores per image reference
// ---------------------------------------------------------------------------

/** Bits of the image flags: what the <img> tag has. */
export const IMG_HAS_ALT = 1;
export const IMG_HAS_DIMENSIONS = 2;
export const IMG_HAS_SRCSET = 4;

/**
 * A wm_link_refs row of area "image" carries the flags of that <img> in its `anchor` column as "img:<bits>"
 * (an image has no anchor text, and nothing reads the anchor of a reference that is not a clickable link).
 */
export const IMAGE_FLAGS_PREFIX = "img:";
export function imageFlagsAnchor(flags: number): string {
  return `${IMAGE_FLAGS_PREFIX}${flags}`;
}
/** null when the value is not an image flags anchor (a reference written by an older scan has none). */
export function parseImageFlags(anchor: string | null | undefined): number | null {
  if (!anchor || !anchor.startsWith(IMAGE_FLAGS_PREFIX)) return null;
  const n = Number(anchor.slice(IMAGE_FLAGS_PREFIX.length));
  return Number.isInteger(n) && n >= 0 && n <= 7 ? n : null;
}

/** Kinds of rows of wm_crawl_items. */
export type CrawlItemKind = "link" | "image";
/** Pages that reference an item, kept per item for the "Source Pages" list. */
export const MAX_ITEM_SOURCES = 20;

// ---------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------

export interface CrawlerFilterDef {
  id: string;
  label: string;
  /** True when a row matching the filter has a problem: these make up the "All Issues" filter and the issue chips of a row. */
  issue?: boolean;
  /** True when the filter reads facts only a scan run after this feature stores. */
  needsNewScan?: boolean;
}

export interface CrawlerFilterGroup {
  id: string;
  label: string;
  filters: CrawlerFilterDef[];
}

export const CRAWLER_FILTER_ALL = "all";
export const CRAWLER_FILTER_ISSUES = "issues";

const OVERVIEW = (allLabel: string): CrawlerFilterGroup => ({
  id: "overview",
  label: "ภาพรวม",
  filters: [
    { id: CRAWLER_FILTER_ALL, label: allLabel },
    { id: CRAWLER_FILTER_ISSUES, label: "ที่มีปัญหา" },
  ],
});

const RESPONSE_CODES: CrawlerFilterDef[] = [
  { id: "s2xx", label: "ใช้ได้ (2xx)" },
  { id: "s3xx", label: "Redirect (3xx)" },
  { id: "s4xx", label: "Client error (4xx)", issue: true },
  { id: "s5xx", label: "Server error (5xx)", issue: true },
];

export const CRAWLER_FILTER_GROUPS: Record<CrawlerTab, CrawlerFilterGroup[]> = {
  pages: [
    OVERVIEW("ทุกหน้า"),
    { id: "status", label: "Response code", filters: [...RESPONSE_CODES, { id: "no_answer", label: "ไม่ตอบ / timeout", issue: true }] },
    {
      id: "content",
      label: "ความเร็ว / เนื้อหา",
      filters: [
        { id: "slow", label: "หน้าช้า", issue: true },
        { id: "thin", label: "เนื้อหาน้อย (thin content)", issue: true, needsNewScan: true },
        { id: "low_ratio", label: "ข้อความน้อยเทียบกับโค้ด", issue: true, needsNewScan: true },
        { id: "deep", label: "หน้าลึก (4 คลิกขึ้นไป)", issue: true },
      ],
    },
    {
      id: "title",
      label: "Page title",
      filters: [
        { id: "title_missing", label: "ไม่มี title", issue: true },
        { id: "title_short", label: "title สั้น", issue: true },
        { id: "title_long", label: "title ยาว", issue: true },
        { id: "title_dup", label: "title ซ้ำ", issue: true },
      ],
    },
    {
      id: "description",
      label: "Meta description",
      filters: [
        { id: "desc_missing", label: "ไม่มี description", issue: true },
        { id: "desc_short", label: "description สั้น", issue: true },
        { id: "desc_long", label: "description ยาว", issue: true },
        { id: "desc_dup", label: "description ซ้ำ", issue: true },
      ],
    },
    {
      id: "headings",
      label: "Heading",
      filters: [
        { id: "h1_missing", label: "ไม่มี H1", issue: true },
        { id: "h1_multiple", label: "H1 หลายอัน", issue: true },
        { id: "h1_dup", label: "H1 ซ้ำ", issue: true },
        { id: "h2_missing", label: "ไม่มี H2", issue: true, needsNewScan: true },
        { id: "heading_empty", label: "heading ว่าง", issue: true, needsNewScan: true },
        { id: "heading_jump", label: "heading ข้ามระดับ", issue: true, needsNewScan: true },
      ],
    },
    {
      id: "canonical",
      label: "Canonical",
      filters: [
        { id: "canonical_missing", label: "ไม่มี canonical", issue: true },
        { id: "canonical_mismatch", label: "canonical ชี้ไปหน้าอื่น", issue: true },
        { id: "canonical_dup", label: "canonical ซ้ำ", issue: true },
      ],
    },
    {
      id: "indexing",
      label: "Indexing",
      filters: [
        { id: "noindex", label: "noindex" },
        { id: "nofollow", label: "nofollow" },
        { id: "not_in_sitemap", label: "ไม่อยู่ใน sitemap" },
      ],
    },
    {
      id: "schema",
      label: "Structured data",
      filters: [
        { id: "schema_has", label: "มี schema", needsNewScan: true },
        { id: "schema_missing", label: "ไม่มี schema", issue: true, needsNewScan: true },
      ],
    },
    {
      id: "social",
      label: "Social tag",
      filters: [
        { id: "og_missing", label: "ไม่มี Open Graph", issue: true, needsNewScan: true },
        { id: "og_incomplete", label: "Open Graph ไม่ครบ", issue: true, needsNewScan: true },
        { id: "twitter_missing", label: "ไม่มี Twitter card", issue: true, needsNewScan: true },
        { id: "twitter_incomplete", label: "Twitter card ไม่ครบ", issue: true, needsNewScan: true },
      ],
    },
    { id: "images", label: "รูป", filters: [{ id: "img_no_alt", label: "มีรูปที่ไม่มี alt", issue: true }] },
    {
      id: "security",
      label: "Security header",
      filters: [
        { id: "hsts_missing", label: "ไม่มี HSTS", issue: true, needsNewScan: true },
        { id: "csp_missing", label: "ไม่มี CSP", issue: true, needsNewScan: true },
        { id: "xfo_missing", label: "ไม่มี X-Frame-Options", issue: true, needsNewScan: true },
        { id: "xcto_missing", label: "ไม่มี X-Content-Type-Options", issue: true, needsNewScan: true },
      ],
    },
  ],
  links: [
    OVERVIEW("ทุกลิงก์"),
    {
      id: "scope",
      label: "ขอบเขต",
      filters: [
        { id: "internal", label: "ลิงก์ภายในเว็บ" },
        { id: "external", label: "ลิงก์ไปเว็บอื่น" },
      ],
    },
    {
      id: "status",
      label: "Response code",
      filters: [...RESPONSE_CODES, { id: "broken", label: "ลิงก์เสีย", issue: true }, { id: "unchecked", label: "ยังไม่ได้ตรวจ" }],
    },
    { id: "anchor", label: "Anchor text", filters: [{ id: "anchor_empty", label: "anchor ว่าง", issue: true }] },
  ],
  images: [
    OVERVIEW("ทุกรูป"),
    {
      id: "alt",
      label: "Alt text",
      filters: [
        { id: "alt_missing", label: "ไม่มี alt", issue: true },
        { id: "alt_has", label: "มี alt" },
      ],
    },
    {
      id: "dimensions",
      label: "ขนาดรูป (width / height)",
      filters: [
        { id: "dim_missing", label: "ไม่ระบุขนาด", issue: true },
        { id: "dim_has", label: "ระบุขนาด" },
      ],
    },
    { id: "status", label: "Response code", filters: [...RESPONSE_CODES, { id: "broken", label: "รูปเสีย", issue: true }, { id: "unchecked", label: "ยังไม่ได้ตรวจ" }] },
    {
      id: "source",
      label: "ที่มา / ชนิดไฟล์",
      filters: [
        { id: "external", label: "รูปจากเว็บอื่น" },
        { id: "svg", label: "SVG" },
      ],
    },
    {
      id: "responsive",
      label: "Responsive",
      filters: [
        { id: "srcset_has", label: "มี srcset" },
        { id: "srcset_missing", label: "ไม่มี srcset" },
      ],
    },
  ],
};

export function crawlerFilterDefs(tab: CrawlerTab): CrawlerFilterDef[] {
  const out: CrawlerFilterDef[] = [];
  for (const g of CRAWLER_FILTER_GROUPS[tab]) for (const f of g.filters) out.push(f);
  return out;
}

export function isCrawlerFilter(tab: CrawlerTab, id: string): boolean {
  return crawlerFilterDefs(tab).some((f) => f.id === id);
}

export function crawlerFilterLabel(tab: CrawlerTab, id: string): string {
  return crawlerFilterDefs(tab).find((f) => f.id === id)?.label ?? id;
}

// ---------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------

export interface CrawlerSourceDto {
  url: string;
  /** Anchor text of a link; null for an image and for a link without text. */
  anchor: string | null;
  area: LinkArea | string;
}

export interface CrawlerPageRow {
  url: string;
  title: string | null;
  httpStatus: number | null;
  error: string | null;
  redirectUrl: string | null;
  /** Time to first byte in milliseconds. */
  ttfbMs: number | null;
  /** null = not known (scanned before the Crawler stored it). */
  words: number | null;
  /** Clicks from the start page; -1 = no chain of links reaches the page. */
  depth: number;
  /** Pages of the site that link to this page. */
  inlinks: number;
  linksIn: number | null;
  linksOut: number | null;
  images: number | null;
  imagesNoAlt: number;
  inSitemap: boolean;
  /** Ids of the issue filters this page matches, in the order of CRAWLER_FILTER_GROUPS.pages. */
  issues: string[];
}

export interface CrawlerItemRow {
  url: string;
  internal: boolean;
  httpStatus: number | null;
  error: string | null;
  redirectUrl: string | null;
  /** Pages that reference the item. */
  sourcePages: number;
  /** Links only: references with no anchor text. */
  emptyAnchors: number;
  /** Images only: references whose <img> has no alt / no width and height / no srcset. */
  noAlt: number;
  noDimensions: number;
  noSrcset: number;
  /** False for an image row written without image flags (cannot say whether alt, dimensions or srcset are there). */
  flagsKnown: boolean;
  /** Ids of the issue filters this item matches. */
  issues: string[];
  /** Up to MAX_ITEM_SOURCES pages that reference the item. */
  sources: CrawlerSourceDto[];
}

export type CrawlerRow = CrawlerPageRow | CrawlerItemRow;

/**
 * GET /api/website-monitor/crawler/[monitorId]?tab=pages|links|images&filter=<id>&q=<text>&page=<n>&sort=<column>&dir=asc|desc
 * `rows` are CrawlerPageRow for the pages tab and CrawlerItemRow for the other two.
 */
export interface CrawlerResponse {
  monitor: { id: string; name: string; url: string };
  tab: CrawlerTab;
  filter: string;
  /**
   * "ok"; "no_scan" = the site has no finished scan yet; "missing" = the table of this tab does not exist yet
   * (`storageMessage` names the SQL file to run); "rescan" = links / images of the latest scan were not stored
   * (the scan ran before the Crawler existed), one new scan fills them.
   */
  state: "ok" | "no_scan" | "missing" | "rescan";
  storageMessage: string | null;
  /** The finished scan the rows come from. */
  scan: LinkScanDto | null;
  /** A scan that is running now, for the progress card. */
  running: LinkScanDto | null;
  /** False when the pages of the latest scan have no new facts: filters with `needsNewScan` then count nothing. */
  hasNewFacts: boolean;
  /** Rows per filter id of this tab (every filter of the tab is present). */
  counts: Record<string, number>;
  /** Rows matching filter and search. */
  total: number;
  page: number;
  pageSize: number;
  rows: CrawlerRow[];
}

export const CRAWLER_STORAGE_MESSAGE =
  "ยังไม่ได้สร้างตารางของ Crawler (Links / Images) ให้รันไฟล์ scripts/sql/add-website-monitor-crawler-table.sql ใน Supabase 1 ครั้ง แล้วสแกนเว็บใหม่ 1 รอบ";

/** Sort columns per tab; the first one is the default. */
export const CRAWLER_SORTS: Record<CrawlerTab, string[]> = {
  pages: ["issues", "url", "status", "ttfb", "words", "depth", "inlinks"],
  links: ["sources", "url", "status"],
  images: ["sources", "url", "status"],
};
