/**
 * Website Monitor, site audit: the rule list and the shapes shared by the crawl, the API and the screens.
 * No server imports, safe for client components.
 *
 * The audit runs inside the layer 2 crawl (one crawl, one schedule, one Slack message per site). Every internal URL
 * the crawl reads (pages and the images / CSS / JS they load) is checked against the rules below.
 *
 * Health score = internal URLs without an "error" issue / all internal URLs crawled, as a whole number 0-100.
 * Warnings and notices do not change the score.
 */

export type AuditLevel = "error" | "warning" | "notice";

export type AuditGroup =
  | "pages"
  | "links"
  | "redirects"
  | "indexability"
  | "content"
  | "images"
  | "resources"
  | "sitemap"
  | "localization"
  | "performance";

export interface AuditRuleDef {
  id: string;
  level: AuditLevel;
  group: AuditGroup;
  /** Name shown to the team (Thai). */
  title: string;
  /** One line: what to do about it (Thai). */
  fix: string;
}

/**
 * The issue is recorded on the URL named in "on":
 *   page  = the HTML page that has the problem (the page the team opens to fix it)
 *   url   = the URL that answers wrongly (a page, a file or a redirect)
 * `detail` of an issue row carries the other half (the broken file, the redirect target, the page with the same title, ...).
 */
