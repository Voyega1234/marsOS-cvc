/** Pure logic of the Company Profile "add content" panel (no React, no network). */
import type { CompanyAnalysis } from "@/lib/website-builder/ai/api-types";
import type { BrandColor } from "@/lib/website-builder/types";
import type { ExtractedSource, ImportedItem, ImportSourceKind } from "@/lib/website-builder/profile-import/types";
import { PROFILE_IMAGE_LIMITS } from "@/lib/website-builder/ai/profile-images";
import type { AnalysisKey } from "./ai/ai-logic";

export const MAX_SOURCES = 6;
export const MAX_LINKS = 5;
export const MAX_FILE_BYTES = 4_000_000;
export const NOTES_MAX = 60_000;
export const URLS_MAX = 30;
export const URL_MAX_CHARS = 300;
const LIST_MAX = 30;

/** The whole profile as sent by PUT /customers/[id]/profile. */
export interface ProfileDraft {
  businessSummary: string;
  services: string[];
  targetAudience: string;
  toneOfVoice: string;
  sellingPoints: string[];
  brandColors: BrandColor[];
  brandFonts: string[];
  logoAssetId: string | null;
  sourceNotes: string;
  sourceUrls: string[];
}

/** Only the fields a panel wants to change. */
export interface ProfileDraftPatch {
  businessSummary?: string;
  services?: string[];
  targetAudience?: string;
  toneOfVoice?: string;
  sellingPoints?: string[];
  brandColors?: BrandColor[];
  brandFonts?: string[];
  sourceUrls?: string[];
  sourceNotes?: string;
}

const KIND_LABEL: Record<ImportSourceKind, string> = {
  docx: "Word",
  pptx: "PowerPoint",
  xlsx: "Excel",
  csv: "CSV",
  google_doc: "Google Docs",
  google_sheet: "Google Sheets",
  google_slides: "Google Slides",
  web_page: "หน้าเว็บ",
};

export function kindLabel(kind: ImportSourceKind): string {
  return KIND_LABEL[kind] ?? kind;
}

export function unitLabel(kind: ImportSourceKind): string {
  switch (kind) {
    case "docx":
    case "google_doc":
      return "ย่อหน้า";
    case "pptx":
    case "google_slides":
      return "สไลด์";
    case "xlsx":
    case "csv":
    case "google_sheet":
      return "แถว";
    default:
      return "หน้า";
  }
}

/** Links typed one per line (spaces also separate). Keeps the first MAX_LINKS; the server validates the URLs. */
export function parseLinkLines(text: string): { urls: string[]; tooMany: boolean } {
  const seen = new Set<string>();
  const all: string[] = [];
  for (const part of text.split(/[\s]+/)) {
    const u = part.trim();
    if (!u || seen.has(u)) continue;
    seen.add(u);
    all.push(u);
  }
  return { urls: all.slice(0, MAX_LINKS), tooMany: all.length > MAX_LINKS };
}

