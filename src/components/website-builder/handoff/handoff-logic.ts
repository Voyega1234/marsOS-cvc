/** Pure helpers for the hand-off screen (no React, no fetch). Node-testable. */
import type { FigmaChangeDto, FigmaNodeChangesDto, FigmaPreviewDto } from "@/lib/website-builder/interchange-types";

/** Same limit the server uses for the HTML Stitch sends back (2 MB). Kept here so the client does not import the parser. */
export const MAX_STITCH_HTML_BYTES = 2 * 1024 * 1024;

const MAX_VALUE_CHARS = 80;

/** UTF-8 byte length without Buffer (works in the browser and in Node). */
export function byteLength(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) bytes += 1;
    else if (c < 0x800) bytes += 2;
    else if (c >= 0xd800 && c <= 0xdbff) { bytes += 4; i++; }
    else bytes += 3;
  }
  return bytes;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

// ---------- value formatting ----------

const HEX_COLOR = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const FN_COLOR = /^(?:rgb|rgba|hsl|hsla)\(\s*[-0-9.,%\s/]+\)$/i;

/** Returns the string when it is a plain CSS colour (hex / rgb / hsl) that is safe to paint as a swatch. */
export function asColor(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const v = value.trim();
  return HEX_COLOR.test(v) || FN_COLOR.test(v) ? v : null;
}

function truncate(s: string, max: number): string {
  return s.length > max ? `${s.slice(0, Math.max(0, max - 1))}…` : s;
}

/** Compact text for a before / after / current value: strings as is, numbers, objects as short JSON (max 80 chars). */
export function formatValue(value: unknown): string {
  if (value === undefined) return "-";
  if (value === null) return "ไม่มีค่า";
  if (typeof value === "string") return value === "" ? "(ว่าง)" : truncate(value, MAX_VALUE_CHARS);
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "-";
  if (typeof value === "boolean") return value ? "true" : "false";
  let json: string;
  try {
    json = JSON.stringify(value) ?? "-";
  } catch {
    json = "-";
  }
  return truncate(json, MAX_VALUE_CHARS);
}

/** True when two values are the same for display purposes. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}

/** The page value is shown only when it differs from what Figma was given (and from what Figma sent back). */
export function showCurrent(change: Pick<FigmaChangeDto, "before" | "after" | "current">): boolean {
  return !sameValue(change.current, change.before) && !sameValue(change.current, change.after);
}

// ---------- Figma review ----------

/** Every change that can be ticked (flag or conflict). Accept changes need no tick. */
export function selectableChangeIds(nodes: FigmaNodeChangesDto[]): string[] {
  const ids: string[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const changes = nodes[i].changes;
    for (let j = 0; j < changes.length; j++) {
      if (changes[j].selectable) ids.push(changes[j].id);
    }
  }
  return ids;
}

/** Ids to send as acceptFlagged: ticked ids that exist in the preview as selectable changes, in preview order. */
export function acceptFlaggedIds(nodes: FigmaNodeChangesDto[], ticked: ReadonlySet<string>): string[] {
  return selectableChangeIds(nodes).filter((id) => ticked.has(id));
}

/** How many changes the apply will take: every accept change plus the ticked selectable ones. */
export function applyCount(nodes: FigmaNodeChangesDto[], ticked: ReadonlySet<string>): number {
  let n = 0;
  for (let i = 0; i < nodes.length; i++) {
    const changes = nodes[i].changes;
    for (let j = 0; j < changes.length; j++) {
      const c = changes[j];
      if (c.status === "accept") n++;
      else if (c.selectable && ticked.has(c.id)) n++;
    }
  }
  return n;
}

