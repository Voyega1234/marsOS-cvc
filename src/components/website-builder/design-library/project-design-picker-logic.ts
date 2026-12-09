/** Pure helpers of the design picker inside step 2 of a project. */
import type { DesignLibraryCard } from "@/lib/website-builder/design-library-types";

/** Appends `next` to `prev`, drops ids already seen, keeps first-seen order. */
export function mergeCards(prev: readonly DesignLibraryCard[], next: readonly DesignLibraryCard[]): DesignLibraryCard[] {
  const seen = new Set<string>();
  const out: DesignLibraryCard[] = [];
  for (const list of [prev, next]) {
    for (const c of list) {
      if (seen.has(c.id)) continue;
      seen.add(c.id);
      out.push(c);
    }
  }
  return out;
}

/** The card in use first, the others in their order. Unchanged when the id is null or not on the list. */
export function orderWithInUseFirst(cards: readonly DesignLibraryCard[], libraryId: string | null): DesignLibraryCard[] {
  if (!libraryId) return cards.slice();
  const used = cards.find((c) => c.id === libraryId);
  if (!used) return cards.slice();
  return [used, ...cards.filter((c) => c.id !== libraryId)];
}

/** True when changing the design is a real change: the project already has a design or already has pages. */
export function needsConfirm(current: { libraryId: string | null; hasDesign: boolean }, pageCount: number): boolean {
  return current.hasDesign || current.libraryId !== null || pageCount > 0;
}
