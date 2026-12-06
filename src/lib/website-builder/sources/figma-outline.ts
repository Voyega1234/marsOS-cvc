/**
 * Reduces a Figma export (community plugin "Figma to JSON Exporter" and similar) to a compact outline for the model.
 * Not the official REST format, so every field is read defensively under several names. Pure.
 */
import { SOURCE_LIMITS, type FigmaOutline } from "./types";

type Obj = Record<string, unknown>;

const DROP_TYPES = new Set(["VECTOR", "LINE", "BOOLEAN_OPERATION", "STAR", "POLYGON"]);
const SHAPE_TYPES = new Set(["RECTANGLE", "ELLIPSE"]);
const TEXT_MAX = 200;
const NAME_MAX = 60;
const TOP_N = 8;

class Refuse extends Error {}

interface N {
  kind: "F" | "T" | "I";
  name: string;
  w?: number;
  h?: number;
  row?: "row" | "col";
  gap?: number;
  bg?: string;
  radius?: number;
  text?: string;
  fs?: number;
  fw?: string;
  ff?: string;
  fill?: string;
  groupLike: boolean;
  children: N[];
}

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown): number | undefined => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : undefined;
};
const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() !== "" ? v : undefined);
const first = <T>(...vals: (T | undefined)[]): T | undefined => vals.find((v) => v !== undefined);
const obj = (v: unknown): Obj => (isObj(v) ? v : {});

function hex2(n: number): string {
  return Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
}

/** Colour as "#rrggbb": {r,g,b} as 0..1 floats (or 0..255), or a hex string. */
function toColor(v: unknown): string | undefined {
  if (typeof v === "string") {
    const m = /^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.exec(v.trim());
    if (!m) {
      const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/i.exec(v.trim());
      if (!rgb) return undefined;
      if (rgb[4] !== undefined && parseFloat(rgb[4]) === 0) return undefined;
      return `#${hex2(Number(rgb[1]))}${hex2(Number(rgb[2]))}${hex2(Number(rgb[3]))}`;
    }
    let h = m[1].toLowerCase();
    if (h.length === 3) h = h.replace(/./g, (c) => c + c);
    return `#${h.slice(0, 6)}`;
  }
  if (isObj(v)) {
    if (isObj(v.color) || typeof v.color === "string") return toColor(v.color);
    const r = num(v.r);
    const g = num(v.g);
    const b = num(v.b);
    if (r === undefined || g === undefined || b === undefined) return undefined;
    const scale = r <= 1 && g <= 1 && b <= 1 ? 255 : 1;
    return `#${hex2(r * scale)}${hex2(g * scale)}${hex2(b * scale)}`;
  }
  return undefined;
}

interface FillInfo {
  color?: string;
  image: boolean;
}

function readFill(n: Obj, isText = false): FillInfo {
  const list = Array.isArray(n.fills) ? n.fills : undefined;
  if (list) {
    for (const f of list) {
      if (!isObj(f) || f.visible === false) continue;
      const type = String(f.type ?? "").toUpperCase();
      if (type === "IMAGE") return { image: true };
      const c = toColor(f.color ?? f);
      if (c) return { color: c, image: false };
      return { image: false };
    }
    return { image: false };
  }
  const st = obj(n.styles);
  const c = isText
    ? first(toColor(n.fill), toColor(n.color), toColor(st.color), toColor(obj(st.text).color))
    : first(toColor(n.backgroundColor), toColor(st.bg), toColor(st.background), toColor(n.fill), Array.isArray(n.fill) ? toColor(n.fill[0]) : undefined);
  if (c) return { color: c, image: false };
  if (isObj(n.fill) && String(n.fill.type ?? "").toUpperCase() === "IMAGE") return { image: true };
  return { image: false };
}

function readSize(n: Obj): { w?: number; h?: number } {
  const box0 = isObj(n.size) ? n.size : isObj(n.absoluteBoundingBox) ? n.absoluteBoundingBox : {};
  const box = box0;
  const w = first(num(n.width), num(box.width), num(box.w));
  const h = first(num(n.height), num(box.height), num(box.h));
  return { w: w === undefined ? undefined : Math.round(w), h: h === undefined ? undefined : Math.round(h) };
}