/** Warnings shown above the review (Thai). */
export function figmaWarnings(p: Pick<FigmaPreviewDto, "revisionChanged" | "treeChanged" | "pageChanged" | "baseRevision" | "currentRevision">): string[] {
  const out: string[] = [];
  if (p.revisionChanged) {
    out.push(`หน้านี้ถูกแก้หลังส่งออก (ตอนส่งออกเป็นรุ่น ${p.baseRevision} ตอนนี้เป็นรุ่น ${p.currentRevision}) รายการที่ค่าในหน้าเปลี่ยนไปแล้วจะขึ้นเป็นขัดแย้ง`);
  }
  if (p.treeChanged === true) out.push("โครงสร้างของหน้าเปลี่ยนไปจากตอนส่งออก (เพิ่ม ลบ หรือย้ายส่วน) ควรตรวจรายการย้าย/ลบเป็นพิเศษ");
  if (p.pageChanged && !p.revisionChanged) out.push("เนื้อหาของหน้าเปลี่ยนไปจากตอนส่งออก");
  return out;
}

// ---------- Stitch position ----------

/** Position for the apply call. mode "end" = append, otherwise the id of the root section to insert before. Unknown / removed root falls back to the end of the page. */
export function stitchPosition(roots: string[], mode: string): { parentId: string | null; index: number } {
  if (mode === "end") return { parentId: null, index: roots.length };
  const at = roots.indexOf(mode);
  return { parentId: null, index: at >= 0 ? at : roots.length };
}

// ---------- file checks ----------

export type FileCheck = { ok: true } | { ok: false; message: string };

export function checkFileSize(bytes: number, maxBytes: number, label: string): FileCheck {
  if (bytes <= 0) return { ok: false, message: `ไฟล์${label}ว่างเปล่า` };
  if (bytes > maxBytes) return { ok: false, message: `ไฟล์${label}ใหญ่เกินไป (${formatBytes(bytes)}) ใหญ่สุดที่รับได้ ${formatBytes(maxBytes)}` };
  return { ok: true };
}

export function checkTextLength(text: string, maxChars: number, label: string): FileCheck {
  if (text.length > maxChars) return { ok: false, message: `${label}ยาวเกิน ${maxChars.toLocaleString("en-US")} ตัวอักษร` };
  return { ok: true };
}

export function checkHtmlText(html: string): FileCheck {
  if (!html.trim()) return { ok: false, message: "ยังไม่มี HTML" };
  return checkFileSize(byteLength(html), MAX_STITCH_HTML_BYTES, " HTML ");
}

/** Parses the edits file text. Returns a Thai error for bad JSON or something that is not an object. */
export function parseEditsFile(text: string): { ok: true; value: Record<string, unknown> } | { ok: false; message: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, message: "อ่านไฟล์ไม่ได้: ไม่ใช่ JSON ที่ถูกต้อง ตรวจว่าเป็นไฟล์ที่ส่งออกจากปลั๊กอิน (marsos-figma-edits-….json)" };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, message: "ไฟล์นี้ไม่ใช่ไฟล์แก้ไขจากปลั๊กอิน (ต้องเป็น JSON object)" };
  }
  return { ok: true, value: parsed as Record<string, unknown> };
}

// ---------- Stitch labels ----------

const NODE_TYPE_TH: Record<string, string> = {
  container: "กล่อง",
  heading: "หัวข้อ",
  text: "ข้อความ",
  button: "ปุ่ม",
  image: "รูปภาพ",
  icon: "ไอคอน",
  divider: "เส้นคั่น",
  spacer: "ช่องว่าง",
  list: "รายการ",
  link: "ลิงก์",
};

export function nodeTypeLabel(type: string): string {
  return NODE_TYPE_TH[type] ?? type;
}

