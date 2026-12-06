/**
 * Pure decisions of the "let the AI build the site" screen: run state, upload pre-checks, screenshot quality ladder,
 * channel form helpers. No React and no DOM here, so node:test can cover it.
 */
import {
  CHANNEL_LIMITS, EMPTY_CHANNELS, SCREENSHOT_LIMITS, SOURCE_FILES_PER_PROJECT, SOURCE_LIMITS,
  type ChannelLinks, type SourcesAnswer,
} from "@/lib/website-builder/sources/types";
import { sourceKindForFile } from "@/lib/website-builder/sources/upload-logic";

/* ---------- Run state ---------- */

export type BuildStatus = "queued" | "building" | "done" | "failed";

export interface BuildItem {
  key: string;
  title: string;
  slug: string;
  sections: number;
  /** The empty page the plan step created. */
  pageId: string;
  isHome: boolean;
  status: BuildStatus;
  error?: string;
  dropped: string[];
  needsImage: string[];
  /** Page id the page-build step answered with. */
  builtPageId?: string;
}

export interface SavedRun {
  planJobId: string;
  items: BuildItem[];
}

export const PARALLEL_PAGES = 2;

const STATUSES: BuildStatus[] = ["queued", "building", "done", "failed"];

interface PlanPageLike {
  key: string;
  sections: number;
  page: { id: string; title: string; slug: string; isHome: boolean };
}

export function itemsFromPlan(pages: PlanPageLike[]): BuildItem[] {
  return pages.map((p) => ({
    key: p.key,
    title: p.page.title,
    slug: p.page.slug,
    sections: p.sections,
    pageId: p.page.id,
    isHome: p.page.isHome,
    status: "queued" as const,
    dropped: [],
    needsImage: [],
  }));
}

function patch(items: BuildItem[], key: string, fn: (i: BuildItem) => BuildItem): BuildItem[] {
  return items.map((i) => (i.key === key ? fn(i) : i));
}

/** Keys to start now, in plan order. Nothing starts while stopped or not running; at most `limit` pages are in flight. */
export function nextToStart(items: BuildItem[], o: { running: boolean; limit?: number; stopped: boolean }): string[] {
  if (!o.running || o.stopped) return [];
  const limit = o.limit ?? PARALLEL_PAGES;
  const inFlight = items.filter((i) => i.status === "building").length;
  const slots = Math.max(0, limit - inFlight);
  return items.filter((i) => i.status === "queued").slice(0, slots).map((i) => i.key);
}

export function markBuilding(items: BuildItem[], key: string): BuildItem[] {
  return patch(items, key, (i) => ({ ...i, status: "building", error: undefined }));
}

export function markDone(
  items: BuildItem[],
  key: string,
  res: { pageId: string; dropped?: string[]; needsImage?: string[] },
): BuildItem[] {
  return patch(items, key, (i) => ({
    ...i, status: "done", error: undefined, builtPageId: res.pageId, dropped: res.dropped ?? [], needsImage: res.needsImage ?? [],
  }));
}

export function markFailed(items: BuildItem[], key: string, error: string): BuildItem[] {
  return patch(items, key, (i) => ({ ...i, status: "failed", error }));
}

/** Puts a failed page back in the queue. Other statuses are left alone. */
export function retry(items: BuildItem[], key: string): BuildItem[] {
  return patch(items, key, (i) => (i.status === "failed" ? { ...i, status: "queued", error: undefined } : i));
}

export function progress(items: BuildItem[]): { done: number; total: number; failed: number; percent: number; allDone: boolean } {
  const total = items.length;
  const done = items.filter((i) => i.status === "done").length;
  const failed = items.filter((i) => i.status === "failed").length;
  return { done, total, failed, percent: total === 0 ? 0 : Math.round((done / total) * 100), allDone: total > 0 && done === total };
}

export function hasPending(items: BuildItem[]): boolean {
  return items.some((i) => i.status === "queued" || i.status === "building");
}

export function homeItem(items: BuildItem[]): BuildItem | null {
  return items.find((i) => i.isHome) ?? items[0] ?? null;
}

const strArr = (v: unknown): string[] | null =>
  Array.isArray(v) && v.every((x) => typeof x === "string") ? (v as string[]) : null;

/** Rebuilds a saved run. A page that was building becomes queued. Returns null for malformed data. */
export function restore(saved: unknown): SavedRun | null {
  if (!saved || typeof saved !== "object") return null;
  const s = saved as Record<string, unknown>;
  if (typeof s.planJobId !== "string" || !s.planJobId || !Array.isArray(s.items) || s.items.length === 0) return null;
  const items: BuildItem[] = [];
  for (const raw of s.items) {
    if (!raw || typeof raw !== "object") return null;
    const r = raw as Record<string, unknown>;
    const dropped = strArr(r.dropped);
    const needsImage = strArr(r.needsImage);
    if (
      typeof r.key !== "string" || typeof r.title !== "string" || typeof r.slug !== "string" || typeof r.pageId !== "string" ||
      typeof r.sections !== "number" || typeof r.isHome !== "boolean" ||
      typeof r.status !== "string" || !STATUSES.includes(r.status as BuildStatus) || !dropped || !needsImage
    ) return null;
    if (r.error !== undefined && typeof r.error !== "string") return null;
    if (r.builtPageId !== undefined && typeof r.builtPageId !== "string") return null;
    const status = r.status === "building" ? "queued" : (r.status as BuildStatus);
    items.push({
      key: r.key, title: r.title, slug: r.slug, sections: r.sections, pageId: r.pageId, isHome: r.isHome,
      status, error: r.error as string | undefined, dropped, needsImage, builtPageId: r.builtPageId as string | undefined,
    });
  }
  return { planJobId: s.planJobId, items };
}

