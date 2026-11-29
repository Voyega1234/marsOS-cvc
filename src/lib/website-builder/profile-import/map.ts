/**
 * Deterministic text -> Company Profile suggestions. No AI, pure, no server imports.
 * Only exact label matches count (a Thai/English synonym table), so text that merely talks about a field, or
 * tries to instruct the system, produces nothing. The result goes through validateCompanyAnalysis, so its
 * shape and caps are identical to AI output.
 */
import { validateCompanyAnalysis, type CompanyAnalysis } from "../ai/parse";
import type { BrandColor } from "../types";

type FieldKey = "businessSummary" | "services" | "targetAudience" | "toneOfVoice" | "sellingPoints" | "brandColors" | "brandFonts";

const SYNONYMS: Record<FieldKey, string[]> = {
  businessSummary: ["สรุปธุรกิจ", "เกี่ยวกับ", "เกี่ยวกับเรา", "about", "about us", "summary", "business summary", "company"],
  services: ["บริการ", "สินค้า", "สินค้าและบริการ", "services", "products"],
  targetAudience: ["กลุ่มเป้าหมาย", "ลูกค้าเป้าหมาย", "target", "target audience", "audience"],
  toneOfVoice: ["น้ำเสียง", "น้ำเสียงแบรนด์", "tone", "tone of voice"],
  sellingPoints: ["จุดขาย", "จุดเด่น", "usp", "selling points", "why us"],
  brandColors: ["สี", "สีแบรนด์", "brand colours", "brand colors", "colours", "colors"],
  brandFonts: ["ฟอนต์", "ฟอนต์แบรนด์", "fonts", "brand fonts"],
};

const LABELS = new Map<string, FieldKey>();
for (const [field, names] of Object.entries(SYNONYMS) as [FieldKey, string[]][]) for (const n of names) LABELS.set(n, field);

const LIST_FIELDS = ["services", "sellingPoints", "brandFonts"] as const;
const MAX_PIECES = 500;
const MAX_LABEL_CHARS = 60;

export interface MapInput {
  text: string;
  table: string[][] | null;
  /** Lines that are headings in the source (docx heading styles, slide titles, page headings). */
  headings?: string[];
}

/** Lower-case, trimmed, trailing colon removed. Exact-match key into the synonym table. */
function labelOf(s: string): FieldKey | null {
  if (s.length > MAX_LABEL_CHARS) return null;
  const k = s
    .trim()
    .replace(/[:：]+$/, "")
    .trim()
    .toLowerCase();
  return LABELS.get(k) ?? null;
}

type Acc = Record<FieldKey, string[]>;

function emptyAcc(): Acc {
  return { businessSummary: [], services: [], targetAudience: [], toneOfVoice: [], sellingPoints: [], brandColors: [], brandFonts: [] };
}

function add(acc: Acc, field: FieldKey, value: string): void {
  const v = value.trim();
  if (v && acc[field].length < MAX_PIECES) acc[field].push(v);
}

// ---------- tables ----------

function mapTable(acc: Acc, table: string[][]): void {
  if (!table.length) return;
  const rows = table.slice(0, 2000);
  const headerFields = rows[0].map((c) => labelOf(c ?? ""));
  const headerMatches = headerFields.filter(Boolean).length;
  const colLabelRows = rows.filter((r) => labelOf(r[0] ?? "")).length;

  const asColumnOfLabels = () => {
    for (const r of rows) {
      const f = labelOf(r[0] ?? "");
      if (!f) continue;
      const value = r
        .slice(1)
        .map((c) => (c ?? "").trim())
        .filter(Boolean)
        .join("\n");
      add(acc, f, value);
    }
  };
  const asHeaderRow = () => {
    headerFields.forEach((f, j) => {
      if (!f) return;
      for (let i = 1; i < rows.length; i++) add(acc, f, rows[i][j] ?? "");
    });
  };

  if (colLabelRows >= 2 && colLabelRows >= headerMatches) asColumnOfLabels();
  else if (headerMatches >= 1 && rows.length >= 2) asHeaderRow();
  else if (colLabelRows >= 1) asColumnOfLabels();
}

