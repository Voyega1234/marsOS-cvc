export const PAGE_SIZE = 50;

/**
 * One page of an already filtered list. The page number comes from the URL, so anything
 * unreadable is page 1 and a number past the end is the last page.
 */
export function paginate<T>(items: T[], pageParam: string | undefined, size: number = PAGE_SIZE) {
  const pages = Math.max(1, Math.ceil(items.length / size));
  const wanted = Number(pageParam);
  const page = Number.isInteger(wanted) && wanted > 1 ? Math.min(wanted, pages) : 1;
  const start = (page - 1) * size;
  const rows = items.slice(start, start + size);
  return { rows, page, pages, from: rows.length ? start + 1 : 0, to: start + rows.length };
}
