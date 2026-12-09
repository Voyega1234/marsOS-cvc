/**
 * Reading a page-design image ("sample scan"): the menu, the colours and the photo frames the AI reports,
 * cleaned into one shape, plus the geometry that turns a photo frame into a crop of the picture.
 *
 * Pure: no DOM and no node built-ins, so the browser (cropping) and the server (validation) share it.
 * Everything the model reads from the picture is data. It is cleaned here and never treated as an instruction.
 */
import { stripAiDecoration } from "../humanizer";

export const SCAN_COLOR_KEYS = ["background", "surface", "text", "mutedText", "accent", "accentText", "border"] as const;
export type ScanColorKey = (typeof SCAN_COLOR_KEYS)[number];

export const SCAN_LIMITS = {
  menu: 8,
  menuChars: 40,
  photos: 10,
  descriptionChars: 120,
  /** Smallest side of a photo frame, in the 0 to 1000 units of its part. */
  minSide: 60,
  /** A frame covering more of its part than this is the page itself, not a photo. */
  maxArea: 0.9,
  /** Two frames in one part that overlap more than this are the same photo. */
  sameBox: 0.8,
  /** A frame this close to the top or bottom edge of a part may continue in the neighbouring part. */
  edge: 15,
  /** Share of the narrower piece that must overlap sideways before two pieces are joined. */
  joinOverlap: 0.8,
  /** Smallest crop worth keeping, in pixels of the stored picture. */
  minCropPx: 40,
} as const;

/** [ymin, xmin, ymax, xmax], each 0 to 1000 relative to the part the photo is in. */
export type ScanBox = [number, number, number, number];

export interface ScanPhoto {
  /** 1-based number of the part (slice) of the page design the photo is in. */
  slice: number;
  box: ScanBox;
  description: string;
}

export interface SampleScan {
  /** Main menu items, in order, as written in the design. */
  menu: string[];
  palette: Partial<Record<ScanColorKey, string>>;
  photos: ScanPhoto[];
  scannedAt: string;
}

export type SampleScanCore = Omit<SampleScan, "scannedAt">;

/** Same shape as the AI layer's Validated<T>, declared here so this file stays free of AI imports. */
export type ScanValidated = { ok: true; value: SampleScanCore; dropped: string[] } | { ok: false; problems: string[] };

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const HEX6 = /^#[0-9a-fA-F]{6}$/;

function cleanText(v: unknown, max: number): string {
  if (typeof v !== "string") return "";
  return stripAiDecoration(v).replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max).trim();
}

function cleanMenu(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of v) {
    const text = cleanText(item, SCAN_LIMITS.menuChars);
    const key = text.toLowerCase();
    if (!text || seen.has(key)) continue;
    seen.add(key);
    out.push(text);
    if (out.length >= SCAN_LIMITS.menu) break;
  }
  return out;
}

function cleanPalette(v: unknown): Partial<Record<ScanColorKey, string>> {
  const out: Partial<Record<ScanColorKey, string>> = {};
  if (!isRec(v)) return out;
  for (const k of SCAN_COLOR_KEYS) {
    const c = v[k];
    if (typeof c === "string" && HEX6.test(c.trim())) out[k] = c.trim().toLowerCase();
  }
  return out;
}

function cleanBox(v: unknown): ScanBox | null {
  if (!Array.isArray(v) || v.length !== 4) return null;
  const n = v.map((x) => (typeof x === "number" && Number.isFinite(x) ? Math.min(1000, Math.max(0, Math.round(x))) : NaN));
  if (n.some((x) => Number.isNaN(x))) return null;
  const [y0, x0, y1, x1] = n as ScanBox;
  if (y1 <= y0 || x1 <= x0) return null;
  return [y0, x0, y1, x1];
}

const touchesTop = (b: ScanBox): boolean => b[0] <= SCAN_LIMITS.edge;
const touchesBottom = (b: ScanBox): boolean => b[2] >= 1000 - SCAN_LIMITS.edge;

