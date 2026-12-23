/**
 * ส่วนไฟล์แนบ/ลิงก์ใน description (notes) ของงาน Asana — ฟังก์ชันล้วน ไม่แตะฐานข้อมูลหรือเครือข่าย
 * หลักการ:
 * - เราเขียนเฉพาะช่วงที่ขึ้นต้นด้วย NOTES_START และจบด้วย NOTES_END ส่วนที่คนพิมพ์ไว้ก่อน/หลังช่วงนี้ต้องคงอยู่
 * - รวมซ้ำด้วยรายการเดิมต้องได้ผลลัพธ์เท่าเดิม (idempotent) — ช่วงของเราถูกตัดออกก่อนแล้วต่อท้ายใหม่เสมอ
 * - html_notes ของ Asana ไม่มี <br>/<p> ใช้ขึ้นบรรทัดด้วย \n ตรง ๆ
 * - ช่วงหมายเหตุของคำขอ (REQ_NOTES_START..REQ_NOTES_END) อยู่ก่อนช่วงไฟล์แนบ หลักการเดียวกัน
 */

export const NOTES_START = "ไฟล์แนบและลิงก์จาก MarsOS:";
export const NOTES_END = "(จบรายการจาก MarsOS)";
/** ช่วงหมายเหตุของคำขอ (ช่องหมายเหตุใน MarsOS) — อยู่ก่อนช่วงไฟล์แนบเสมอ */
export const REQ_NOTES_START = "หมายเหตุจาก MarsOS:";
export const REQ_NOTES_END = "(จบหมายเหตุจาก MarsOS)";

/** กลุ่มไฟล์แนบ: ไฟล์บทความ / ไฟล์รูป — ไม่มีรายการไหนมีกลุ่ม = เขียนเป็นรายการเดียวแบบเดิม */
export type NotesGroup = "article" | "image";
export const GROUP_HEADINGS: Record<NotesGroup, string> = {
  article: "ไฟล์บทความ:",
  image: "ไฟล์รูป:",
};
const GROUP_ORDER: NotesGroup[] = ["article", "image"];
const HEADING_LINES = new Set(Object.values(GROUP_HEADINGS));

export interface NotesItem {
  kind: "link" | "image" | "file";
  name: string;
  url?: string;
  asanaGid?: string;
  group?: NotesGroup;
}

const FILE_SUFFIX = " (ไฟล์แนบในงาน)";

