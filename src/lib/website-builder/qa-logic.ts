/**
 * Visual QA of a finished push: the pure part. Reads facts out of two HTML documents (the MarsOS render of a pinned
 * page version and the page WordPress serves), compares them, validates the pixel report uploaded from the Playwright
 * script and reads the stored QA state. No database, no network, no clock (except `new Date` for validation of dates).
 */
import { parse, HTMLElement } from "node-html-parser";
import {
  EMPTY_QA, QA_VIEWPORTS,
  type QaApproval, type QaCheck, type QaState, type QaStructuralPage, type QaStructuralReport, type QaVisualPage,
  type QaVisualReport, type QaVisualShot,
} from "./deploy-types";

/* ------------------------------------------------------------------ facts */

export interface PageFacts {
  headings: Array<{ level: number; text: string }>;
  /** Visible text, whitespace collapsed, entities decoded. */
  text: string;
  images: { count: number; alts: string[] };
  /** Labels of <button> and of links that look like buttons, in document order. */
  buttons: string[];
  /** From the whole document. Empty string when absent. */
  title: string;
  description: string;
  robots: string;
  canonical: string;
}

export type FactsScope = "body" | "elementor";

const SKIP_TAGS = ["script", "style", "noscript", "template", "svg", "head"];

/** Collapses whitespace (also non-breaking and zero-width spaces) and trims. */
export function normText(s: string): string {
  return s.replace(/[ ​  ]/g, " ").replace(/\s+/g, " ").trim();
}

/** The text with every whitespace removed: used to decide whether two texts are the same. */
function compact(s: string): string {
  return s.replace(/[\s ​  ]+/g, "");
}

function isSkipped(el: HTMLElement): boolean {
  const tag = (el.rawTagName || "").toLowerCase();
  return SKIP_TAGS.indexOf(tag) !== -1;
}

function collectText(node: unknown, out: string[]): void {
  const n = node as { nodeType: number; text?: string; childNodes?: unknown[] };
  if (n.nodeType === 3) {
    out.push(n.text || "");
    return;
  }
  if (n.nodeType !== 1) return;
  const el = node as HTMLElement;
  if (el.rawTagName && isSkipped(el)) return;
  out.push(" ");
  for (let i = 0; i < el.childNodes.length; i++) collectText(el.childNodes[i], out);
  out.push(" ");
}

/** Visible text of one element: block boundaries become spaces, scripts and styles are ignored. */
export function visibleText(el: HTMLElement): string {
  const out: string[] = [];
  collectText(el, out);
  return normText(out.join(""));
}

function metaContent(root: HTMLElement, name: string): string {
  const metas = root.querySelectorAll("meta");
  for (let i = 0; i < metas.length; i++) {
    const m = metas[i];
    if ((m.getAttribute("name") || "").toLowerCase() === name) return normText(m.getAttribute("content") || "");
  }
  return "";
}

function canonicalOf(root: HTMLElement): string {
  const links = root.querySelectorAll("link");
  for (let i = 0; i < links.length; i++) {
    const rel = (links[i].getAttribute("rel") || "").toLowerCase().split(/\s+/);
    if (rel.indexOf("canonical") !== -1) return normText(links[i].getAttribute("href") || "");
  }
  return "";
}

function isButtonLike(el: HTMLElement): boolean {
  const tag = (el.rawTagName || "").toLowerCase();
  if (tag === "button") return true;
  if (tag !== "a") return false;
  const cls = " " + (el.getAttribute("class") || "").toLowerCase().replace(/\s+/g, " ") + " ";
  if (/\selementor-button\s/.test(cls) || /\sbtn\s/.test(cls) || /\sbutton\s/.test(cls)) return true;
  return (el.getAttribute("role") || "").toLowerCase() === "button";
}

function pickScope(root: HTMLElement, scope: FactsScope): HTMLElement {
  const body = root.querySelector("body") || root;
  if (scope === "body") return body;
  const wp = root.querySelector('[data-elementor-type="wp-page"]');
  if (wp) return wp;
  return root.querySelector("main") || body;
}

