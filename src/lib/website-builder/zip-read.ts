/**
 * Minimal, dependency-free ZIP reader. Pure: runs in the browser and in Node 22 (needs DecompressionStream and crypto.subtle).
 *
 * Reads the central directory, then inflates one entry at a time. It supports stored (0) and deflated (8) entries only
 * and refuses zip64, encrypted entries and anything else with a clear Error. The archive is untrusted input:
 * nothing is ever written to disk, and every entry is size-checked before and after inflating.
 */

export interface ZipEntry {
  /** The raw file-name bytes from the central directory. Compare these, not `name`, when an exact match matters. */
  nameBytes: Uint8Array;
  /** UTF-8 decode of `nameBytes` (non-fatal: bad bytes become U+FFFD). */
  name: string;
  compressedSize: number;
  uncompressedSize: number;
  method: number;
  localHeaderOffset: number;
}

/** Default per-entry cap on the inflated size. */
export const ZIP_DEFAULT_MAX_BYTES = 2 * 1024 * 1024;

const SIG_EOCD = 0x06054b50;
const SIG_ZIP64_LOCATOR = 0x07064b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_LOCAL = 0x04034b50;

function view(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/** Parses the End of Central Directory and the central directory. Throws a plain Error for anything unsupported or broken. */
export function readZipEntries(bytes: Uint8Array): ZipEntry[] {
  if (!(bytes instanceof Uint8Array) || bytes.length < 22) throw new Error("ไฟล์ ZIP ไม่ถูกต้อง (สั้นเกินไป)");
  const dv = view(bytes);
  // The EOCD record is 22 bytes plus a comment of at most 65535 bytes at the very end of the file.
  let eocd = -1;
  const lowest = Math.max(0, bytes.length - 22 - 0xffff);
  for (let i = bytes.length - 22; i >= lowest; i--) {
    if (dv.getUint32(i, true) === SIG_EOCD) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("ไฟล์ ZIP ไม่ถูกต้อง (ไม่พบ End of Central Directory)");
  if (eocd >= 20 && dv.getUint32(eocd - 20, true) === SIG_ZIP64_LOCATOR) throw new Error("ไม่รองรับ ZIP64");
  const diskNo = dv.getUint16(eocd + 4, true);
  const cdDisk = dv.getUint16(eocd + 6, true);
  const entriesOnDisk = dv.getUint16(eocd + 8, true);
  const total = dv.getUint16(eocd + 10, true);
  const cdSize = dv.getUint32(eocd + 12, true);
  const cdOffset = dv.getUint32(eocd + 16, true);
  if (total === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) throw new Error("ไม่รองรับ ZIP64");
  if (diskNo !== 0 || cdDisk !== 0 || entriesOnDisk !== total) throw new Error("ไม่รองรับ ZIP ที่แบ่งหลายไฟล์");
  if (cdOffset + cdSize > eocd) throw new Error("ไฟล์ ZIP ไม่ถูกต้อง (central directory เกินขอบเขต)");

  const decoder = new TextDecoder("utf-8", { fatal: false });
  const entries: ZipEntry[] = [];
  let p = cdOffset;
  for (let n = 0; n < total; n++) {
    if (p + 46 > bytes.length || dv.getUint32(p, true) !== SIG_CENTRAL) throw new Error("ไฟล์ ZIP ไม่ถูกต้อง (central directory เสีย)");
    const flags = dv.getUint16(p + 8, true);
    const method = dv.getUint16(p + 10, true);
    const compressedSize = dv.getUint32(p + 20, true);
    const uncompressedSize = dv.getUint32(p + 24, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    const localHeaderOffset = dv.getUint32(p + 42, true);
    if (p + 46 + nameLen + extraLen + commentLen > bytes.length) throw new Error("ไฟล์ ZIP ไม่ถูกต้อง (central directory เสีย)");
    if (flags & 0x1 || flags & 0x40) throw new Error("ไม่รองรับไฟล์ ZIP ที่เข้ารหัส");
    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localHeaderOffset === 0xffffffff) throw new Error("ไม่รองรับ ZIP64");
    if (method !== 0 && method !== 8) throw new Error(`ไม่รองรับ compression method ${method} (รองรับเฉพาะ 0 และ 8)`);
    const nameBytes = bytes.slice(p + 46, p + 46 + nameLen);
    entries.push({ nameBytes, name: decoder.decode(nameBytes), compressedSize, uncompressedSize, method, localHeaderOffset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

/** Reads and inflates one entry. `maxBytes` is enforced on the declared size before and on the real size while inflating. */
export async function readZipEntry(bytes: Uint8Array, entry: ZipEntry, maxBytes: number = ZIP_DEFAULT_MAX_BYTES): Promise<Uint8Array> {
  if (entry.uncompressedSize > maxBytes) throw new Error(`ไฟล์ใน ZIP ใหญ่เกินกำหนด (${entry.uncompressedSize} > ${maxBytes} ไบต์)`);
  if (entry.method !== 0 && entry.method !== 8) throw new Error(`ไม่รองรับ compression method ${entry.method}`);
  const dv = view(bytes);
  const o = entry.localHeaderOffset;
  if (o + 30 > bytes.length || dv.getUint32(o, true) !== SIG_LOCAL) throw new Error("ไฟล์ ZIP ไม่ถูกต้อง (local header เสีย)");
  const nameLen = dv.getUint16(o + 26, true);
  const extraLen = dv.getUint16(o + 28, true);
  const start = o + 30 + nameLen + extraLen;
  const end = start + entry.compressedSize;
  if (end > bytes.length) throw new Error("ไฟล์ ZIP ไม่ถูกต้อง (ข้อมูลเกินขอบเขตไฟล์)");
  const raw = bytes.subarray(start, end);

  if (entry.method === 0) {
    if (raw.length !== entry.uncompressedSize) throw new Error("ไฟล์ ZIP ไม่ถูกต้อง (ขนาดไม่ตรง)");
    return raw.slice();
  }

  const input = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(raw);
      c.close();
    },
  });
  const reader = input.pipeThrough(new DecompressionStream("deflate-raw") as unknown as ReadableWritablePair<Uint8Array, Uint8Array>).getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new Error(`ไฟล์ใน ZIP ใหญ่เกินกำหนดหลังคลายการบีบอัด (> ${maxBytes} ไบต์)`);
    }
    chunks.push(value);
  }
  if (total !== entry.uncompressedSize) throw new Error("ไฟล์ ZIP ไม่ถูกต้อง (ขนาดหลังคลายไม่ตรงกับที่ประกาศ)");
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

/** RFC 4180 CSV into rows keyed by the header line. Handles quotes, doubled quotes, commas and newlines inside quotes, and a BOM. */
export function parseCsv(text: string): Record<string, string>[] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let any = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += ch;
      continue;
    }
    if (ch === '"' && field === "") {
      inQuotes = true;
      any = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
      any = true;
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      if (any || field !== "") {
        row.push(field);
        rows.push(row);
      }
      row = [];
      field = "";
      any = false;
    } else {
      field += ch;
      any = true;
    }
  }
  if (any || field !== "") {
    row.push(field);
    rows.push(row);
  }
  if (rows.length === 0) return [];
  const header = rows[0].map((h) => h.trim());
  return rows.slice(1).map((r) => {
    const o: Record<string, string> = {};
    header.forEach((h, i) => {
      o[h] = r[i] ?? "";
    });
    return o;
  });
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * Finds the DESIGN.md entry a manifest row points to: the entry whose name bytes equal the UTF-8 bytes of `filePath`;
 * failing that, the single entry whose name ends with `-${styleId}/DESIGN.md`. Never matches by the style name alone.
 */
export function findManifestEntry(entries: ZipEntry[], filePath: string, styleId: string): ZipEntry | null {
  const want = new TextEncoder().encode(filePath);
  for (const e of entries) if (sameBytes(e.nameBytes, want)) return e;
  if (!styleId) return null;
  const suffix = `-${styleId}/DESIGN.md`;
  const hits = entries.filter((e) => e.name.endsWith(suffix));
  return hits.length === 1 ? hits[0] : null;
}

/** SHA-256 as lower-case hex. */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as unknown as BufferSource);
  const out = new Uint8Array(digest);
  let s = "";
  for (let i = 0; i < out.length; i++) s += out[i].toString(16).padStart(2, "0");
  return s;
}
