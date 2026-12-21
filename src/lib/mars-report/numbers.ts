/**
 * Mars Report: finds numbers the AI wrote that are not in the data it was given. Nothing is corrected or hidden; the
 * numbers are listed under the report so the reader knows which ones to check.
 */

const NUM = /\d+(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?/g;
const UNITS: Array<[RegExp, number]> = [
  [/^\s*(?:ล้าน|million\b|m\b)/i, 1_000_000],
  [/^\s*แสน/, 100_000],
  [/^\s*หมื่น/, 10_000],
  [/^\s*(?:พัน|thousand\b|k\b)/i, 1_000],
];

const thaiDigits = (s: string) => s.replace(/[๐-๙]/g, (c) => String(c.charCodeAt(0) - 0x0e50));

interface Found { raw: string; value: number; decimals: number }

function numbersIn(text: string): Found[] {
  const s = thaiDigits(text);
  const out: Found[] = [];
  NUM.lastIndex = 0;
  for (let m = NUM.exec(s); m; m = NUM.exec(s)) {
    const digits = m[0].replace(/,/g, "");
    const rest = s.slice(m.index + m[0].length);
    const unit = UNITS.find(([re]) => re.test(rest));
    out.push({ raw: m[0] + (unit ? (rest.match(unit[0])?.[0] ?? "") : ""), value: Number(digits) * (unit?.[1] ?? 1), decimals: (digits.split(".")[1]?.length ?? 0) - (unit ? Math.log10(unit[1]) : 0) });
  }
  return out;
}

/** Every number in the data, including those inside strings (dates, keywords, URLs). */
export function collectNumbers(value: unknown, into: Set<number> = new Set()): Set<number> {
  if (typeof value === "number" && Number.isFinite(value)) into.add(Math.abs(value));
  else if (typeof value === "string") numbersIn(value).forEach((n) => into.add(n.value));
  else if (Array.isArray(value)) value.forEach((v) => collectNumbers(v, into));
  else if (value && typeof value === "object") Object.values(value).forEach((v) => collectNumbers(v, into));
  return into;
}

/** The written number is the known number after rounding to the decimals that were written. */
function matches(n: Found, known: number): boolean {
  const step = Math.pow(10, -n.decimals);
  return Math.abs(known - n.value) <= step / 2 + 1e-9 + Math.abs(known) * 1e-9;
}

/** Counting words ("3 ข้อ") carry no data */
const SMALL = 10;

export function unverifiedNumbers(texts: string[], data: unknown): string[] {
  const known = Array.from(collectNumbers(data));
  const out: string[] = [];
  for (const text of texts) {
    for (const n of numbersIn(text)) {
      if (n.decimals === 0 && n.value <= SMALL) continue;
      // a Buddhist year for a year in the data
      const year = n.value >= 2400 && n.value < 2700 && n.decimals === 0 ? n.value - 543 : null;
      if (known.some((k) => matches(n, k) || k === year)) continue;
      if (!out.includes(n.raw)) out.push(n.raw);
    }
  }
  return out;
}