/**
 * Facts of one document. scope "body": the whole <body> (the MarsOS render). scope "elementor": the element with
 * data-elementor-type="wp-page", else <main>, else <body> (the WordPress page, so the theme header and footer do
 * not count).
 */
export function extractFacts(html: string, scope: FactsScope): PageFacts {
  const root = parse(String(html || ""), { comment: false });
  const titleEl = root.querySelector("title");
  const robots = metaContent(root, "robots").toLowerCase();
  const area = pickScope(root, scope);

  const headings: Array<{ level: number; text: string }> = [];
  area.querySelectorAll("h1, h2, h3, h4, h5, h6").forEach((h) => {
    if (h.closest("script, style, noscript, template")) return;
    headings.push({ level: Number((h.rawTagName || "h0").slice(1)), text: visibleText(h) });
  });

  const alts: string[] = [];
  area.querySelectorAll("img").forEach((img) => {
    if (img.closest("noscript")) return;
    alts.push(normText(img.getAttribute("alt") || ""));
  });

  const buttons: string[] = [];
  area.querySelectorAll("a, button").forEach((el) => {
    if (isButtonLike(el)) buttons.push(visibleText(el));
  });

  return {
    headings,
    text: visibleText(area),
    images: { count: alts.length, alts },
    buttons,
    title: titleEl ? normText(titleEl.text) : "",
    description: metaContent(root, "description"),
    robots,
    canonical: canonicalOf(root),
  };
}

/* ------------------------------------------------------------------ compare */

const EXCERPT_MAX = 160;

function clip(s: string, max = EXCERPT_MAX): string {
  return s.length <= max ? s : s.slice(0, max - 1) + "…";
}

/** Index in `norm` that sits after `n` non-whitespace characters. */
function indexAfterCompact(norm: string, n: number): number {
  let seen = 0;
  for (let i = 0; i < norm.length; i++) {
    if (seen >= n) return i;
    if (!/[\s ​  ]/.test(norm[i])) seen++;
  }
  return norm.length;
}

/** A short excerpt of each text around the first place where they differ (whitespace does not count). */
export function diffExcerpts(a: string, b: string): { a: string; b: string } {
  const ca = compact(a);
  const cb = compact(b);
  let i = 0;
  const lim = Math.min(ca.length, cb.length);
  while (i < lim && ca[i] === cb[i]) i++;
  const cut = (s: string): string => {
    const at = indexAfterCompact(s, i);
    const start = Math.max(0, at - 40);
    const end = Math.min(s.length, start + EXCERPT_MAX);
    return (start > 0 ? "…" : "") + s.slice(start, end) + (end < s.length ? "…" : "");
  };
  return { a: cut(a), b: cut(b) };
}

export interface CompareOpts {
  kind: "PREVIEW" | "FINAL";
  /** The SEO of the pushed page version. Null when it has none. */
  seo: { title?: string; metadesc?: string; noindex?: boolean } | null;
}

function same(a: string, b: string): boolean {
  return compact(a) === compact(b);
}

function listLine(items: string[]): string {
  return items.join(" | ");
}

