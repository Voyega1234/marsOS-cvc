/** What every section builder receives: the page builder, copy, look, the company data and the per-page counters. */
import type { CompanyProfileDto } from "../types";
import type { DocBuilder } from "./builder";
import type { Copy } from "./copy";
import type { Bg, Look } from "./layout";
import type { GenerateImage, PageKey } from "./types";
import { stripDecorationIn } from "../humanizer";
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
    const t = plain(stripDecorationIn(v), len);
    if (t.length > 0 && out.indexOf(t) < 0) out.push(t);
    if (out.length >= max) break;
  }
  return out;
}

/** Emoji, decorative symbols and em or en dashes in a stored profile never reach a generated page (see ../humanizer). */
export function viewProfile(p: CompanyProfileDto | null): ProfileView {
  if (!p) return { summary: "", services: [], audience: "", points: [] };
  return {
    summary: clean(stripDecorationIn(p.businessSummary)).replace(/[<>]/g, ""),
    services: list(p.services, 6, 80),
    audience: plain(stripDecorationIn(p.targetAudience), 300),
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

/** Plain, literal icons. Star, rocket, bolt, lightbulb, gem and heart are left out: they are the stock set of a generated page. */
const ICONS = [
  "fas fa-check-circle", "fas fa-clipboard-check", "fas fa-comments", "fas fa-shield-alt", "fas fa-tools", "fas fa-users",
  "fas fa-chart-line", "fas fa-cog", "fas fa-briefcase", "fas fa-calendar-check", "fas fa-handshake", "fas fa-file-alt",
];

export function iconAt(i: number): string {
  return ICONS[((i % ICONS.length) + ICONS.length) % ICONS.length];
}

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