const ISSUE_TH: Record<string, string> = {
  IMAGE_NEEDS_UPLOAD: "รูปนี้อยู่บนเว็บอื่น ต้องอัปโหลดเข้าคลังรูปก่อนจึงจะใช้ได้",
  IMAGE_ALT_MISSING: "รูปไม่มีข้อความทดแทน (alt)",
  IMAGE_SRC_MISSING: "รูปไม่มีที่อยู่ไฟล์",
  IMAGE_DATA_URI_DROPPED: "ตัดรูปที่ฝังมากับ HTML ออก",
  IMAGE_ALT_FROM_LIBRARY: "ใช้ alt จากคลังรูปแทน alt ใน HTML",
  HTML_TOO_LARGE: "ไฟล์ HTML ใหญ่เกินไป",
  HTML_UNREADABLE: "อ่าน HTML ไม่ได้",
  EMPTY_INPUT: "ไม่มี HTML",
  NO_CONTENT: "ไม่พบเนื้อหาที่นำเข้าได้",
  EMPTY_ELEMENT: "มีองค์ประกอบว่างที่ถูกข้าม",
  NODE_LIMIT_REACHED: "ถึงเพดานจำนวนองค์ประกอบ ส่วนที่เหลือถูกตัดออก",
  TEXT_TRUNCATED: "ข้อความยาวเกินและถูกตัด",
  TEXT_TOO_LONG: "ข้อความยาวเกินกำหนด",
  TOO_MANY_CHILDREN: "มีองค์ประกอบย่อยมากเกินไป",
  DEPTH_FLATTENED: "ซ้อนลึกเกินไป จึงปรับให้ตื้นลง",
  SKIPPED_ELEMENT: "ข้ามองค์ประกอบที่ระบบยังไม่รองรับ",
  SKIPPED_FORM: "ข้ามฟอร์ม (ยังนำเข้าฟอร์มไม่ได้)",
  SKIPPED_TABLE: "ข้ามตาราง (ยังนำเข้าตารางไม่ได้)",
  SKIPPED_SVG: "ข้ามภาพ SVG",
  SKIPPED_MEDIA: "ข้ามวิดีโอ/เสียง",
  SKIPPED_EMBED: "ข้ามเนื้อหาฝัง (iframe/embed)",
  SKIPPED_CANVAS: "ข้าม canvas",
  CODE_BLOCK_DROPPED: "ตัดบล็อกโค้ดออก",
  EVENT_HANDLER_DROPPED: "ตัดสคริปต์ที่ผูกกับองค์ประกอบ (onclick ฯลฯ) ออก",
  UNSAFE_URL_SCHEME: "ลิงก์รูปแบบที่ไม่ปลอดภัยถูกตัดออก",
  LINK_ON_CONTAINER_DROPPED: "ลิงก์ที่ครอบทั้งกล่องถูกตัดออก",
  STYLE_BLOCK_IGNORED: "ไม่อ่านบล็อก <style> ใช้เฉพาะสไตล์ในตัวองค์ประกอบ",
  INLINE_STYLE_PARTIAL: "อ่านสไตล์ในตัวองค์ประกอบได้บางส่วน",
  UNKNOWN_CLASSES: "คลาส CSS ที่ระบบไม่รู้จักไม่ถูกนำมาใช้",
  COLOR_NOT_IN_TOKENS: "สีนี้ไม่ตรงกับสีในระบบดีไซน์ของโปรเจกต์",
  COLOR_UNSUPPORTED: "รูปแบบสีนี้ยังไม่รองรับ",
  ABSOLUTE_POSITION: "ตำแหน่งแบบ absolute ไม่รองรับ",
  FIXED_POSITION: "ตำแหน่งแบบ fixed ไม่รองรับ",
  STICKY_POSITION: "ตำแหน่งแบบ sticky ไม่รองรับ",
  POSITION_OFFSET: "ระยะเลื่อนตำแหน่งไม่รองรับ",
  TRANSFORM: "ไม่รองรับ transform (หมุน/ขยาย)",
  OPACITY_IGNORED: "ไม่รองรับความโปร่งใส",
  MARGIN_IGNORED: "ไม่รองรับ margin ให้ใช้ระยะห่างของกล่องแทน",
  PARTIAL_BORDER: "ขอบถูกนำมาใช้ได้บางส่วน",
  PARTIAL_RADIUS: "มุมโค้งถูกนำมาใช้ได้บางส่วน",
  GRID_LAYOUT: "เลย์เอาต์แบบ grid ถูกประมาณเป็นกล่องเรียงแถว/คอลัมน์",
  SHRINK_WRAP_APPROXIMATED: "ขนาดแบบพอดีเนื้อหาถูกประมาณ",
  HIDDEN_VARIANT: "ข้ามองค์ประกอบที่ซ่อนไว้ในบางขนาดจอ",
  STATE_VARIANT: "ไม่รองรับสถานะ hover/focus",
  RESPONSIVE_NOT_SUPPORTED: "บางค่าของแต่ละขนาดจอไม่รองรับ",
  RESPONSIVE_UNSET: "ไม่ได้กำหนดค่าสำหรับบางขนาดจอ",
  DESIGN_MD_NO_CHANGES: "DESIGN.md ไม่มีค่าที่ต่างจากเดิม",
  DESIGN_MD_NO_TOKENS: "ไม่พบสีหรือตัวอักษรใน DESIGN.md",
  DESIGN_MD_UNREADABLE: "อ่าน DESIGN.md ไม่ได้",
};