/** Checks the WordPress facts (`actual`) against the MarsOS render of the pinned version (`expected`). */
export function compareFacts(expected: PageFacts, actual: PageFacts, opts: CompareOpts): QaCheck[] {
  const checks: QaCheck[] = [];

  // h1
  const eh1 = expected.headings.filter((h) => h.level === 1).map((h) => h.text);
  const ah1 = actual.headings.filter((h) => h.level === 1).map((h) => h.text);
  const h1Same = eh1.length === ah1.length && eh1.every((t, i) => same(t, ah1[i]));
  checks.push({ key: "h1", label: "หัวข้อหลัก (H1)", ok: h1Same, expected: clip(listLine(eh1) || "(ไม่มี H1)"), actual: clip(listLine(ah1) || "(ไม่มี H1)") });

  // headings
  const eh = expected.headings.map((h) => "H" + h.level + " " + h.text);
  const ah = actual.headings.map((h) => "H" + h.level + " " + h.text);
  const hSame = eh.length === ah.length && eh.every((t, i) => same(t, ah[i]));
  if (hSame) {
    checks.push({ key: "headings", label: "ลำดับหัวข้อ", ok: true, expected: eh.length + " หัวข้อ", actual: ah.length + " หัวข้อ" });
  } else {
    const d = diffExcerpts(listLine(eh), listLine(ah));
    checks.push({
      key: "headings", label: "ลำดับหัวข้อ", ok: false,
      expected: eh.length + " หัวข้อ: " + d.a, actual: ah.length + " หัวข้อ: " + d.b,
    });
  }

  // text
  if (same(expected.text, actual.text)) {
    checks.push({ key: "text", label: "ข้อความในหน้า", ok: true, expected: clip(expected.text), actual: clip(actual.text) });
  } else {
    const d = diffExcerpts(expected.text, actual.text);
    checks.push({ key: "text", label: "ข้อความในหน้า", ok: false, expected: d.a, actual: d.b });
  }

  // images: the count must match; an alt text MarsOS has must be the same (WordPress may fill an empty alt itself)
  const altsOk = expected.images.alts.length === actual.images.alts.length &&
    expected.images.alts.every((alt, i) => alt === "" || same(alt, actual.images.alts[i]));
  const imagesOk = expected.images.count === actual.images.count && altsOk;
  checks.push({
    key: "images", label: "รูปภาพและข้อความแทนรูป (alt)", ok: imagesOk,
    expected: expected.images.count + " รูป" + (expected.images.alts.length ? ": " + clip(listLine(expected.images.alts), 100) : ""),
    actual: actual.images.count + " รูป" + (actual.images.alts.length ? ": " + clip(listLine(actual.images.alts), 100) : ""),
  });

  // buttons
  const bOk = expected.buttons.length === actual.buttons.length && expected.buttons.every((t, i) => same(t, actual.buttons[i]));
  checks.push({
    key: "buttons", label: "ปุ่มและลิงก์ปุ่ม", ok: bOk,
    expected: clip(expected.buttons.length + " ปุ่ม" + (expected.buttons.length ? ": " + listLine(expected.buttons) : "")),
    actual: clip(actual.buttons.length + " ปุ่ม" + (actual.buttons.length ? ": " + listLine(actual.buttons) : "")),
  });

  // SEO title and description: only when the pushed SEO has them
  const seoTitle = normText(opts.seo && opts.seo.title ? opts.seo.title : "");
  if (seoTitle) {
    // SEO plugins may add the site name, so the page title must contain the pushed one
    const ok = compact(actual.title).indexOf(compact(seoTitle)) !== -1;
    checks.push({ key: "title", label: "ชื่อหน้า (SEO title)", ok, expected: clip(seoTitle), actual: clip(actual.title || "(ไม่มี)") });
  }
  const seoDesc = normText(opts.seo && opts.seo.metadesc ? opts.seo.metadesc : "");
  if (seoDesc) {
    checks.push({ key: "description", label: "คำอธิบายหน้า (meta description)", ok: same(seoDesc, actual.description), expected: clip(seoDesc), actual: clip(actual.description || "(ไม่มี)") });
  }

  // noindex: a PREVIEW push must stay out of search engines; a FINAL one must be indexable unless its SEO says no
  const actualNoindex = actual.robots.indexOf("noindex") !== -1;
  const wantNoindex = opts.kind === "PREVIEW" ? true : !!(opts.seo && opts.seo.noindex === true);
  checks.push({
    key: "noindex", label: "การห้ามจัดทำดัชนี (noindex)", ok: actualNoindex === wantNoindex,
    expected: wantNoindex ? "noindex" : "ไม่มี noindex", actual: actualNoindex ? "noindex" : "ไม่มี noindex",
  });

  return checks;
}

export function structuralPageOk(checks: QaCheck[], httpStatus: number): boolean {
  return httpStatus >= 200 && httpStatus < 300 && checks.every((c) => c.ok);
}