export const AUDIT_RULES: AuditRuleDef[] = [
  // Errors: these lower the health score.
  { id: "page_404", level: "error", group: "pages", title: "หน้า 404 (ไม่พบหน้า)", fix: "กู้หน้ากลับมา หรือทำ redirect 301 ไปหน้าที่ใกล้เคียง แล้วแก้ลิงก์ที่ชี้มา" },
  { id: "page_4xx", level: "error", group: "pages", title: "หน้า 4XX อื่น ๆ", fix: "เปิดหน้าดูสาเหตุ แก้ให้ตอบ 200 หรือเอาลิงก์ที่ชี้มาออก" },
  { id: "page_5xx", level: "error", group: "pages", title: "หน้า 5XX (เซิร์ฟเวอร์ผิดพลาด)", fix: "ตรวจ error ของเซิร์ฟเวอร์/ปลั๊กอินของหน้านี้" },
  { id: "page_timeout", level: "error", group: "pages", title: "หน้าไม่ตอบ (timeout / เชื่อมต่อไม่ได้)", fix: "ตรวจว่าหน้าเปิดได้จริง และเซิร์ฟเวอร์ไม่ช้าเกินไป" },
  { id: "links_to_broken", level: "error", group: "links", title: "หน้ามีลิงก์ไปหน้าเสีย", fix: "เข้าไปแก้ลิงก์ในหน้านี้ ให้ชี้ไป URL ที่ใช้งานได้" },
  { id: "broken_image", level: "error", group: "images", title: "หน้ามีรูปภาพเสีย", fix: "อัปโหลดรูปใหม่ หรือแก้ที่อยู่รูปในหน้านี้" },
  { id: "broken_css_js", level: "error", group: "resources", title: "หน้าโหลดไฟล์ CSS / JavaScript เสีย", fix: "แก้ที่อยู่ไฟล์ หรือเอาไฟล์ที่ไม่มีแล้วออกจากธีม/ปลั๊กอิน" },
  { id: "file_broken", level: "error", group: "resources", title: "ไฟล์เสีย (รูป / CSS / JavaScript ตอบ 4XX หรือ 5XX)", fix: "กู้ไฟล์กลับมา หรือแก้หน้าที่เรียกใช้ไฟล์นี้" },
  { id: "title_missing", level: "error", group: "content", title: "ไม่มี title หรือ title ว่าง", fix: "ใส่ title ให้หน้านี้" },
  { id: "noindex_in_sitemap", level: "error", group: "sitemap", title: "หน้า noindex อยู่ใน sitemap", fix: "เอาหน้านี้ออกจาก sitemap หรือเอา noindex ออกถ้าต้องการให้ติด Google" },
  { id: "sitemap_3xx", level: "error", group: "sitemap", title: "sitemap มีหน้า redirect (3XX)", fix: "แก้ sitemap ให้ใส่ URL ปลายทางจริง" },
  { id: "sitemap_broken", level: "error", group: "sitemap", title: "sitemap มีหน้าเสีย (4XX / 5XX)", fix: "เอา URL นี้ออกจาก sitemap หรือกู้หน้ากลับมา" },
  { id: "canonical_broken", level: "error", group: "indexability", title: "canonical ชี้ไปหน้าเสีย", fix: "แก้ canonical ของหน้านี้ให้ชี้ไปหน้าที่ตอบ 200" },
  { id: "canonical_redirect", level: "error", group: "indexability", title: "canonical ชี้ไปหน้า redirect", fix: "แก้ canonical ให้ชี้ไป URL ปลายทางจริง" },
  { id: "redirect_broken", level: "error", group: "redirects", title: "redirect ไปหน้าเสีย", fix: "แก้ปลายทางของ redirect ให้ไปหน้าที่ใช้งานได้" },
  { id: "redirect_loop", level: "error", group: "redirects", title: "redirect วนลูป หรือเกิน 5 ทอด", fix: "แก้กฎ redirect ให้ไปปลายทางในทอดเดียว" },
  { id: "hreflang_no_return", level: "error", group: "localization", title: "hreflang ไม่มี return-tag", fix: "ให้หน้าภาษาปลายทางใส่ hreflang ชี้กลับมาหน้านี้" },

  // Warnings.
  { id: "links_to_redirect", level: "warning", group: "links", title: "หน้ามีลิงก์ไปหน้า redirect", fix: "แก้ลิงก์ในหน้านี้ให้ชี้ไป URL ปลายทางตรง ๆ" },
  { id: "orphan_page", level: "warning", group: "links", title: "หน้าไม่มี internal link เข้ามา (อยู่ใน sitemap อย่างเดียว)", fix: "เพิ่ม internal link จากหน้าที่เกี่ยวข้องมาที่หน้านี้" },
  { id: "description_missing", level: "warning", group: "content", title: "ไม่มี meta description", fix: "ใส่ meta description ให้หน้านี้" },
  { id: "h1_missing", level: "warning", group: "content", title: "ไม่มี H1", fix: "ใส่หัวข้อ H1 ให้หน้านี้" },
  { id: "title_duplicate", level: "warning", group: "content", title: "title ซ้ำกับหน้าอื่น", fix: "เขียน title ให้ต่างกันในแต่ละหน้า" },
  { id: "description_duplicate", level: "warning", group: "content", title: "meta description ซ้ำกับหน้าอื่น", fix: "เขียน meta description ให้ต่างกันในแต่ละหน้า" },
  { id: "title_too_long", level: "warning", group: "content", title: "title ยาวเกิน 70 ตัวอักษร", fix: "ย่อ title ให้สั้นลง" },
  { id: "description_too_long", level: "warning", group: "content", title: "meta description ยาวเกิน 160 ตัวอักษร", fix: "ย่อ meta description ให้สั้นลง" },
  { id: "image_no_alt", level: "warning", group: "images", title: "รูปไม่มี alt", fix: "ใส่ alt ให้รูปในหน้านี้" },
  { id: "mixed_content", level: "warning", group: "resources", title: "หน้า HTTPS โหลดไฟล์หรือมีลิงก์ภายในแบบ HTTP", fix: "เปลี่ยนที่อยู่ไฟล์/ลิงก์ในหน้านี้เป็น https" },
  { id: "og_url_mismatch", level: "warning", group: "indexability", title: "og:url ไม่ตรงกับ canonical", fix: "แก้ og:url ให้ตรงกับ canonical ของหน้า" },
  { id: "hreflang_self_missing", level: "warning", group: "localization", title: "hreflang ไม่มีตัวที่ชี้หาหน้าตัวเอง", fix: "เพิ่ม hreflang ของภาษาหน้านี้เองในชุด hreflang" },
  { id: "noindex_page", level: "warning", group: "indexability", title: "หน้า noindex", fix: "ถ้าต้องการให้ติด Google ให้เอา noindex ออก ถ้าตั้งใจแล้วไม่ต้องแก้" },
  { id: "nofollow_page", level: "warning", group: "indexability", title: "หน้า nofollow", fix: "ถ้าไม่ได้ตั้งใจ ให้เอา nofollow ออกจาก meta robots" },
  { id: "slow_page", level: "warning", group: "performance", title: "หน้าตอบช้า (เกิน 1 วินาที)", fix: "ตรวจ cache / โฮสติ้ง / ปลั๊กอินที่ทำให้หน้านี้ช้า" },
  { id: "h1_duplicate", level: "warning", group: "content", title: "H1 ซ้ำกับหน้าอื่น", fix: "เขียน H1 ให้ต่างกันในแต่ละหน้า" },
  { id: "thin_content", level: "warning", group: "content", title: "เนื้อหาบาง (น้อยกว่า 200 คำ)", fix: "เพิ่มเนื้อหาที่เป็นประโยชน์ให้หน้านี้ หรือรวมกับหน้าอื่นที่เรื่องเดียวกัน" },

  // Notices: for information.
  { id: "redirect_3xx", level: "notice", group: "redirects", title: "URL ที่ redirect (3XX)", fix: "ไม่ต้องแก้ถ้าตั้งใจ ตรวจว่าปลายทางถูกต้อง" },
  { id: "redirect_chain", level: "notice", group: "redirects", title: "redirect หลายทอด", fix: "ทำ redirect ให้ไปปลายทางในทอดเดียว" },
  { id: "h1_multiple", level: "notice", group: "content", title: "มี H1 มากกว่า 1 อัน", fix: "เหลือ H1 หลักอันเดียว" },
  { id: "noindex_follow", level: "notice", group: "indexability", title: "หน้า noindex, follow", fix: "ไม่ต้องแก้ถ้าตั้งใจ" },
  { id: "noindex_nofollow", level: "notice", group: "indexability", title: "หน้า noindex และ nofollow", fix: "ไม่ต้องแก้ถ้าตั้งใจ" },
  { id: "title_too_short", level: "notice", group: "content", title: "title สั้นกว่า 30 ตัวอักษร", fix: "ขยาย title ให้บอกเรื่องของหน้าและคำค้นหลักได้ครบขึ้น" },
  { id: "description_too_short", level: "notice", group: "content", title: "meta description สั้นกว่า 70 ตัวอักษร", fix: "ขยาย meta description ให้บอกประโยชน์ของหน้าและชวนให้กดเข้ามา" },
  { id: "canonical_missing", level: "notice", group: "indexability", title: "ไม่มี canonical", fix: "ใส่ canonical ที่ชี้มาหน้าตัวเอง" },
  { id: "og_tags_missing", level: "notice", group: "indexability", title: "ไม่มีแท็ก Open Graph", fix: "ใส่แท็ก og:title, og:description และ og:image ให้หน้านี้" },
];

