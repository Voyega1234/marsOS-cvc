/**
 * ส่วนไฟล์แนบ/ลิงก์ใน description (notes) ของงาน Asana — ฟังก์ชันล้วน ไม่แตะฐานข้อมูลหรือเครือข่าย
 * หลักการ:
 * - เราเขียนเฉพาะช่วงที่ขึ้นต้นด้วย NOTES_START และจบด้วย NOTES_END ส่วนที่คนพิมพ์ไว้ก่อน/หลังช่วงนี้ต้องคงอยู่
 * - รวมซ้ำด้วยรายการเดิมต้องได้ผลลัพธ์เท่าเดิม (idempotent) — ช่วงของเราถูกตัดออกก่อนแล้วต่อท้ายใหม่เสมอ
 * - html_notes ของ Asana ไม่มี <br>/<p> ใช้ขึ้นบรรทัดด้วย \n ตรง ๆ
 */

export const NOTES_START = "ไฟล์แนบและลิงก์จาก MarsOS:";
export const NOTES_END = "(จบรายการจาก MarsOS)";

export interface NotesItem {
  kind: "link" | "image" | "file";
  name: string;
  url?: string;
  asanaGid?: string;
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

/** บรรทัดที่เราเขียนเองในช่วงของเรา: รายการ ("- ...") หรือรูปที่ฝัง (<img data-asana-gid>) */
function isItemLine(line: string): boolean {
  const t = line.trim();
  return t.startsWith("- ") || /^<img\b[^>]*\bdata-asana-gid=/i.test(t);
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

function appendSection(base: string, lines: string[]): string {
  const trimmed = base.replace(/\s+$/, "");
  const section = [NOTES_START, ...lines, NOTES_END].join("\n");
  return trimmed ? `${trimmed}\n\n${section}` : section;
}

/** ข้อความล้วน (notes) */
export function mergePlainNotes(notes: string, items: NotesItem[]): string {
  const base = stripSection(notes ?? "");
  if (items.length === 0) return base;
  return appendSection(base, items.map(plainLine));
}

/** เนื้อในของ <body> (ไม่มี wrapper = ใช้ทั้งสตริงเป็นเนื้อใน) */
function innerBody(htmlNotes: string): string {
  const s = String(htmlNotes ?? "");
  const m = s.match(/<body[^>]*>([\s\S]*)<\/body>/i);
  return m ? m[1] : s.replace(/<\/?body[^>]*>/gi, "");
}

/** html_notes ของ Asana — คืนสตริงที่ห่อด้วย <body> เดียวเสมอ */
export function mergeHtmlNotes(htmlNotes: string, items: NotesItem[], opts?: { images?: boolean }): string {
  const images = opts?.images !== false;
  const base = stripSection(innerBody(htmlNotes)).replace(/\s+$/, "");
  if (items.length === 0) return `<body>${base}</body>`;
  return `<body>${appendSection(base, items.map((i) => htmlLine(i, images)))}</body>`;
}

/** description มีรูปแบบที่คนจัดไว้ (แท็ก) นอกช่วงของเราหรือไม่ — ถ้ามีห้ามเขียนทับด้วยข้อความล้วน */
export function hasRichMarkup(htmlNotes: string): boolean {
  return /<[a-z][^>]*>/i.test(stripSection(innerBody(htmlNotes)));
}