/** A page that could not be fetched (or was not reached in time). */
export function unreachablePage(pageId: string, title: string, url: string, httpStatus: number, reason: string): QaStructuralPage {
  return {
    pageId, title: title.slice(0, 200), url, httpStatus, ok: false,
    checks: [{ key: "fetch", label: "เปิดหน้าเว็บ", ok: false, expected: "HTTP 2xx", actual: clip(reason) }],
  };
}

export function buildStructuralReport(pages: QaStructuralPage[], ranAt: string): QaStructuralReport {
  return { format: 1, ranAt, ok: pages.length > 0 && pages.every((p) => p.ok), pages };
}

/* ------------------------------------------------------------------ visual report */

export const QA_LIMITS = { pages: 200, note: 300, title: 200, approvalNote: 500, height: 1_000_000 } as const;

export type VisualParse = { ok: true; report: QaVisualReport } | { ok: false; errors: string[] };

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isRatio = (v: unknown): v is number => typeof v === "number" && isFinite(v) && v >= 0 && v <= 1;

function cleanStr(v: unknown, max: number): string | null {
  return typeof v === "string" ? v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, " ").trim().slice(0, max) : null;
}

/** Strict validation of an uploaded pixel report. `ok` is recomputed here, whatever the file says. */
export function parseVisualReport(raw: unknown, deploymentId: string, pageIds: string[]): VisualParse {
  const errors: string[] = [];
  if (!isRec(raw)) return { ok: false, errors: ["รายงานต้องเป็นอ็อบเจ็กต์ JSON"] };
  if (raw.format !== 1) errors.push("format ต้องเป็น 1");
  if (raw.deploymentId !== deploymentId) errors.push("deploymentId ไม่ตรงกับการ push นี้");
  const threshold = raw.threshold;
  if (!isRatio(threshold)) errors.push("threshold ต้องเป็นตัวเลข 0 ถึง 1");
  let ranAt = "";
  if (typeof raw.ranAt !== "string" || isNaN(new Date(raw.ranAt).getTime())) errors.push("ranAt ต้องเป็นวันที่แบบ ISO");
  else ranAt = new Date(raw.ranAt).toISOString();

  const pages: QaVisualPage[] = [];
  if (!Array.isArray(raw.pages)) errors.push("pages ต้องเป็นรายการ");
  else if (raw.pages.length > QA_LIMITS.pages) errors.push("มีหน้าเกิน " + QA_LIMITS.pages + " หน้า");
  else {
    const seen: Record<string, true> = {};
    raw.pages.forEach((p, pi) => {
      const at = "pages[" + pi + "]";
      if (!isRec(p)) { errors.push(at + " ไม่ถูกต้อง"); return; }
      const pageId = typeof p.pageId === "string" ? p.pageId : "";
      if (!pageId || pageIds.indexOf(pageId) === -1) { errors.push(at + ": ไม่รู้จัก pageId"); return; }
      if (seen[pageId]) { errors.push(at + ": pageId ซ้ำ"); return; }
      seen[pageId] = true;
      const title = cleanStr(p.title, QA_LIMITS.title);
      if (title === null) errors.push(at + ": title ต้องเป็นข้อความ");
      const shots: QaVisualShot[] = [];
      if (!Array.isArray(p.shots)) { errors.push(at + ": shots ต้องเป็นรายการ"); return; }
      if (p.shots.length > QA_VIEWPORTS.length) { errors.push(at + ": shots มากเกินไป"); return; }
      const vseen: Record<number, true> = {};
      p.shots.forEach((s, si) => {
        const sAt = at + ".shots[" + si + "]";
        if (!isRec(s)) { errors.push(sAt + " ไม่ถูกต้อง"); return; }
        const vp = QA_VIEWPORTS.find((v) => v === s.viewport);
        if (vp === undefined) { errors.push(sAt + ": viewport ต้องเป็น " + QA_VIEWPORTS.join(", ")); return; }
        if (vseen[vp]) { errors.push(sAt + ": viewport ซ้ำ"); return; }
        vseen[vp] = true;
        let diffRatio: number | null = null;
        if (s.diffRatio !== null && s.diffRatio !== undefined) {
          if (!isRatio(s.diffRatio)) { errors.push(sAt + ": diffRatio ต้องเป็น 0 ถึง 1 หรือ null"); return; }
          diffRatio = s.diffRatio;
        }
        const heights: Array<number | null> = [];
        for (const key of ["marsosHeight", "wpHeight"]) {
          const h = s[key];
          if (h === null || h === undefined) { heights.push(null); continue; }
          if (typeof h !== "number" || !isFinite(h) || h < 0 || h > QA_LIMITS.height) { errors.push(sAt + ": " + key + " ไม่ถูกต้อง"); return; }
          heights.push(Math.round(h));
        }
        let note: string | null = null;
        if (s.note !== null && s.note !== undefined) {
          note = cleanStr(s.note, QA_LIMITS.note);
          if (note === null) { errors.push(sAt + ": note ต้องเป็นข้อความ"); return; }
          if (note === "") note = null;
        }
        shots.push({ viewport: vp, diffRatio, marsosHeight: heights[0], wpHeight: heights[1], note });
      });
      shots.sort((x, y) => QA_VIEWPORTS.indexOf(x.viewport) - QA_VIEWPORTS.indexOf(y.viewport));
      pages.push({ pageId, title: title || "", shots });
    });
  }
  if (errors.length > 0 || typeof threshold !== "number") return { ok: false, errors: errors.slice(0, 20) };

  const ok = pages.length > 0 && pages.every((p) =>
    QA_VIEWPORTS.every((v) => p.shots.some((s) => s.viewport === v)) &&
    p.shots.every((s) => s.diffRatio !== null && s.diffRatio <= threshold));
  return { ok: true, report: { format: 1, ranAt, deploymentId, threshold, ok, pages } };
}