export const AUDIT_RULE_BY_ID: Record<string, AuditRuleDef> = Object.fromEntries(AUDIT_RULES.map((r) => [r.id, r]));

export const AUDIT_GROUP_LABEL: Record<AuditGroup, string> = {
  pages: "หน้าเว็บ",
  links: "ลิงก์",
  redirects: "Redirect",
  indexability: "Indexability",
  content: "เนื้อหา (title / description / H1)",
  images: "รูปภาพ",
  resources: "ไฟล์ CSS / JavaScript",
  sitemap: "Sitemap",
  localization: "ภาษา (hreflang)",
  performance: "ความเร็ว",
};

export const AUDIT_LEVEL_LABEL: Record<AuditLevel, string> = { error: "Errors", warning: "Warnings", notice: "Notices" };

/** Thresholds used by the rules and the charts. */
export const TITLE_MAX_CHARS = 70;
export const DESCRIPTION_MAX_CHARS = 160;
export const SLOW_PAGE_MS = 1000;
/** Time-to-first-byte bands of the chart, in milliseconds: fast < 200 <= medium < 300 <= slow <= 500 < tooSlow. */
export const TTFB_BANDS = { medium: 200, slow: 300, tooSlow: 500 };

export type HealthBand = "weak" | "fair" | "good" | "excellent";

/** 0-30 weak, 31-70 fair, 71-90 good, 91-100 excellent. */
export function healthBand(score: number): HealthBand {
  if (score <= 30) return "weak";
  if (score <= 70) return "fair";
  if (score <= 90) return "good";
  return "excellent";
}

export const HEALTH_BAND_LABEL: Record<HealthBand, string> = { weak: "Weak", fair: "Fair", good: "Good", excellent: "Excellent" };

/** internalUrls 0 (nothing crawled) gives 0. */
export function healthScore(internalUrls: number, urlsWithErrors: number): number {
  if (internalUrls <= 0) return 0;
  const clean = Math.max(0, internalUrls - urlsWithErrors);
  return Math.round((clean / internalUrls) * 100);
}

/**
 * One row of the "What's new" table: how a rule changed between the previous crawl and this one.
 *   crawled = URLs with the issue in this crawl
 *   change  = crawled now - crawled in the previous crawl
 *   added   = URLs that were in the previous crawl without the issue and have it now
 *   fresh   = URLs that were not in the previous crawl and have the issue (Ahrefs calls this column "New")
 *   removed = URLs that had the issue and were crawled again without it (fixed)
 *   missing = URLs that had the issue and were not crawled this time
 * On the first crawl of a site every URL counts as fresh and change equals crawled.
 */