/* ---------- Upload pre-checks (a Thai message, or null when fine) ---------- */

const MB = 1024 * 1024;
export const MAX_SCREENSHOT_FILE_BYTES = 25 * MB;
const SCREENSHOT_MIMES = ["image/png", "image/jpeg", "image/webp"];
const ASSET_MIMES = ["image/png", "image/jpeg", "image/webp", "image/gif"];

export function checkSourceFile(f: { name: string; size: number }, fileCount: number): string | null {
  if (fileCount >= SOURCE_FILES_PER_PROJECT) return `เพิ่มไฟล์ได้สูงสุด ${SOURCE_FILES_PER_PROJECT} ไฟล์ต่อโปรเจกต์`;
  if (!sourceKindForFile(f.name)) return "รองรับเฉพาะไฟล์ Word, Excel, PowerPoint, CSV, ข้อความ (.txt, .md) หรือ Figma (.json)";
  if (f.size <= 0) return "ไฟล์ว่างเปล่า";
  if (f.size > SOURCE_LIMITS.fileBytes) return "ไฟล์ใหญ่เกิน 4 MB";
  return null;
}

export function checkScreenshotFile(f: { type: string; size: number }, screenshotCount: number): string | null {
  if (screenshotCount >= SCREENSHOT_LIMITS.perProject) return `เพิ่มรูปหน้าเว็บได้สูงสุด ${SCREENSHOT_LIMITS.perProject} ชุดต่อโปรเจกต์`;
  if (!SCREENSHOT_MIMES.includes(f.type)) return "รองรับเฉพาะรูป PNG, JPEG หรือ WebP";
  if (f.size <= 0) return "ไฟล์ว่างเปล่า";
  if (f.size > MAX_SCREENSHOT_FILE_BYTES) return "รูปนี้ใหญ่เกินไป กรุณาย่อรูปก่อนอัปโหลด";
  return null;
}

export function checkAssetFile(f: { type: string; size: number }): string | null {
  if (!ASSET_MIMES.includes(f.type)) return "รองรับเฉพาะรูป PNG, JPEG, WebP หรือ GIF";
  if (f.size <= 0) return "ไฟล์ว่างเปล่า";
  if (f.size > 4 * MB) return "รูปใหญ่เกิน 4 MB";
  return null;
}

/* ---------- Screenshot quality ladder ---------- */

export const QUALITY_LADDER = [0.8, 0.7, 0.6, 0.5, 0.4] as const;
export const SCREENSHOT_TOO_BIG = "รูปนี้ใหญ่เกินไป กรุณาย่อรูปก่อนอัปโหลด";

/** True when every slice and the sum of all slices stay inside the server limits. */
export function fitsScreenshotLimits(lengths: number[]): boolean {
  if (lengths.length < 1 || lengths.length > SOURCE_LIMITS.screenshotSlices) return false;
  let total = 0;
  for (const n of lengths) {
    if (!(n > 0) || n > SCREENSHOT_LIMITS.sliceChars) return false;
    total += n;
  }
  return total <= SCREENSHOT_LIMITS.totalChars;
}

/** First quality of the ladder whose slice lengths fit, or null. `lengthsAt` renders the slices at a quality and returns their data URL lengths. */
export function pickQuality(lengthsAt: (quality: number) => number[]): number | null {
  for (const q of QUALITY_LADDER) {
    if (fitsScreenshotLimits(lengthsAt(q))) return q;
  }
  return null;
}

/* ---------- Sources readiness ---------- */

export function sourcesReady(a: Pick<SourcesAnswer, "sources" | "note">): boolean {
  if (a.sources.some((s) => (s.kind === "doc" || s.kind === "figma") && s.chars > 0)) return true;
  if (a.sources.some((s) => s.kind === "screenshot")) return true;
  return a.note.trim().length > 0;
}

/* ---------- Channels form ---------- */

const cleanList = (list: string[] | undefined, max: number): string[] =>
  (list ?? []).map((s) => (typeof s === "string" ? s.trim() : "")).filter((s) => s.length > 0).slice(0, max);

export function cleanChannels(c: Partial<ChannelLinks>): ChannelLinks {
  const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  return {
    youtube: cleanList(c.youtube, CHANNEL_LIMITS.youtube),
    youtubeChannel: str(c.youtubeChannel, CHANNEL_LIMITS.urlChars),
    facebook: str(c.facebook, CHANNEL_LIMITS.urlChars),
    instagram: str(c.instagram, CHANNEL_LIMITS.urlChars),
    tiktok: str(c.tiktok, CHANNEL_LIMITS.urlChars),
    line: str(c.line, CHANNEL_LIMITS.urlChars),
    phones: cleanList(c.phones, CHANNEL_LIMITS.phones),
    emails: cleanList(c.emails, CHANNEL_LIMITS.emails),
    address: str(c.address, CHANNEL_LIMITS.addressChars),
    mapUrl: str(c.mapUrl, CHANNEL_LIMITS.urlChars),
  };
}

export function channelsEqual(a: Partial<ChannelLinks>, b: Partial<ChannelLinks>): boolean {
  return JSON.stringify(cleanChannels(a)) === JSON.stringify(cleanChannels(b));
}

export function emptyChannels(): ChannelLinks {
  return { ...EMPTY_CHANNELS, youtube: [], phones: [], emails: [] };
}