/* ------------------------------------------------------------------ stored state */

function readStructural(v: unknown): QaStructuralReport | null {
  if (!isRec(v) || v.format !== 1 || !Array.isArray(v.pages) || typeof v.ranAt !== "string" || typeof v.ok !== "boolean") return null;
  return v as unknown as QaStructuralReport;
}

function readVisual(v: unknown): QaVisualReport | null {
  if (!isRec(v) || v.format !== 1 || !Array.isArray(v.pages) || typeof v.ranAt !== "string" || typeof v.ok !== "boolean") return null;
  return v as unknown as QaVisualReport;
}

function readApproval(v: unknown): QaApproval | null {
  if (!isRec(v) || typeof v.approvedAt !== "string" || typeof v.approvedById !== "string") return null;
  return {
    approvedAt: v.approvedAt,
    approvedById: v.approvedById,
    approvedByName: typeof v.approvedByName === "string" ? v.approvedByName : "",
    note: typeof v.note === "string" ? v.note : null,
  };
}

/** Lenient reader of WbDeployment.qa: anything broken becomes "not done yet". */
export function parseQaState(text: string | null | undefined): QaState {
  if (!text) return { ...EMPTY_QA };
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return { ...EMPTY_QA };
  }
  if (!isRec(v)) return { ...EMPTY_QA };
  return { structural: readStructural(v.structural), visual: readVisual(v.visual), approval: readApproval(v.approval) };
}

/** Why QA may not be approved yet, or null when it may. A failing pixel report needs a note. */
export function approvalBlocker(qa: QaState, note: string | null): string | null {
  if (!qa.structural) return "ต้องตรวจโครงสร้างหน้าเว็บก่อนอนุมัติ QA";
  if (!qa.structural.ok) return "ผลตรวจโครงสร้างยังไม่ผ่าน แก้ปัญหาแล้วตรวจใหม่ก่อนอนุมัติ QA";
  if (qa.visual && !qa.visual.ok && !(note && note.trim())) return "ผลเทียบภาพไม่ผ่าน กรุณาใส่หมายเหตุอธิบายเหตุผลที่ยังอนุมัติ";
  return null;
}