function cleanLabel(s: string, max: number): string {
  const t = s.replace(/\s+/g, " ").trim().replace(/"/g, "'");
  return t.length > max ? t.slice(0, max) : t;
}

function readText(n: Obj): string | undefined {
  return first(str(n.characters), str(n.text), str(n.content));
}

function readFont(n: Obj): { fs?: number; fw?: string; ff?: string } {
  const sources = [n, obj(n.style), obj(n.typography), obj(obj(n.styles).text)];
  let fs: number | undefined;
  let fw: string | undefined;
  let ff: string | undefined;
  for (const s of sources) {
    fs = fs ?? num(s.fontSize) ?? num(s.size);
    if (fw === undefined) {
      const rawW = s.fontWeight ?? s.weight;
      const w = num(rawW);
      fw = w !== undefined ? String(Math.round(w)) : str(rawW);
    }
    ff = ff ?? str(s.fontFamily) ?? str(s.family) ?? str(obj(s.fontName).family);
  }
  return { fs, fw, ff };
}

function readLayout(n: Obj): { row?: "row" | "col"; gap?: number } {
  const lay = { ...obj(obj(n.styles).layout), ...obj(n.layout) };
  const mode = String(first(str(n.layoutMode), str(lay.mode), str(lay.layoutMode), str(lay.direction)) ?? "").toUpperCase();
  const row = mode === "HORIZONTAL" || mode === "ROW" ? "row" : mode === "VERTICAL" || mode === "COLUMN" || mode === "COL" ? "col" : undefined;
  const gap = first(num(n.itemSpacing), num(lay.gap), num(lay.itemSpacing), num(n.gap));
  return { row, gap: gap !== undefined && gap > 0 ? Math.round(gap) : undefined };
}

/** Finds the node tree: the `structure` key, or a few common fallbacks. */
function findRoots(json: Obj): Obj[] | null {
  const cand = first<unknown>(json.structure, json.tree, json.document, json.nodes, json.children);
  if (Array.isArray(cand)) {
    const arr = cand.filter(isObj);
    return arr.length ? arr : null;
  }
  if (isObj(cand)) return [cand];
  if (typeof json.type === "string" && Array.isArray(json.children)) return [json];
  return null;
}

export function figmaOutline(json: unknown): { ok: true; value: FigmaOutline } | { ok: false; problem: string } {
  if (!isObj(json)) return { ok: false, problem: "ไฟล์ Figma ต้องเป็น JSON แบบ object" };
  const roots = findRoots(json);
  if (!roots) return { ok: false, problem: "ไม่พบโครงสร้างของดีไซน์ (structure) ในไฟล์ Figma" };

  let walked = 0;

  const build = (raw: Obj, depth: number): N | null => {
    if (++walked > SOURCE_LIMITS.figmaNodes) throw new Refuse("ไฟล์ Figma มีเลเยอร์มากเกินไป");
    if (depth > SOURCE_LIMITS.figmaDepth) throw new Refuse("ไฟล์ Figma ซ้อนลึกเกินไป");
    const type = String(raw.type ?? "").toUpperCase();
    if (DROP_TYPES.has(type) || raw.visible === false) return null;
    const name = cleanLabel(String(raw.name ?? ""), NAME_MAX);
    const { w, h } = readSize(raw);
    const isTextType = String(raw.type ?? "").toUpperCase() === "TEXT";
    const fill = readFill(raw, isTextType);
    const rawKids = Array.isArray(raw.children) ? raw.children.filter(isObj) : [];

    const text = readText(raw);
    if (type === "TEXT" || (text !== undefined && rawKids.length === 0 && !SHAPE_TYPES.has(type))) {
      if (text === undefined) return null;
      const f = readFont(raw);
      return { kind: "T", name, w, h, text: cleanLabel(text, TEXT_MAX), ...f, fill: fill.color, groupLike: false, children: [] };
    }
    if (type === "IMAGE" || (fill.image && rawKids.length === 0)) {
      return { kind: "I", name, w, h, groupLike: false, children: [] };
    }
    if (SHAPE_TYPES.has(type)) return null;

    const kids: N[] = [];
    let bg = fill.color;
    let firstChild = true;
    for (const k of rawKids) {
      const kType = String(k.type ?? "").toUpperCase();
      const kf = SHAPE_TYPES.has(kType) ? readFill(k) : null;
      if (firstChild && kf && !kf.image && k.visible !== false) {
        firstChild = false;
        if (++walked > SOURCE_LIMITS.figmaNodes) throw new Refuse("ไฟล์ Figma มีเลเยอร์มากเกินไป");
        if (kf.color && bg === undefined) bg = kf.color;
        continue;
      }
      firstChild = false;
      const c = build(k, depth + 1);
      if (c) kids.push(c);
    }

    const lay = readLayout(raw);
    const radius = first(num(raw.cornerRadius), num(obj(raw.styles).radius), num(parseFloat(String(obj(raw.styles).radius))));
    const node: N = {
      kind: "F",
      name,
      w,
      h,
      row: lay.row,
      gap: lay.gap,
      bg,
      radius: radius !== undefined && radius > 0 ? Math.round(radius) : undefined,
      groupLike: type === "GROUP" || type === "FRAME",
      children: kids,
    };
    if (node.groupLike && kids.length === 1 && bg === undefined) return kids[0];
    return node;
  };

  const tree: N[] = [];
  try {
    for (const r of roots) {
      const n = build(r, 1);
      if (n) tree.push(n);
    }
  } catch (e) {
    if (e instanceof Refuse) return { ok: false, problem: e.message };
    throw e;
  }

  // Colour and font usage over the kept nodes.
  const colorCount = new Map<string, number>();
  const fontCount = new Map<string, number>();
  const bump = (m: Map<string, number>, k: string | undefined) => {
    if (k) m.set(k, (m.get(k) ?? 0) + 1);
  };
  const visit = (n: N, f: (n: N) => void) => {
    f(n);
    n.children.forEach((c) => visit(c, f));
  };
  tree.forEach((t) =>
    visit(t, (n) => {
      bump(colorCount, n.kind === "T" ? n.fill : n.bg);
      bump(fontCount, n.ff);
    }),
  );
  const top = (m: Map<string, number>) =>
    Array.from(m.entries())
      .map(([k, v], i) => ({ k, v, i }))
      .sort((a, b) => b.v - a.v || a.i - b.i)
      .slice(0, TOP_N)
      .map((e) => e.k);
  const colors = top(colorCount);
  const fonts = top(fontCount);

  // Sections: children of the first frame that holds more than one frame.
  let sections: string[] = [];
  const pageFrame = (() => {
    let found: N | null = null;
    for (const t of tree) {
      visit(t, (n) => {
        if (!found && n.kind === "F" && n.children.filter((c) => c.kind === "F").length > 1) found = n;
      });
      if (found) break;
    }
    return found as N | null;
  })();
  if (pageFrame) {
    const frames = pageFrame.children.filter((c) => c.kind === "F");
    const anySize = frames.some((c) => c.h !== undefined);
    const picked = anySize ? frames.filter((c) => (c.h ?? 0) > 300) : frames;
    sections = picked.map((c) => c.name || "(unnamed)");
  }

  const line = (n: N): string => {
    if (n.kind === "T") {
      const font = n.fs !== undefined ? `${n.fs}${n.fw ? `/${n.fw}` : ""} ` : "";
      return `T ${font}"${n.text ?? ""}"`;
    }
    const size = n.w !== undefined && n.h !== undefined ? ` ${n.w}x${n.h}` : "";
    if (n.kind === "I") return `I "${n.name}"${size}`;
    const parts = [`F "${n.name}"${size}`];
    if (n.row) parts.push(n.row);
    if (n.gap !== undefined) parts.push(`gap${n.gap}`);
    if (n.bg) parts.push(`bg${n.bg}`);
    if (n.radius !== undefined) parts.push(`r${n.radius}`);
    return parts.join(" ");
  };

  const tail: string[] = [];
  if (colors.length) tail.push(`colors: ${colors.join(" ")}`);
  if (fonts.length) tail.push(`fonts: ${fonts.join(", ")}`);

  const render = (maxDepth: number): string => {
    const lines: string[] = [];
    const walk = (n: N, d: number) => {
      if (d > maxDepth) return;
      lines.push(`${"  ".repeat(d)}${line(n)}`);
      n.children.forEach((c) => walk(c, d + 1));
    };
    tree.forEach((t) => walk(t, 0));
    return [...lines, ...tail].join("\n");
  };

  let deepest = 0;
  const measure = (n: N, d: number) => {
    deepest = Math.max(deepest, d);
    n.children.forEach((c) => measure(c, d + 1));
  };
  tree.forEach((t) => measure(t, 0));

  let maxDepth = deepest;
  let text = render(maxDepth);
  let truncated = false;
  while (text.length > SOURCE_LIMITS.figmaChars && maxDepth > 0) {
    maxDepth--;
    truncated = true;
    text = render(maxDepth);
  }
  if (text.length > SOURCE_LIMITS.figmaChars) {
    truncated = true;
    const cut = text.slice(0, SOURCE_LIMITS.figmaChars);
    const nl = cut.lastIndexOf("\n");
    text = nl > 0 ? cut.slice(0, nl) : cut;
  }

  return { ok: true, value: { text, nodeCount: walked, sections, colors, fonts, truncated } };
}
