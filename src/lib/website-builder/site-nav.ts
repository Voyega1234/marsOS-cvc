/**
 * The site menu is derived from the page list, never stored on its own: one source of truth for the preview, the
 * client link and the WordPress push. Pure and client-safe.
 *
 * Page settings read here: `hideFromMenu: true` leaves a page out, `navLabel` replaces the title in the menu.
 */
import type { NavMenuInput } from "./elementor/site-types";

export const PRIMARY_MENU_KEY = "primary";
/** The compiler refuses a menu with more items than this (MAX_MENU_ITEMS in elementor/site.ts). */
export const MENU_ITEM_LIMIT = 30;

export interface NavPage {
  id: string;
  title: string;
  pageType: string;
  sortOrder: number;
  isHome: boolean;
  settings: Record<string, unknown>;
}

function menuLabel(page: NavPage): string {
  const custom = page.settings.navLabel;
  const raw = typeof custom === "string" && custom.trim() !== "" ? custom : page.title;
  // Plain text, 100 characters at most (the compiler's rule for a label).
  return raw.replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, 100) || "หน้า";
}

/** Home first, then by sortOrder, then by id so the order never depends on the database. */
export function orderPages<T extends NavPage>(pages: readonly T[]): T[] {
  return pages.slice().sort((a, b) => {
    if (a.isHome !== b.isHome) return a.isHome ? -1 : 1;
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

export function deriveNavigation(pages: readonly NavPage[]): NavMenuInput[] {
  const items = orderPages(pages)
    .filter((p) => p.pageType === "PAGE" && p.settings.hideFromMenu !== true)
    .slice(0, MENU_ITEM_LIMIT)
    .map((p) => ({ id: `p-${p.id}`.slice(0, 64), label: menuLabel(p), pageId: p.id }));
  if (items.length === 0) return [];
  return [{ key: PRIMARY_MENU_KEY, name: "เมนูหลัก", items }];
}