export interface AuditRuleRow {
  rule: string;
  level: AuditLevel;
  crawled: number;
  change: number;
  added: number;
  fresh: number;
  removed: number;
  missing: number;
}

export interface StatusCounts {
  ok: number;
  redirect: number;
  clientError: number;
  serverError: number;
  noResponse: number;
}

/** Stored as JSON in wm_audit_runs.summary. */
export interface AuditSummary {
  /** Every rule with crawled > 0, or with removed / missing > 0. */
  rules: AuditRuleRow[];
  /** HTML pages that answered 200, by time to first byte. */
  ttfb: { fast: number; medium: number; slow: number; tooSlow: number };
  /** Crawled internal URLs by kind. */
  urlKinds: { page: number; image: number; css: number; js: number; other: number };
  /** Crawled internal URLs by answer. */
  status: StatusCounts;
  /**
   * The same by click depth from the start page, sorted by depth; depth 9 holds 9 and deeper,
   * depth -1 holds the URLs no chain of links reaches (found in the sitemap only).
   */
  depth: ({ depth: number } & StatusCounts)[];
  /**
   * Internal URLs found: `crawled` were fetched (pages read, files and targets status-checked),
   * `uncrawled` are pages the page limit of the site left unread (only their status was checked). found = crawled + uncrawled.
   */
  links: { found: number; crawled: number; uncrawled: number };
  /** HTML pages that answered 200: indexable (no noindex, canonical to itself or none) or not. */
  indexable: { indexable: number; notIndexable: number };
  /** True when the page limit of the site stopped the crawl before every page was read. */
  truncated: boolean;
  /** Figures of the SEO Health block. Absent on a run stored before the block existed. */
  seo?: AuditSeoFigures;
}

export interface AuditSeoFigures {
  /** HTML pages the crawl read. */
  pages: number;
  /**
   * Live HTML pages (answered 200 without a redirect) that were not live in the previous crawl / were live in it and are
   * gone or no longer answer 200; null when there is no previous crawl.
   */
  pagesAdded: number | null;
  pagesRemoved: number | null;
  /** Deepest click depth of a crawled HTML page; null when nothing was reached by links. */
  maxDepth: number | null;
  /** Average time to first byte of the HTML pages that answered 200, in milliseconds; null when there is none. */
  avgTtfbMs: number | null;
}

export interface AuditRunDto {
  scanId: string;
  finishedAt: string;
  healthScore: number;
  internalUrls: number;
  urlsWithErrors: number;
  errors: number;
  warnings: number;
  notices: number;
  newIssues: number;
  fixedIssues: number;
}

/** GET /api/website-monitor/links/[monitorId]/audit */
export interface AuditReportResponse {
  /** False while the wm_audit_* tables do not exist. */
  storageReady: boolean;
  run: AuditRunDto | null;
  previous: AuditRunDto | null;
  /** Up to 12 crawls ending at `run`, oldest first, for the health score chart. */
  history: { finishedAt: string; healthScore: number }[];
  summary: AuditSummary | null;
  /** Every kept round (up to 60), newest first: the choices of the round picker. */
  runs: AuditRunDto[];
  /** True when `run` is the newest round. False when an earlier round was asked with `scanId`. */
  isLatest: boolean;
}

export interface AuditIssueUrlDto {
  url: string;
  detail: string | null;
  /** True when the issue was first found by the latest crawl. */
  isNew: boolean;
  firstSeenAt: string;
  lastSeenAt: string;
  resolvedAt: string | null;
  resolvedHow: "fixed" | "missing" | null;
}

/** GET /api/website-monitor/links/[monitorId]/audit/issues?rule=<id>&state=open|resolved&page=<n> (50 per page) */
export interface AuditIssueListResponse {
  rule: string;
  state: "open" | "resolved";
  total: number;
  page: number;
  pageSize: number;
  items: AuditIssueUrlDto[];
}

/** The audit columns added to each row of GET /api/website-monitor/links (null until the first crawl finishes). */
export interface AuditOverviewFields {
  healthScore: number | null;
  previousHealthScore: number | null;
  internalUrls: number | null;
  urlsWithErrors: number | null;
  errors: number | null;
  warnings: number | null;
  notices: number | null;
  newIssues: number | null;
  auditFinishedAt: string | null;
}

/** GET /api/website-monitor/links/[monitorId]/audit/export?type=<one of these> answers a CSV file. */
export const AUDIT_EXPORT_TYPES = ["urls", "issues", "broken-links", "images-no-alt"] as const;
export type AuditExportType = (typeof AUDIT_EXPORT_TYPES)[number];