// ---------- text ----------

function mapText(acc: Acc, text: string, headings: string[]): void {
  const headingSet = new Set(headings.map((h) => h.trim()));
  let current: FieldKey | null = null;
  // After "Label: value" only bullet lines continue the field; after a bare label/heading every line does.
  let inline = false;
  for (const raw of text.split("\n", 20_000)) {
    const line = raw.trim();
    if (!line) continue;
    const colon = line.search(/[:：]/);
    if (colon > 0 && colon <= MAX_LABEL_CHARS) {
      const head = line.slice(0, colon);
      const f = labelOf(head);
      if (f) {
        const value = line.slice(colon + 1).trim();
        current = f;
        inline = value !== "";
        add(acc, f, value);
        continue;
      }
      // Some other "Label: value" line starts a new field we do not know: it ends the current section.
      if (colon <= 30 && head.trim().split(/\s+/).length <= 4) {
        current = null;
        continue;
      }
    }
    const own = labelOf(line);
    if (own) {
      current = own;
      inline = false;
      continue;
    }
    if (headingSet.has(line)) {
      current = null;
      continue;
    }
    if (current && inline && !MARKER_RE.test(line)) current = null;
    if (current) add(acc, current, line);
  }
}

// ---------- value shaping ----------

const MARKER_RE = /^(?:[-*•·–—]+\s*|\d{1,3}[.)]\s+)/;

/**
 * "Dine in, Delivery, Catering" in one cell is three items. A sentence that happens to hold a comma is not:
 * the line is split only when every part is short (at most 40 characters) and none ends a sentence.
 */
function splitShortCommaList(line: string): string[] {
  if (line.indexOf(",") < 0) return [line];
  const parts = line.split(",").map((s) => s.trim());
  const short = parts.every((s) => s.length > 0 && s.length <= 40 && !/[.!?]$/.test(s));
  return short ? parts : [line];
}

function toList(pieces: string[]): string[] {
  const out: string[] = [];
  for (const p of pieces) {
    for (const part of p.split(/\r?\n|;|•/)) {
      for (const piece of splitShortCommaList(part)) {
        const item = piece.trim().replace(MARKER_RE, "").trim();
        if (item && !out.includes(item)) out.push(item);
        if (out.length >= 200) return out;
      }
    }
  }
  return out;
}

const HEX_RE = /#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})(?![0-9a-zA-Z])/g;

function toColors(pieces: string[]): BrandColor[] {
  const out: BrandColor[] = [];
  const seen = new Set<string>();
  for (const p of pieces) {
    for (const seg of p.split(/[\n;,•]/)) {
      const hexes: string[] = [];
      const name = seg
        .replace(HEX_RE, (_m, h: string) => {
          hexes.push(h.length === 3 ? `#${h[0]}${h[0]}${h[1]}${h[1]}${h[2]}${h[2]}` : `#${h}`);
          return " ";
        })
        .replace(/[()[\]:=\-–—]+/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 40);
      for (const hex of hexes) {
        const value = hex.toUpperCase();
        if (seen.has(value)) continue;
        seen.add(value);
        out.push({ name, value });
        if (out.length >= 20) return out;
      }
    }
  }
  return out;
}

export function mapToProfile(x: MapInput): CompanyAnalysis {
  const acc = emptyAcc();
  if (x.table) mapTable(acc, x.table);
  if (x.text) mapText(acc, x.text, x.headings ?? []);

  const raw: Record<string, unknown> = { unknown: [] };
  for (const f of ["businessSummary", "targetAudience", "toneOfVoice"] as const) {
    if (acc[f].length) raw[f] = acc[f].join("\n");
  }
  for (const f of LIST_FIELDS) {
    const l = toList(acc[f]);
    if (l.length) raw[f] = l;
  }
  const colors = toColors(acc.brandColors);
  if (colors.length) raw.brandColors = colors;

  const v = validateCompanyAnalysis(raw);
  return v.ok ? v.value : { unknown: [] };
}