function overlapRatio(a: ScanBox, b: ScanBox): number {
  const h = Math.min(a[2], b[2]) - Math.max(a[0], b[0]);
  const w = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
  if (h <= 0 || w <= 0) return 0;
  const inter = h * w;
  const union = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter;
  return union > 0 ? inter / union : 0;
}

/** Why a frame is refused, or null when it is usable. */
function boxProblem(b: ScanBox): string | null {
  const h = b[2] - b[0];
  const w = b[3] - b[1];
  if (w < SCAN_LIMITS.minSide) return "frame too narrow";
  // A short piece at the top or bottom edge may be the rest of a photo cut by the border of a part.
  if (h < SCAN_LIMITS.minSide && !touchesTop(b) && !touchesBottom(b)) return "frame too short";
  if ((h * w) / 1_000_000 > SCAN_LIMITS.maxArea) return "frame covers the whole part";
  return null;
}

function cleanPhotos(v: unknown, sliceCount: number, partKeys: readonly string[], dropped: string[] | null): ScanPhoto[] {
  if (!Array.isArray(v)) return [];
  const out: ScanPhoto[] = [];
  v.forEach((raw, i) => {
    const say = (why: string): void => { dropped?.push(`photo ${i + 1}: ${why}`); };
    if (out.length >= SCAN_LIMITS.photos) return say("over the limit");
    if (!isRec(raw)) return say("not an object");
    const part = partKeys.map((k) => raw[k]).find((x) => x !== undefined);
    if (typeof part !== "number" || !Number.isInteger(part) || part < 1 || part > sliceCount) return say("unknown part");
    const box = cleanBox(raw.box);
    if (!box) return say("unreadable frame");
    const problem = boxProblem(box);
    if (problem) return say(problem);
    if (out.some((p) => p.slice === part && overlapRatio(p.box, box) > SCAN_LIMITS.sameBox)) return say("same frame as an earlier photo");
    out.push({ slice: part, box, description: cleanText(raw.description, SCAN_LIMITS.descriptionChars) });
  });
  return out;
}

/** Cleans the model's answer. Fails only when it found no menu, no colour and no photo. */
export function validateSampleScan(data: unknown, o: { sliceCount: number }): ScanValidated {
  if (!isRec(data)) return { ok: false, problems: ["the answer must be a JSON object"] };
  const dropped: string[] = [];
  const menu = cleanMenu(data.menu);
  const palette = cleanPalette(data.palette);
  const photos = cleanPhotos(data.photos, Math.max(0, Math.floor(o.sliceCount)), ["part", "slice"], dropped);
  if (menu.length === 0 && Object.keys(palette).length === 0 && photos.length === 0) {
    return { ok: false, problems: ["the answer has no menu item, no colour and no usable photo frame"] };
  }
  return { ok: true, value: { menu, palette, photos }, dropped };
}

/** Reads a scan stored with a source. Stored JSON is not trusted: every field is cleaned again. */
export function readSampleScan(raw: unknown): SampleScan | null {
  if (!isRec(raw)) return null;
  const scannedAt = typeof raw.scannedAt === "string" ? raw.scannedAt.slice(0, 40) : "";
  if (!scannedAt) return null;
  return {
    menu: cleanMenu(raw.menu),
    palette: cleanPalette(raw.palette),
    photos: cleanPhotos(raw.photos, 50, ["slice", "part"], null),
    scannedAt,
  };
}

// ---------- crop geometry ----------

export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Crop extends CropRect {
  /** Part of the page design the photo starts in (1-based). */
  part: number;
  /** Number of the photo inside that part (1-based). */
  index: number;
  description: string;
}

export interface SliceSize {
  width: number;
  height: number;
}

/** Top edge of each slice when the slices are stacked into one tall picture. */
export function sliceOffsets(heights: readonly number[]): number[] {
  const out: number[] = [];
  let y = 0;
  for (const h of heights) {
    out.push(y);
    y += Math.max(0, h);
  }
  return out;
}