/** escape อักขระ XML และทิ้งอักขระควบคุมที่ XML รับไม่ได้ (เหลือแค่ \n กับ \t) */
export function escapeXml(s: string): string {
  return String(s)
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** บรรทัดที่เราเขียนเองในช่วงของเรา: รายการ ("- ..."), หัวกลุ่ม หรือรูปที่ฝัง (<img data-asana-gid>) */
function isItemLine(line: string): boolean {
  const t = line.trim();
  return t.startsWith("- ") || HEADING_LINES.has(t) || /^<img\b[^>]*\bdata-asana-gid=/i.test(t);
}

/**
 * จุดจบของช่วงเมื่อบรรทัดปิด (NOTES_END) หายไป — นับเฉพาะบรรทัดรายการที่ต่อจากหัวช่วงทันที
 * หยุดที่บรรทัดแรกที่ไม่ใช่รายการ (รวมบรรทัดว่าง) ข้อความที่คนพิมพ์ต่อจากนั้นต้องคงอยู่ ห้ามตัดถึงท้ายข้อความ
 */
function openSectionEnd(text: string, afterStart: number): number {
  let idx = afterStart;
  for (;;) {
    if (text[idx] !== "\n") return idx;
    const next = text.indexOf("\n", idx + 1);
    const lineEnd = next === -1 ? text.length : next;
    if (!isItemLine(text.slice(idx + 1, lineEnd))) return idx;
    idx = lineEnd;
  }
}

/**
 * ตัดช่วงของเราออก พร้อมบรรทัดว่างก่อนหน้า
 * - มี NOTES_END: ตัดตั้งแต่ NOTES_START ถึง NOTES_END รวมสองหัวท้าย
 * - ไม่มี NOTES_END (มีคนแก้/ลบบรรทัดปิด): ตัดเฉพาะหัวช่วงกับบรรทัดรายการที่ต่อกันทันที ข้อความที่เหลือคงอยู่
 */
export function stripSection(text: string): string {
  let out = text;
  for (let guard = 0; guard < 20; guard++) {
    const start = out.indexOf(NOTES_START);
    if (start === -1) return out;
    const afterStart = start + NOTES_START.length;
    const end = out.indexOf(NOTES_END, afterStart);
    const endIdx = end === -1 ? openSectionEnd(out, afterStart) : end + NOTES_END.length;
    const before = out.slice(0, start).replace(/\s+$/, "");
    out = before + out.slice(endIdx);
  }
  return out;
}

/**
 * ตัดช่วงหมายเหตุของเราออก พร้อมบรรทัดว่างก่อนหน้า
 * - มี REQ_NOTES_END: ตัดตั้งแต่หัวถึงบรรทัดปิด
 * - ไม่มี REQ_NOTES_END (มีคนลบบรรทัดปิด): ตัดแค่บรรทัดหัว แยกไม่ได้ว่าบรรทัดไหนเป็นของเรา จึงไม่แตะข้อความที่เหลือ
 */
export function stripNotesSection(text: string): string {
  let out = text;
  for (let guard = 0; guard < 20; guard++) {
    const start = out.indexOf(REQ_NOTES_START);
    if (start === -1) return out;
    const afterStart = start + REQ_NOTES_START.length;
    const end = out.indexOf(REQ_NOTES_END, afterStart);
    const endIdx = end === -1 ? afterStart : end + REQ_NOTES_END.length;
    const before = out.slice(0, start).replace(/\s+$/, "");
    out = before + out.slice(endIdx);
  }
  return out;
}

/** หมายเหตุที่จะเขียน — ตัดข้อความหัว/ท้ายช่วงของเราที่อาจถูกพิมพ์มาในหมายเหตุ (กันช่วงซ้อนกัน) */
export function cleanRequestNotes(notes: string): string {
  let s = String(notes ?? "").replace(/\r\n?/g, "\n");
  for (const m of [REQ_NOTES_START, REQ_NOTES_END, NOTES_START, NOTES_END]) s = s.split(m).join("");
  return s.replace(/^\s+|\s+$/g, "");
}

/** ชื่อในบรรทัดเดียว — ยุบช่องว่าง/ขึ้นบรรทัดทั้งหมดเป็นช่องว่างเดียว */
function oneLine(s: string): string {
  return String(s ?? "").replace(/\s+/g, " ").trim();
}

function linkText(item: NotesItem): { name: string; url: string } {
  const url = oneLine(item.url ?? "");
  const name = oneLine(item.name);
  return { name: !name || name === url ? "" : name, url };
}

function plainLine(item: NotesItem): string {
  if (item.kind === "link") {
    const { name, url } = linkText(item);
    return name ? `- ${name}: ${url}` : `- ${url}`;
  }
  return `- ${oneLine(item.name)}${FILE_SUFFIX}`;
}

function htmlLine(item: NotesItem, images: boolean): string {
  if (item.kind === "link") {
    const { name, url } = linkText(item);
    if (/^https?:\/\//i.test(url)) {
      return `- <a href="${escapeXml(url)}">${escapeXml(name || url)}</a>`;
    }
    return name ? `- ${escapeXml(name)}: ${escapeXml(url)}` : `- ${escapeXml(url)}`;
  }
  const name = escapeXml(oneLine(item.name));
  if (item.kind === "image" && images && item.asanaGid && /^\d+$/.test(item.asanaGid)) {
    return `- ${name}\n<img data-asana-gid="${item.asanaGid}"/>`;
  }
  return `- ${name}${FILE_SUFFIX}`;
}

function appendBlock(base: string, block: string): string {
  const trimmed = base.replace(/\s+$/, "");
  return trimmed ? `${trimmed}\n\n${block}` : block;
}

/** บรรทัดรายการ — ถ้ามีรายการใดมีกลุ่ม แบ่งตามกลุ่มพร้อมหัวกลุ่ม (เฉพาะกลุ่มที่มีรายการ) */
function itemLines(items: NotesItem[], line: (i: NotesItem) => string): string[] {
  if (!items.some((i) => i.group)) return items.map(line);
  const out: string[] = [];
  for (const g of GROUP_ORDER) {
    const inGroup = items.filter((i) => (i.group ?? "article") === g);
    if (inGroup.length === 0) continue;
    out.push(GROUP_HEADINGS[g], ...inGroup.map(line));
  }
  return out;
}

/**
 * ประกอบ description: ข้อความของคน → ช่วงหมายเหตุ → ช่วงไฟล์แนบ
 * requestNotes = undefined: ไม่แตะช่วงหมายเหตุเดิม (ผู้เรียกไม่รู้หมายเหตุ)
 */
function compose(
  text: string,
  items: NotesItem[],
  line: (i: NotesItem) => string,
  requestNotes: string | undefined,
  escape: (s: string) => string,
): string {
  let base = stripSection(text);
  if (requestNotes !== undefined) {
    base = stripNotesSection(base);
    const notes = cleanRequestNotes(requestNotes);
    if (notes) base = appendBlock(base, [REQ_NOTES_START, escape(notes), REQ_NOTES_END].join("\n"));
  }
  if (items.length === 0) return base.replace(/\s+$/, "");
  return appendBlock(base, [NOTES_START, ...itemLines(items, line), NOTES_END].join("\n"));
}

/** ข้อความล้วน (notes) */
export function mergePlainNotes(notes: string, items: NotesItem[], requestNotes?: string): string {
  const base = notes ?? "";
  if (items.length === 0 && requestNotes === undefined) return stripSection(base);
  return compose(base, items, plainLine, requestNotes, (x) => x);
}

/** เนื้อในของ <body> (ไม่มี wrapper = ใช้ทั้งสตริงเป็นเนื้อใน) */
function innerBody(htmlNotes: string): string {
  const s = String(htmlNotes ?? "");
  const m = s.match(/<body[^>]*>([\s\S]*)<\/body>/i);
  return m ? m[1] : s.replace(/<\/?body[^>]*>/gi, "");
}

/** html_notes ของ Asana — คืนสตริงที่ห่อด้วย <body> เดียวเสมอ */
export function mergeHtmlNotes(
  htmlNotes: string,
  items: NotesItem[],
  opts?: { images?: boolean; requestNotes?: string },
): string {
  const images = opts?.images !== false;
  const body = compose(innerBody(htmlNotes), items, (i) => htmlLine(i, images), opts?.requestNotes, escapeXml);
  return `<body>${body}</body>`;
}

/** description มีรูปแบบที่คนจัดไว้ (แท็ก) นอกช่วงของเราหรือไม่ — ถ้ามีห้ามเขียนทับด้วยข้อความล้วน */
export function hasRichMarkup(htmlNotes: string): boolean {
  return /<[a-z][^>]*>/i.test(stripNotesSection(stripSection(innerBody(htmlNotes))));
}

/** มีช่วงใดช่วงหนึ่งของเราใน description แล้วหรือยัง */
export function hasOurSections(text: string): boolean {
  const s = String(text ?? "");
  return s.includes(NOTES_START) || s.includes(REQ_NOTES_START);
}

/** ช่วงหมายเหตุสำหรับ description ตอนสร้างงาน (ข้อความล้วน) — ไม่มีหมายเหตุ = "" */
export function requestNotesBlock(requestNotes: string): string {
  const notes = cleanRequestNotes(requestNotes);
  return notes ? [REQ_NOTES_START, notes, REQ_NOTES_END].join("\n") : "";
}