/** A link for comparing only: trimmed, no #fragment, no trailing "/", host in lower case. */
export function normalizeLink(url: string): string {
  let u = url.trim();
  const hash = u.indexOf("#");
  if (hash >= 0) u = u.slice(0, hash);
  u = u.replace(/\/+$/, "");
  return u.replace(/^([a-z][a-z0-9+.-]*:\/\/)([^/?#]*)/i, (_m, scheme: string, host: string) => scheme.toLowerCase() + host.toLowerCase());
}

/** The pasted links (as parseLinkLines reads them) that no item has read yet: matched on the item's inputUrl or url. */
export function pendingLinks(linkText: string, items: ImportedItem[]): string[] {
  const read = new Set<string>();
  for (const it of items) {
    if (it.source.inputUrl) read.add(normalizeLink(it.source.inputUrl));
    if (it.source.url) read.add(normalizeLink(it.source.url));
  }
  return parseLinkLines(linkText).urls.filter((u) => !read.has(normalizeLink(u)));
}

/** Thai problem text when `added` slices cannot join the `existing` ones, otherwise null. */
export function checkDesignImages(existing: readonly string[], added: readonly string[]): string | null {
  if (existing.length + added.length > PROFILE_IMAGE_LIMITS.count) return `รูปรวมกันมากเกินไป แนบได้ไม่เกิน ${PROFILE_IMAGE_LIMITS.count} ส่วน ลบรูปเดิมก่อน`;
  let total = 0;
  for (const x of existing) total += x.length;
  for (const x of added) {
    if (x.length > PROFILE_IMAGE_LIMITS.dataUrlChars) return "รูปใหญ่เกินไป กรุณาย่อรูปก่อนแนบ";
    total += x.length;
  }
  if (total > PROFILE_IMAGE_LIMITS.totalChars) return "รูปรวมกันใหญ่เกินไป ลบรูปเดิมก่อน";
  return null;
}

const TEXT_KEYS = ["businessSummary", "targetAudience", "toneOfVoice"] as const;
const LIST_KEYS = ["services", "sellingPoints", "brandFonts"] as const;

/** One suggestion set from many sources: first non-empty text wins, lists are merged in source order. */
export function combineSuggestions(items: ImportedItem[]): CompanyAnalysis {
  const out: CompanyAnalysis = { unknown: [] };
  const o = out as unknown as Record<string, unknown>;
  for (const key of TEXT_KEYS) {
    for (const it of items) {
      const v = (it.suggestions as unknown as Record<string, unknown>)[key];
      if (typeof v === "string" && v.trim()) {
        o[key] = v;
        break;
      }
    }
  }
  for (const key of LIST_KEYS) {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const it of items) {
      const v = (it.suggestions as unknown as Record<string, unknown>)[key];
      if (!Array.isArray(v)) continue;
      for (const s of v as unknown[]) {
        if (typeof s !== "string") continue;
        const t = s.trim();
        const k = t.toLowerCase();
        if (!t || seen.has(k) || list.length >= LIST_MAX) continue;
        seen.add(k);
        list.push(t);
      }
    }
    if (list.length > 0) o[key] = list;
  }
  const seenColor = new Set<string>();
  const colors: BrandColor[] = [];
  for (const it of items) {
    const v = it.suggestions.brandColors;
    if (!Array.isArray(v)) continue;
    for (const c of v) {
      const k = (c?.value ?? "").trim().toLowerCase();
      if (!k || seenColor.has(k) || colors.length >= LIST_MAX) continue;
      seenColor.add(k);
      colors.push({ name: c.name, value: c.value });
    }
  }
  if (colors.length > 0) out.brandColors = colors;
  return out;
}

/** True when any of the seven profile keys carries content. */
export function hasSuggestion(a: Partial<CompanyAnalysis>): boolean {
  const r = a as unknown as Record<string, unknown>;
  for (const key of [...TEXT_KEYS, ...LIST_KEYS, "brandColors"]) {
    const v = r[key];
    if (typeof v === "string" ? v.trim() : Array.isArray(v) && v.length > 0) return true;
  }
  return false;
}

/** Only the ticked keys that have a value. */
export function draftPatchFromAnalysis(analysis: Partial<CompanyAnalysis>, ticked: readonly AnalysisKey[]): ProfileDraftPatch {
  const patch: Record<string, unknown> = {};
  const a = analysis as unknown as Record<string, unknown>;
  for (const key of ticked) {
    const v = a[key];
    if (typeof v === "string") {
      if (v.trim()) patch[key] = v;
    } else if (Array.isArray(v) && v.length > 0) {
      patch[key] = key === "brandColors" ? (v as BrandColor[]).map((c) => ({ name: c.name, value: c.value })) : (v as string[]).slice();
    }
  }
  return patch as ProfileDraftPatch;
}

/** One line for the source notes, e.g. "[นำเข้า 2026-11-29] brief.docx (Word, 12 ย่อหน้า)". */
export function sourceNoteLine(source: ExtractedSource, date: string): string {
  return `[นำเข้า ${date}] ${source.label} (${kindLabel(source.kind)}, ${source.units} ${unitLabel(source.kind)})`;
}

/** Local date as YYYY-MM-DD. */
export function localDateString(now: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

/**
 * Appends note lines (and optionally each full text under its line, by index) to the notes, separated by a blank line.
 * Never exceeds NOTES_MAX, never shortens the existing notes, never repeats a line already present.
 */
export function appendNotes(current: string, lines: string[], fullTexts: string[]): { value: string; cut: boolean } {
  const SEP = "\n\n";
  let cut = false;
  let used = current.length;
  const kept: { line: string; text: string }[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line || seen.has(line) || current.includes(line)) continue;
    seen.add(line);
    const sep = used > 0 ? SEP.length : 0;
    const room = NOTES_MAX - used - sep;
    if (room <= 0) {
      cut = true;
      continue;
    }
    const part = line.length > room ? line.slice(0, room) : line;
    if (part.length < line.length) cut = true;
    used += sep + part.length;
    kept.push({ line: part, text: fullTexts[i] ?? "" });
  }
  // Leftover room goes to the full texts, in order.
  for (const k of kept) {
    if (!k.text) continue;
    const room = NOTES_MAX - used - 1;
    if (room <= 0) {
      cut = true;
      k.text = "";
      continue;
    }
    if (k.text.length > room) {
      k.text = k.text.slice(0, room);
      cut = true;
    }
    used += 1 + k.text.length;
  }
  if (kept.length === 0) return { value: current, cut };
  const blocks = kept.map((k) => (k.text ? `${k.line}\n${k.text}` : k.line));
  return { value: current.length > 0 ? current + SEP + blocks.join(SEP) : blocks.join(SEP), cut };
}

/** Existing URLs first, then the new http(s) ones of at most 300 chars; no duplicates; at most 30. */
export function mergeSourceUrls(current: string[], add: (string | null)[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const push = (u: string) => {
    if (seen.has(u) || out.length >= URLS_MAX) return;
    seen.add(u);
    out.push(u);
  };
  for (const c of current) if (c) push(c);
  for (const a of add) {
    const u = (a ?? "").trim();
    if (!u || u.length > URL_MAX_CHARS || !/^https?:\/\//i.test(u)) continue;
    push(u);
  }
  return out;
}

const URL_RE = /https?:\/\/|www\./i;
const EMAIL_RE = /[^\s@]+@[^\s@]+\.[^\s@]+/;
const PHONE_RE = /\d(?:[\s-]*\d){7,}/;

/** True when a value holds a URL, an email or a phone-like number: the screen marks it "ตรวจสอบก่อนใช้". */
export function needsReview(value: string | string[] | BrandColor[] | undefined): boolean {
  if (value === undefined || value === null) return false;
  const texts: string[] = [];
  if (typeof value === "string") texts.push(value);
  else {
    for (const v of value as Array<string | BrandColor>) {
      if (typeof v === "string") texts.push(v);
      else if (v) texts.push(v.name ?? "", v.value ?? "");
    }
  }
  return texts.some((t) => URL_RE.test(t) || EMAIL_RE.test(t) || PHONE_RE.test(t));
}
