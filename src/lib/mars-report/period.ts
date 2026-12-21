/**
 * Mars Report: reads the reporting period out of a Thai or English sentence. No AI: the same sentence always gives the
 * same days. Days are Bangkok calendar days (YYYY-MM-DD), both ends included. Safe to import from the browser.
 */
import type { ReportPeriod } from "./types";

const DAY = 86_400_000;

const TH_MONTHS = ["มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน", "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"];
const TH_SHORT = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];

const MONTH_PATTERNS: string[] = [
  "มกรา(?:คม)?|ม\\.\\s?ค\\.?|jan(?:uary)?(?![a-z])",
  "กุมภา(?:พันธ์)?|ก\\.\\s?พ\\.?|feb(?:ruary)?(?![a-z])",
  "มีนา(?:คม)?|มี\\.\\s?ค\\.?|mar(?:ch)?(?![a-z])",
  "เมษา(?:ยน)?|เม\\.\\s?ย\\.?|apr(?:il)?(?![a-z])",
  "พฤษภา(?:คม)?|พ\\.\\s?ค\\.?|may(?![a-z])",
  "มิถุนา(?:ยน)?|มิ\\.\\s?ย\\.?|june?(?![a-z])",
  "กรกฎา(?:คม)?|ก\\.\\s?ค\\.?|july?(?![a-z])",
  "สิงหา(?:คม)?|ส\\.\\s?ค\\.?|aug(?:ust)?(?![a-z])",
  "กันยา(?:ยน)?|ก\\.\\s?ย\\.?|sep(?:t(?:ember)?)?(?![a-z])",
  "ตุลา(?:คม)?|ต\\.\\s?ค\\.?|oct(?:ober)?(?![a-z])",
  "พฤศจิกา(?:ยน)?|พ\\.\\s?ย\\.?|nov(?:ember)?(?![a-z])",
  "ธันวา(?:คม)?|ธ\\.\\s?ค\\.?|dec(?:ember)?(?![a-z])",
];
const MONTH = `(?:${MONTH_PATTERNS.join("|")})`;
/** a year written after a month: 2026, 2569, 69, optional "ปี" / "พ.ศ." / "ค.ศ." */
const YEAR = "(?:\\s*(?:ปี|พ\\.ศ\\.|ค\\.ศ\\.|,)?\\s*(\\d{4}|\\d{2})(?!\\d|\\s*(?:วัน|เดือน|สัปดาห์|บทความ|days?|months?)))?";
const TO = "\\s*(?:-|–|—|ถึง|to|until)\\s*";

function monthIndex(s: string): number {
  return MONTH_PATTERNS.findIndex((p) => new RegExp(`^(?:${p})$`, "i").test(s.trim()));
}

// ── date maths on YYYY-MM-DD ─────────────────────────────────────────────────

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (y: number, m0: number, d: number) => `${y}-${pad(m0 + 1)}-${pad(d)}`;
const lastDay = (y: number, m0: number) => new Date(Date.UTC(y, m0 + 1, 0)).getUTCDate();
const parts = (s: string) => ({ y: Number(s.slice(0, 4)), m0: Number(s.slice(5, 7)) - 1, d: Number(s.slice(8, 10)) });

export function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY) + 1;
}

/** Same day n months away; the 31st becomes the last day of a shorter month. */
function addMonths(day: string, n: number): string {
  const { y, m0, d } = parts(day);
  const t = y * 12 + m0 + n;
  const ny = Math.floor(t / 12);
  const nm = t - ny * 12;
  return iso(ny, nm, Math.min(d, lastDay(ny, nm)));
}

function valid(y: number, m0: number, d: number): boolean {
  return y >= 2000 && y <= 2100 && m0 >= 0 && m0 < 12 && d >= 1 && d <= lastDay(y, m0);
}

/** 2569 and 69 are Buddhist years, 2026 and 26 are not. */
function toYear(raw: string | undefined): number | null {
  if (!raw) return null;
  const n = Number(raw);
  if (raw.length === 4) return n >= 2400 ? n - 543 : n;
  return n >= 50 ? 2500 + n - 543 : 2000 + n;
}