export function issueText(code: string): string | null {
  return ISSUE_TH[code] ?? null;
}

export const STITCH_SEVERITY_ORDER = ["error", "warning", "info"] as const;

export const STITCH_SEVERITY_TH: Record<string, string> = {
  error: "ข้อผิดพลาด",
  warning: "คำเตือน",
  info: "ข้อมูล",
};

/** Groups issues by severity in error, warning, info order (unknown severities go last as their own group). */
export function groupIssues<T extends { severity: string }>(issues: T[]): { severity: string; items: T[] }[] {
  const order: string[] = STITCH_SEVERITY_ORDER.slice();
  const seen: Record<string, T[]> = {};
  const extra: string[] = [];
  for (let i = 0; i < issues.length; i++) {
    const s = issues[i].severity;
    if (!seen[s]) {
      seen[s] = [];
      if (order.indexOf(s) < 0) extra.push(s);
    }
    seen[s].push(issues[i]);
  }
  return order.concat(extra).filter((s) => seen[s]).map((s) => ({ severity: s, items: seen[s] }));
}

/** Thai text for a failed Stitch apply / preview, by server code. */
export function stitchApplyErrorText(code: string | undefined, fallback: string): string {
  switch (code) {
    case "PENDING_IMAGES": return "ในหน้านี้มีรูปจากเว็บภายนอกที่ยังไม่ได้อัปโหลด ติ๊ก “นำเข้าโดยตัดรูปที่ยังไม่มีออก” หรืออัปโหลดรูปในตัวแก้ไขหลังนำเข้า";
    case "IMPORT_FAILED": return "นำเข้า HTML นี้ไม่ได้ ดูรายการปัญหาด้านล่าง";
    case "NO_CONTENT_AFTER_DROP": return "หลังตัดรูปที่ยังไม่มีออก ไม่เหลือเนื้อหาให้นำเข้า";
    case "TOO_LARGE": return "ส่วนที่นำเข้าใหญ่เกินกว่าจะแทรกในครั้งเดียว ลองแบ่ง HTML เป็นส่วนเล็กลง";
    default: return fallback;
  }
}

// ---------- root sections of the page ----------

export interface OutlineDoc {
  roots: string[];
  nodes: Record<string, { type: string; content?: Record<string, unknown>; children?: string[] } | undefined>;
}

function firstText(doc: OutlineDoc, id: string, depth: number): string {
  const node = doc.nodes[id];
  if (!node || depth > 6) return "";
  const c = node.content ?? {};
  const keys = ["text", "title", "label", "alt"];
  for (let i = 0; i < keys.length; i++) {
    const v = c[keys[i]];
    if (typeof v === "string" && v.trim()) return v.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  }
  const kids = node.children ?? [];
  for (let i = 0; i < kids.length; i++) {
    const t = firstText(doc, kids[i], depth + 1);
    if (t) return t;
  }
  return "";
}

/** One line per root section: "1. กล่อง: ยินดีต้อนรับ". Roots missing from nodes are skipped. */
export function rootSections(doc: OutlineDoc): { id: string; label: string }[] {
  const out: { id: string; label: string }[] = [];
  for (let i = 0; i < doc.roots.length; i++) {
    const id = doc.roots[i];
    const node = doc.nodes[id];
    if (!node) continue;
    const text = firstText(doc, id, 0);
    const excerpt = text.length > 40 ? `${text.slice(0, 39)}…` : text;
    out.push({ id, label: `${i + 1}. ${nodeTypeLabel(node.type)}${excerpt ? `: ${excerpt}` : ""}` });
  }
  return out;
}
