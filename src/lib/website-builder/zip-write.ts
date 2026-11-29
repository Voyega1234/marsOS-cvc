/**
 * Minimal, dependency-free ZIP writer. Pure: runs in Node and in the browser.
 *
 * Store method only (no compression), CRC-32, UTF-8 file-name flag, fixed timestamp (1980-01-01 00:00) and paths
 * sorted by their UTF-8 bytes, so the same input always gives byte-for-byte the same archive. No zip64: an archive
 * over 4 GB or 65535 entries is refused. Paths are validated as if they came from an untrusted source: absolute
 * paths, "..", backslashes, empty or "." segments, control characters, drive letters and duplicates are rejected.
 */

export interface ZipWriteFile {
  path: string;
  bytes: Uint8Array;
}

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;
/** 1980-01-01 in MS-DOS date format ((year-1980)<<9 | month<<5 | day); the time is 00:00:00. */
const DOS_DATE = (0 << 9) | (1 << 5) | 1;
const DOS_TIME = 0;
const FLAG_UTF8 = 0x0800;
const VERSION_MADE_BY = (3 << 8) | 20; // Unix host, spec 2.0
const VERSION_NEEDED = 20;
const EXTERNAL_ATTR = (0o100644 << 16) >>> 0; // regular file, rw-r--r--

let crcTable: Uint32Array | null = null;

function table(): Uint32Array {
  if (crcTable) return crcTable;
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
    t[n] = c >>> 0;
  }
  crcTable = t;
  return t;
}

export function crc32(bytes: Uint8Array): number {
  const t = table();
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = (t[(c ^ bytes[i]) & 0xff] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Throws a plain Error when the path is not a safe relative archive path. */
export function assertSafeZipPath(path: string): void {
  if (typeof path !== "string" || path.length === 0) throw new Error("zip path is empty");
  if (path.indexOf("\\") >= 0) throw new Error(`zip path must not contain a backslash: ${path}`);
  if (path.charAt(0) === "/") throw new Error(`zip path must not be absolute: ${path}`);
  if (/^[A-Za-z]:/.test(path)) throw new Error(`zip path must not start with a drive letter: ${path}`);
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(path)) throw new Error(`zip path must not contain control characters: ${JSON.stringify(path)}`);
  const parts = path.split("/");
  for (let i = 0; i < parts.length; i++) {
    const seg = parts[i] as string;
    if (seg === "..") throw new Error(`zip path must not contain "..": ${path}`);
    if (seg === ".") throw new Error(`zip path must not contain a "." segment: ${path}`);
    if (seg === "") throw new Error(`zip path must not have an empty segment or a trailing slash: ${path}`);
  }
}

function compareBytes(a: Uint8Array, b: Uint8Array): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const d = (a[i] as number) - (b[i] as number);
    if (d !== 0) return d;
  }
  return a.length - b.length;
}

export function writeZip(files: ZipWriteFile[]): Uint8Array {
  const enc = new TextEncoder();
  const seen: Record<string, true> = Object.create(null);
  const items: { path: string; name: Uint8Array; bytes: Uint8Array }[] = [];
  for (const f of files) {
    assertSafeZipPath(f.path);
    if (seen[f.path]) throw new Error(`duplicate zip path: ${f.path}`);
    seen[f.path] = true;
    if (!(f.bytes instanceof Uint8Array)) throw new Error(`zip entry ${f.path}: bytes must be a Uint8Array`);
    const name = enc.encode(f.path);
    if (name.length > 0xffff) throw new Error(`zip path too long: ${f.path}`);
    items.push({ path: f.path, name, bytes: f.bytes });
  }
  if (items.length > 0xfffe) throw new Error("too many zip entries (zip64 is not supported)");
  items.sort((a, b) => compareBytes(a.name, b.name));

  let total = 22;
  for (const it of items) total += 30 + it.name.length + it.bytes.length + 46 + it.name.length;
  if (total >= 0xffffffff) throw new Error("zip archive too large (zip64 is not supported)");

  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  let p = 0;
  const offsets: number[] = [];
  const crcs: number[] = [];
  for (const it of items) {
    const crc = crc32(it.bytes);
    offsets.push(p);
    crcs.push(crc);
    dv.setUint32(p, SIG_LOCAL, true);
    dv.setUint16(p + 4, VERSION_NEEDED, true);
    dv.setUint16(p + 6, FLAG_UTF8, true);
    dv.setUint16(p + 8, 0, true); // stored
    dv.setUint16(p + 10, DOS_TIME, true);
    dv.setUint16(p + 12, DOS_DATE, true);
    dv.setUint32(p + 14, crc, true);
    dv.setUint32(p + 18, it.bytes.length, true);
    dv.setUint32(p + 22, it.bytes.length, true);
    dv.setUint16(p + 26, it.name.length, true);
    dv.setUint16(p + 28, 0, true);
    out.set(it.name, p + 30);
    out.set(it.bytes, p + 30 + it.name.length);
    p += 30 + it.name.length + it.bytes.length;
  }
  const cdStart = p;
  items.forEach((it, i) => {
    dv.setUint32(p, SIG_CENTRAL, true);
    dv.setUint16(p + 4, VERSION_MADE_BY, true);
    dv.setUint16(p + 6, VERSION_NEEDED, true);
    dv.setUint16(p + 8, FLAG_UTF8, true);
    dv.setUint16(p + 10, 0, true);
    dv.setUint16(p + 12, DOS_TIME, true);
    dv.setUint16(p + 14, DOS_DATE, true);
    dv.setUint32(p + 16, crcs[i] as number, true);
    dv.setUint32(p + 20, it.bytes.length, true);
    dv.setUint32(p + 24, it.bytes.length, true);
    dv.setUint16(p + 28, it.name.length, true);
    dv.setUint16(p + 30, 0, true); // extra
    dv.setUint16(p + 32, 0, true); // comment
    dv.setUint16(p + 34, 0, true); // disk number
    dv.setUint16(p + 36, 0, true); // internal attributes
    dv.setUint32(p + 38, EXTERNAL_ATTR, true);
    dv.setUint32(p + 42, offsets[i] as number, true);
    out.set(it.name, p + 46);
    p += 46 + it.name.length;
  });
  const cdSize = p - cdStart;
  dv.setUint32(p, SIG_EOCD, true);
  dv.setUint16(p + 4, 0, true);
  dv.setUint16(p + 6, 0, true);
  dv.setUint16(p + 8, items.length, true);
  dv.setUint16(p + 10, items.length, true);
  dv.setUint32(p + 12, cdSize, true);
  dv.setUint32(p + 16, cdStart, true);
  dv.setUint16(p + 20, 0, true);
  return out;
}