/** "2026-10" as "ตุลาคม 2026"; two different months become a range. */
export function monthsLabel(from: string, to: string): string {
  const one = (m: string) => `${TH_MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
  return from === to ? one(from) : `${one(from)} – ${one(to)}`;
}

/** Today in Bangkok. */
export function bangkokToday(now: Date = new Date()): string {
  return new Date(now.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);
}

// ── labels ───────────────────────────────────────────────────────────────────

function dayLabel(day: string, withYear = true): string {
  const { y, m0, d } = parts(day);
  return `${d} ${TH_SHORT[m0]}${withYear ? ` ${y}` : ""}`;
}

function rangeLabel(from: string, to: string): string {
  if (from === to) return dayLabel(from);
  const a = parts(from);
  const b = parts(to);
  if (a.d === 1 && b.d === lastDay(b.y, b.m0)) {
    if (a.y === b.y && a.m0 === b.m0) return `${TH_MONTHS[a.m0]} ${a.y}`;
    if (a.y === b.y && a.m0 === 0 && b.m0 === 11) return `ปี ${a.y}`;
    return a.y === b.y ? `${TH_MONTHS[a.m0]} – ${TH_MONTHS[b.m0]} ${b.y}` : `${TH_MONTHS[a.m0]} ${a.y} – ${TH_MONTHS[b.m0]} ${b.y}`;
  }
  if (a.y === b.y && a.m0 === b.m0) return `${a.d}–${b.d} ${TH_SHORT[b.m0]} ${b.y}`;
  return `${dayLabel(from, a.y !== b.y)} – ${dayLabel(to)}`;
}

// ── building a period ────────────────────────────────────────────────────────

/** Any range of days. Compared with the same number of days right before it. */
export function dayRange(from: string, to: string, today: string, label?: string): ReportPeriod {
  let [a, b] = from <= to ? [from, to] : [to, from];
  if (a <= today && b > today) b = today;
  const n = daysBetween(a, b);
  const compareTo = addDays(a, -1);
  const compareFrom = addDays(a, -n);
  return { from: a, to: b, label: label ?? rangeLabel(a, b), compareFrom, compareTo, compareLabel: rangeLabel(compareFrom, compareTo) };
}

/**
 * Whole calendar months. Compared with the same number of months right before. A period that is still running stops at
 * today and is compared with the same days of the months before (1–21 December with 1–21 November).
 */
function monthRange(y: number, m0: number, months: number, today: string, name?: string): ReportPeriod {
  const from = iso(y, m0, 1);
  const end = addDays(addMonths(from, months), -1);
  const running = from <= today && end > today;
  const to = running ? today : end;
  const compareFrom = addMonths(from, -months);
  const compareTo = running ? addMonths(to, -months) : addDays(from, -1);
  const label = name ? (running ? `${name} (ถึง ${dayLabel(to)})` : name) : rangeLabel(from, to);
  return { from, to, label, compareFrom, compareTo, compareLabel: rangeLabel(compareFrom, compareTo) };
}

function lastMonth(today: string): ReportPeriod {
  const p = parts(addMonths(today, -1));
  return monthRange(p.y, p.m0, 1, today);
}

/** The latest year in which that month has already started. */
function yearFor(m0: number, today: string): number {
  const t = parts(today);
  return m0 <= t.m0 ? t.y : t.y - 1;
}

export interface ParsedPeriod {
  period: ReportPeriod;
  /** false = the sentence names no period, last month was used */
  explicit: boolean;
}

export function parsePeriod(text: string, today: string = bangkokToday()): ParsedPeriod {
  const found = findPeriod(text, today);
  return found ? { period: found, explicit: true } : { period: lastMonth(today), explicit: false };
}

function findPeriod(input: string, today: string): ReportPeriod | null {
  const s = input.replace(/[๐-๙]/g, (c) => String(c.charCodeAt(0) - 0x0e50)).toLowerCase();
  const now = parts(today);
  let m: RegExpMatchArray | null;

  // 2026-11-01 ถึง 2026-11-15 · 01/11/2026 - 15/11/2026
  const days: string[] = [];
  const dateRe = /(\d{4})-(\d{1,2})-(\d{1,2})|(\d{1,2})[/.](\d{1,2})[/.](\d{4}|\d{2})(?!\d)/g;
  for (let d = dateRe.exec(s); d; d = dateRe.exec(s)) {
    const y = toYear(d[1] ?? d[6]);
    const mo = Number(d[2] ?? d[5]) - 1;
    const day = Number(d[3] ?? d[4]);
    if (y !== null && valid(y, mo, day)) days.push(iso(y, mo, day));
  }
  if (days.length >= 2) return dayRange(days[0], days[1], today);
  if (days.length === 1) return dayRange(days[0], days[0], today);

  // 25 ต.ค. - 5 พ.ย. 2026
  m = s.match(new RegExp(`(\\d{1,2})\\s*(${MONTH})${YEAR}${TO}(\\d{1,2})\\s*(${MONTH})${YEAR}`, "i"));
  if (m) {
    const bm = monthIndex(m[5]);
    const am = monthIndex(m[2]);
    const by = toYear(m[6]) ?? yearFor(bm, today);
    const ay = toYear(m[3]) ?? (am > bm ? by - 1 : by);
    if (valid(ay, am, Number(m[1])) && valid(by, bm, Number(m[4]))) return dayRange(iso(ay, am, Number(m[1])), iso(by, bm, Number(m[4])), today);
  }

  // 1-15 พ.ย. 2026
  m = s.match(new RegExp(`(\\d{1,2})${TO}(\\d{1,2})\\s*(?:เดือน\\s*)?(${MONTH})${YEAR}`, "i"));
  if (m) {
    const mo = monthIndex(m[3]);
    const y = toYear(m[4]) ?? yearFor(mo, today);
    if (valid(y, mo, Number(m[1])) && valid(y, mo, Number(m[2]))) return dayRange(iso(y, mo, Number(m[1])), iso(y, mo, Number(m[2])), today);
  }

  // ต.ค. - ธ.ค. 2026
  m = s.match(new RegExp(`(${MONTH})${YEAR}${TO}(?:เดือน\\s*)?(${MONTH})${YEAR}`, "i"));
  if (m) {
    const am = monthIndex(m[1]);
    const bm = monthIndex(m[3]);
    const by = toYear(m[4]) ?? yearFor(bm, today);
    const ay = toYear(m[2]) ?? (am > bm ? by - 1 : by);
    const n = (by - ay) * 12 + bm - am + 1;
    if (n >= 1 && n <= 36) return monthRange(ay, am, n, today);
  }

  // 15 พ.ย. 2026 (one day), then พฤศจิกายน 2026
  m = s.match(new RegExp(`(?:^|[^\\d])(\\d{1,2})\\s*(${MONTH})${YEAR}`, "i"));
  if (m) {
    const mo = monthIndex(m[2]);
    const y = toYear(m[3]) ?? yearFor(mo, today);
    if (valid(y, mo, Number(m[1]))) return dayRange(iso(y, mo, Number(m[1])), iso(y, mo, Number(m[1])), today);
  }
  m = s.match(new RegExp(`(?:^|[^a-z])(${MONTH})${YEAR}`, "i"));
  if (m) {
    const mo = monthIndex(m[1]);
    const y = toYear(m[2]) ?? yearFor(mo, today);
    if (valid(y, mo, 1)) return monthRange(y, mo, 1, today);
  }

  // 30 วันล่าสุด · last 7 days · 3 เดือนย้อนหลัง
  m = s.match(/(\d{1,3})\s*(วัน|สัปดาห์|อาทิตย์|เดือน)\s*(?:ล่าสุด|ย้อนหลัง|ที่ผ่านมา|หลังสุด|ที่แล้ว)/) ?? s.match(/(?:ย้อนหลัง|ล่าสุด|last|past)\s*(\d{1,3})\s*(วัน|สัปดาห์|อาทิตย์|เดือน|days?|weeks?|months?)/);
  if (m) {
    const n = Math.max(1, Number(m[1]));
    if (/เดือน|month/.test(m[2])) {
      const k = Math.min(n, 36);
      const start = parts(addMonths(iso(now.y, now.m0, 1), -k));
      return monthRange(start.y, start.m0, k, today);
    }
    const len = Math.min(/สัปดาห์|อาทิตย์|week/.test(m[2]) ? n * 7 : n, 730);
    const end = addDays(today, -1);
    return dayRange(addDays(end, -(len - 1)), end, today, `${len} วันล่าสุด (${rangeLabel(addDays(end, -(len - 1)), end)})`);
  }

  // ไตรมาส 3 ปี 2026 · Q3
  m = s.match(/(?:ไตรมาส\s*(?:ที่\s*)?|(?:^|[^a-z])q)([1-4])(?!\d)(?:\s*(?:ปี|\/|-)?\s*(\d{4}|\d{2})(?!\d))?/);
  if (m) {
    const q = Number(m[1]);
    const y = toYear(m[2]) ?? yearFor((q - 1) * 3, today);
    return monthRange(y, (q - 1) * 3, 3, today, `ไตรมาส ${q} ปี ${y}`);
  }
  if (/ไตรมาสนี้|this quarter/.test(s)) {
    const q = Math.floor(now.m0 / 3);
    return monthRange(now.y, q * 3, 3, today, `ไตรมาส ${q + 1} ปี ${now.y}`);
  }
  if (/ไตรมาส(?:ที่แล้ว|ก่อน|ที่ผ่านมา|ล่าสุด)|last quarter/.test(s)) {
    const p = parts(addMonths(iso(now.y, Math.floor(now.m0 / 3) * 3, 1), -3));
    return monthRange(p.y, p.m0, 3, today, `ไตรมาส ${p.m0 / 3 + 1} ปี ${p.y}`);
  }

  // เดือน 11/2026 · เดือน 11 · 2026-11
  m = s.match(/เดือน\s*(?:ที่\s*)?(1[0-2]|0?[1-9])(?!\d)(?:\s*(?:\/|-|ปี)\s*(\d{4}|\d{2})(?!\d))?/) ?? s.match(/(?:^|[^\d/.-])(1[0-2]|0?[1-9])\/(\d{4})(?!\d)/);
  if (m) {
    const mo = Number(m[1]) - 1;
    const y = toYear(m[2]) ?? yearFor(mo, today);
    if (valid(y, mo, 1)) return monthRange(y, mo, 1, today);
  }
  m = s.match(/(?:^|[^\d-])(\d{4})-(1[0-2]|0[1-9])(?![\d-])/);
  if (m) {
    const y = toYear(m[1]);
    if (y !== null && valid(y, Number(m[2]) - 1, 1)) return monthRange(y, Number(m[2]) - 1, 1, today);
  }

  if (/เดือน(?:ที่แล้ว|ก่อน|ที่ผ่านมา|ล่าสุด)|last month|previous month/.test(s)) return lastMonth(today);
  if (/เดือนนี้|this month/.test(s)) return monthRange(now.y, now.m0, 1, today);

  if (/(?:สัปดาห์|อาทิตย์)(?:ที่แล้ว|ก่อน|ที่ผ่านมา|ล่าสุด|นี้)|(?:last|this) week/.test(s)) {
    const dow = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7; // Monday = 0
    const monday = addDays(today, -dow);
    if (/(?:สัปดาห์|อาทิตย์)นี้|this week/.test(s)) return dayRange(monday, today, today);
    return dayRange(addDays(monday, -7), addDays(monday, -1), today);
  }

  if (/เมื่อวาน|yesterday/.test(s)) return dayRange(addDays(today, -1), addDays(today, -1), today);
  if (/วันนี้|today/.test(s)) return dayRange(today, today, today);

  if (/ปี(?:ที่แล้ว|ก่อน|ที่ผ่านมา)|last year/.test(s)) return monthRange(now.y - 1, 0, 12, today, `ปี ${now.y - 1}`);
  if (/ปีนี้|this year/.test(s)) return monthRange(now.y, 0, 12, today, `ปี ${now.y}`);
  m = s.match(/(?:ปี|พ\.ศ\.|ค\.ศ\.|year)\s*(\d{4})(?!\d)/);
  if (m) {
    const y = toYear(m[1]);
    if (y !== null && valid(y, 0, 1)) return monthRange(y, 0, 12, today, `ปี ${y}`);
  }
  return null;
}
