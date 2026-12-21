/**
 * Mars Report: how the pictures of the cards are placed on a page. The PDF and the slide file share these rules, so a
 * card that fits on one page of one of them does not fall apart in the other. Plain arithmetic, no browser needed.
 */
export interface Size { width: number; height: number }
export interface Box { x: number; y: number; w: number; h: number }

/** A card may be this much taller than its page and still be shown whole, a little smaller */
export const TOLERANCE = 1.2;
/** Cards up to this width (CSS px) are half a page wide on the screen, so two pieces fit next to each other */
const NARROW = 800;

/** Largest size that fits the box with the same proportions */
export function fitBox(w: number, h: number, boxW: number, boxH: number): { w: number; h: number } {
  const k = Math.min(boxW / w, boxH / h);
  return { w: w * k, h: h * k };
}

/**
 * How many lines a text takes in a column. `size` and `width` are in the same unit. Thai vowels and tone marks sit above or
 * below a letter and take no width; Chinese, Japanese and Korean letters are square.
 */
export function textLines(text: string, size: number, width: number): number {
  const wide = Array.from(text.replace(/[\u0E31\u0E34-\u0E3A\u0E47-\u0E4E]/g, "")).reduce((n, c) => n + (c >= "\u1100" ? 1 : 0.54), 0) * size;
  return Math.max(1, Math.ceil((wide * 1.05) / width));
}

/** Lists that need more than one page are shared out evenly: seven rows become 4 + 3, never 6 + 1. */
export function spread<T>(items: T[], size: number): T[][] {
  const pages = Math.ceil(items.length / size);
  const out: T[][] = [];
  for (let i = 0, from = 0; i < pages; i++) {
    const n = Math.ceil((items.length - from) / (pages - i));
    out.push(items.slice(from, from + n));
    from += n;
  }
  return out;
}

/** Pieces that share a page: narrow ones two by two, wide ones alone. */
export function pairs<T extends Size>(shots: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < shots.length; i++) {
    const next = shots[i + 1];
    if (next && shots[i].width <= NARROW && next.width <= NARROW) { out.push([shots[i], next]); i++; }
    else out.push([shots[i]]);
  }
  return out;
}

/** Pictures in a row, all at the same scale (never above `most`), centred across the box and starting at its top. */
export function placeRow(shots: Size[], box: Box, gap = 0, most = Infinity): Box[] {
  const wide = shots.reduce((sum, s) => sum + s.width, 0);
  const free = box.w - gap * (shots.length - 1);
  const k = Math.min(most, free / wide, box.h / Math.max(...shots.map((s) => s.height)));
  let x = box.x + (free - wide * k) / 2;
  return shots.map((s) => {
    const at = { x, y: box.y, w: s.width * k, h: s.height * k };
    x += at.w + gap;
    return at;
  });
}

/** Text next to the card or above it: whichever shows the card larger. */
export const isBeside = (s: Size, beside: Pick<Box, "w" | "h">, below: Pick<Box, "w" | "h">): boolean =>
  Math.min(beside.w / s.width, beside.h / s.height) >= Math.min(below.w / s.width, below.h / s.height);

/** With no free place to cut, a card up to this many pages tall is shown whole rather than cut through a chart */
const WHOLE = 1.6;

/**
 * Where a card is cut, never through a line of text, a picture or a table row unless there is nowhere else. A card up to
 * `TOLERANCE` times the page stays whole; a taller one is cut into pieces of about the same height, so no thin strip is left.
 */
export function sliceAt(height: number, maxSlice: number, solid: { top: number; bottom: number }[], preferred: number[]): number[] {
  const cap = maxSlice * TOLERANCE;
  if (height <= cap) return [0, height];
  const gaps = freeGaps(height, solid);
  const least = Math.ceil(height / cap);
  // Rows can leave no place to cut into the fewest pieces: then one or two pieces more
  for (let count = least; count <= least + 2; count++) {
    const cuts = tryCuts(height, cap, count, gaps, preferred);
    if (cuts) return cuts;
    if (height <= maxSlice * WHOLE) return [0, height];
  }
  return Array.from({ length: least + 1 }, (_, i) => Math.round((height * i) / least));
}

interface Gap { top: number; bottom: number }

/** The empty strips of a card from side to side. Rows that touch have a strip of no height between them. */
function freeGaps(height: number, solid: Gap[]): Gap[] {
  const gaps: Gap[] = [];
  let end = 0;
  for (const b of [...solid].sort((x, y) => x.top - y.top)) {
    if (b.top >= end - 0.5) gaps.push({ top: end, bottom: Math.max(end, b.top) });
    end = Math.max(end, b.bottom);
  }
  if (end < height) gaps.push({ top: end, bottom: height });
  return gaps;
}

function tryCuts(height: number, cap: number, count: number, gaps: Gap[], preferred: number[]): number[] | null {
  const cuts = [0];
  for (let left = count; left > 1; left--) {
    const from = cuts[cuts.length - 1];
    const even = (height - from) / left;
    const target = from + even;
    const low = Math.max(from + even * 0.6, height - (left - 1) * cap);
    const high = Math.min(from + even * 1.4, from + cap);
    let best: { y: number; score: number } | null = null;
    for (const g of gaps) {
      const size = g.bottom - g.top;
      const inside = preferred.filter((y) => y >= g.top - 0.5 && y <= g.bottom + 0.5);
      const middle = size > 80 ? Math.min(g.bottom - 20, Math.max(g.top + 20, target)) : (g.top + g.bottom) / 2;
      for (const y of [...inside, middle]) {
        if (y < low || y > high) continue;
        // Near the even height, between two cards, and in a wide strip: a narrow one often parts a title from its chart
        const score = Math.abs(y - target) / even - (inside.includes(y) ? 0.3 : 0) - (0.3 * Math.min(size, 40)) / 40;
        if (!best || score < best.score) best = { y, score };
      }
    }
    if (!best) return null;
    cuts.push(best.y);
  }
  return [...cuts, height];
}