interface Piece {
  slice: number;
  box: ScanBox;
  description: string;
  used: boolean;
}

const sideOverlap = (a: ScanBox, b: ScanBox): number => {
  const w = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
  const narrow = Math.min(a[3] - a[1], b[3] - b[1]);
  return narrow > 0 ? Math.max(0, w) / narrow : 0;
};

/**
 * Photo frames as rectangles of the stacked picture, in stored-slice pixels.
 * A photo cut by the border between two parts is reported as two pieces; they are joined into one crop.
 */
export function planCrops(photos: readonly ScanPhoto[], sizes: readonly SliceSize[]): Crop[] {
  const offsets = sliceOffsets(sizes.map((s) => s.height));
  const pieces: Piece[] = photos
    .filter((p) => p.slice >= 1 && p.slice <= sizes.length)
    .map((p) => ({ slice: p.slice, box: p.box, description: p.description, used: false }));
  const counters = new Map<number, number>();
  const out: Crop[] = [];

  for (const first of pieces) {
    if (first.used) continue;
    first.used = true;
    const size = sizes[first.slice - 1];
    let left = (first.box[1] / 1000) * size.width;
    let right = (first.box[3] / 1000) * size.width;
    const top = offsets[first.slice - 1] + (first.box[0] / 1000) * size.height;
    let bottom = offsets[first.slice - 1] + (first.box[2] / 1000) * size.height;
    let description = first.description;

    let tail = first;
    while (touchesBottom(tail.box)) {
      const current: Piece = tail;
      const next = pieces.find(
        (p) => !p.used && p.slice === current.slice + 1 && touchesTop(p.box) && sideOverlap(current.box, p.box) >= SCAN_LIMITS.joinOverlap,
      );
      if (!next) break;
      next.used = true;
      const ns = sizes[next.slice - 1];
      left = Math.min(left, (next.box[1] / 1000) * ns.width);
      right = Math.max(right, (next.box[3] / 1000) * ns.width);
      bottom = offsets[next.slice - 1] + (next.box[2] / 1000) * ns.height;
      if (!description) description = next.description;
      tail = next;
    }

    const rect = { x: Math.round(left), y: Math.round(top), width: Math.round(right - left), height: Math.round(bottom - top) };
    if (rect.width < SCAN_LIMITS.minCropPx || rect.height < SCAN_LIMITS.minCropPx) continue;
    const index = (counters.get(first.slice) ?? 0) + 1;
    counters.set(first.slice, index);
    out.push({ ...rect, part: first.slice, index, description });
  }
  return out;
}

/**
 * The same rectangle in the pixels of the original picture.
 * scaleX and scaleY are stored size divided by original size.
 */
export function rectInOriginal(rect: CropRect, scaleX: number, scaleY: number, original: SliceSize): CropRect {
  const sx = scaleX > 0 ? scaleX : 1;
  const sy = scaleY > 0 ? scaleY : 1;
  const x = Math.min(Math.max(0, Math.floor(rect.x / sx)), Math.max(0, original.width - 1));
  const y = Math.min(Math.max(0, Math.floor(rect.y / sy)), Math.max(0, original.height - 1));
  const width = Math.max(1, Math.min(Math.ceil(rect.width / sx), original.width - x));
  const height = Math.max(1, Math.min(Math.ceil(rect.height / sy), original.height - y));
  return { x, y, width, height };
}

/** Output size of a crop: never enlarged, longer edge capped. */
export function cropOutputSize(width: number, height: number, maxEdge: number): SliceSize {
  const longer = Math.max(width, height);
  const k = longer > maxEdge && longer > 0 ? maxEdge / longer : 1;
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
}

/** File name of a cropped photo. The build prompt tells the model what this name means. */
export const cropFileName = (part: number, index: number): string => `page-design-part${part}-photo${index}.jpg`;

/** True for a site image that was cut out of a page design. */
export const isCropName = (name: string): boolean => /^page-design-part\d+-photo\d+\.jpg$/i.test(name);
