/** Pure filtering / sorting for the Website Projects list. No React, no server imports. */
import { PROJECT_STATUSES, type PagePreview, type ProjectListItem, type ProjectStatus } from "../../lib/website-builder/types";

export type ProjectSort = "recent" | "pages" | "name";

export interface ProjectFilter {
  q: string;
  status: ProjectStatus | "ALL";
  customerId: string; // "ALL" = every customer
}

/** Same matching as the page always had: status, customer, then name / customer name / brief contains the search text. */
export function filterProjects(list: ProjectListItem[], f: ProjectFilter): ProjectListItem[] {
  const needle = f.q.trim().toLowerCase();
  return list.filter((p) => {
    if (f.status !== "ALL" && p.status !== f.status) return false;
    if (f.customerId !== "ALL" && p.customerId !== f.customerId) return false;
    if (!needle) return true;
    return [p.name, p.customerName, p.brief].some((v) => (v ?? "").toLowerCase().includes(needle));
  });
}

function byUpdatedDesc(a: ProjectListItem, b: ProjectListItem): number {
  return b.updatedAt < a.updatedAt ? -1 : b.updatedAt > a.updatedAt ? 1 : 0;
}

/** Returns a new array; the input is not changed. */
export function sortProjects(list: ProjectListItem[], sort: ProjectSort): ProjectListItem[] {
  const out = [...list];
  if (sort === "pages") return out.sort((a, b) => b.pageCount - a.pageCount || byUpdatedDesc(a, b));
  if (sort === "name") return out.sort((a, b) => a.name.localeCompare(b.name, "th"));
  return out.sort(byUpdatedDesc);
}

/** One entry per status that has at least one project, in PROJECT_STATUSES order. */
export function statusCounts(list: ProjectListItem[]): { status: ProjectStatus; count: number }[] {
  const n = new Map<ProjectStatus, number>();
  for (const p of list) n.set(p.status, (n.get(p.status) ?? 0) + 1);
  return PROJECT_STATUSES.flatMap((status) => {
    const count = n.get(status) ?? 0;
    return count > 0 ? [{ status, count }] : [];
  });
}

export type PageTile =
  | { kind: "page"; id: string; title: string; isHome: boolean; text: string }
  | { kind: "more"; count: number };

/** First one or two characters of a page title, upper-cased. */
export function tileText(title: string): string {
  return Array.from(title.trim()).slice(0, 2).join("").toUpperCase();
}

/**
 * At most `max` tiles. When the project has more pages than tiles, the last tile is "+N"
 * and stands for every page that has no tile of its own.
 */
export function pageTiles(previews: PagePreview[], pageCount: number, max = 5): PageTile[] {
  const total = Math.max(pageCount, previews.length);
  if (total === 0 || max <= 0) return [];
  const toTile = (p: PagePreview): PageTile => ({ kind: "page", id: p.id, title: p.title, isHome: p.isHome, text: tileText(p.title) });
  if (total <= max) return previews.slice(0, max).map(toTile);
  const shown = previews.slice(0, max - 1).map(toTile);
  return [...shown, { kind: "more", count: total - shown.length }];
}
