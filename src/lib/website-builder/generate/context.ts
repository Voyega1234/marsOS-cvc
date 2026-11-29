/** What every section builder receives: the page builder, copy, look, the company data and the per-page counters. */
import type { CompanyProfileDto } from "../types";
import type { DocBuilder } from "./builder";
import type { Copy } from "./copy";
import type { Bg, Look } from "./layout";
import type { GenerateImage, PageKey } from "./types";
import { clean, plain } from "./text-utils";

/** The company facts we may state: only what the profile really holds, cleaned. */
export interface ProfileView {
  summary: string;
  services: string[];
  audience: string;
  points: string[];
}

function list(values: unknown, max: number, len: number): string[] {
  if (!Array.isArray(values)) return [];
  const out: string[] = [];
  for (const v of values) {
    const t = plain(v, len);
    if (t.length > 0 && out.indexOf(t) < 0) out.push(t);
    if (out.length >= max) break;
  }
  return out;
}

export function viewProfile(p: CompanyProfileDto | null): ProfileView {
  if (!p) return { summary: "", services: [], audience: "", points: [] };
  return {
    summary: clean(p.businessSummary).replace(/[<>]/g, ""),
    services: list(p.services, 6, 80),
    audience: plain(p.targetAudience, 300),
    points: list(p.sellingPoints, 6, 120),
  };
}

export interface Ctx {
  b: DocBuilder;
  copy: Copy;
  look: Look;
  name: string;
  profile: ProfileView;
  /** Pages of the site, in order. */
  keys: PageKey[];
  linkFor(key: PageKey): { pageId: string } | null;
  nextImage(): GenerateImage | null;
  logoAssetId?: string;
  /** The next alternating section background (background / surface). */
  alt(): Bg;
  setLastBg(bg: Bg): void;
  icon(i: number): string;
}

const ICONS = [
  "fas fa-check-circle", "fas fa-star", "fas fa-bolt", "fas fa-shield-alt", "fas fa-lightbulb", "fas fa-users",
  "fas fa-chart-line", "fas fa-cog", "fas fa-heart", "fas fa-gem", "fas fa-handshake", "fas fa-rocket",
];

export function iconAt(i: number): string {
  return ICONS[((i % ICONS.length) + ICONS.length) % ICONS.length];
}

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
