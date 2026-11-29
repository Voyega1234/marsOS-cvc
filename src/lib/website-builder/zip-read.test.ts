/** Run: npx tsx src/lib/website-builder/zip-read.test.ts */
import test from "node:test";
import assert from "node:assert/strict";
import { deflateRawSync } from "node:zlib";
import { createHash } from "node:crypto";
import { findManifestEntry, parseCsv, readZipEntries, readZipEntry, sha256Hex } from "./zip-read";

interface TestEntry {
  name: string;
  data: Buffer;
  method?: number;
  flags?: number;
  /** Override the declared uncompressed size in both headers. */
  declaredSize?: number;
}

function crc32(buf: Buffer): number {
  let c = ~0;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return ~c >>> 0;
}

/** Builds a small ZIP in memory (no data descriptors). */
function buildZip(entries: TestEntry[], opts: { zip64Locator?: boolean; comment?: string } = {}): Uint8Array {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const method = e.method ?? 8;
    const name = Buffer.from(e.name, "utf8");
    const body = method === 8 ? deflateRawSync(e.data) : e.data;
    const usize = e.declaredSize ?? e.data.length;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(e.flags ?? 0, 6);
    lh.writeUInt16LE(method, 8);
    lh.writeUInt32LE(crc32(e.data), 14);
    lh.writeUInt32LE(body.length, 18);
    lh.writeUInt32LE(usize, 22);
    lh.writeUInt16LE(name.length, 26);
    parts.push(lh, name, body);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(e.flags ?? 0, 8);
    ch.writeUInt16LE(method, 10);
    ch.writeUInt32LE(crc32(e.data), 16);
    ch.writeUInt32LE(body.length, 20);
    ch.writeUInt32LE(usize, 24);
    ch.writeUInt16LE(name.length, 28);
    ch.writeUInt32LE(offset, 42);
    central.push(ch, name);
    offset += lh.length + name.length + body.length;
  }
  const cd = Buffer.concat(central);
  const comment = Buffer.from(opts.comment ?? "", "utf8");
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(comment.length, 20);
  const locator = Buffer.alloc(20);
  if (opts.zip64Locator) locator.writeUInt32LE(0x07064b50, 0);
  const out = Buffer.concat([...parts, cd, ...(opts.zip64Locator ? [locator] : []), eocd, comment]);
  return new Uint8Array(out);
}

const hello = Buffer.from("# Hello\nสวัสดี 🌟\n".repeat(50), "utf8");

test("readZipEntries + readZipEntry: stored and deflated entries, non-ASCII name", async () => {
  const zip = buildZip([
    { name: "docs/ร้านกาแฟ-abc123/DESIGN.md", data: hello, method: 8 },
    { name: "manifest.csv", data: Buffer.from("a,b\n1,2\n"), method: 0 },
  ], { comment: "a comment" });
  const entries = readZipEntries(zip);
  assert.equal(entries.length, 2);
  assert.equal(entries[0].name, "docs/ร้านกาแฟ-abc123/DESIGN.md");
  assert.equal(entries[0].method, 8);
  assert.equal(entries[1].method, 0);
  const a = await readZipEntry(zip, entries[0]);
  assert.deepEqual(Buffer.from(a), hello);
  const b = await readZipEntry(zip, entries[1]);
  assert.equal(Buffer.from(b).toString("utf8"), "a,b\n1,2\n");
});

test("readZipEntries: rejects zip64, encrypted, unsupported method, junk", () => {
  assert.throws(() => readZipEntries(buildZip([{ name: "a", data: hello }], { zip64Locator: true })), /ZIP64/);
  assert.throws(() => readZipEntries(buildZip([{ name: "a", data: hello, flags: 1 }])), /เข้ารหัส/);
  assert.throws(() => readZipEntries(buildZip([{ name: "a", data: hello, method: 12 }])), /method 12/);
  assert.throws(() => readZipEntries(new Uint8Array(10)), /ZIP/);
  assert.throws(() => readZipEntries(new Uint8Array(100)), /End of Central Directory/);
});

test("readZipEntry: zip-bomb guard before and after inflating", async () => {
  const big = Buffer.alloc(300_000, 0x61);
  const zip = buildZip([{ name: "big.txt", data: big }]);
  const [e] = readZipEntries(zip);
  // Declared size above the cap: refused before inflating.
  await assert.rejects(() => readZipEntry(zip, e, 1000), /ใหญ่เกินกำหนด/);
  // Header lies about the size (declares small, real is big): refused while inflating.
  const lying = buildZip([{ name: "big.txt", data: big, declaredSize: 10 }]);
  const [le] = readZipEntries(lying);
  await assert.rejects(() => readZipEntry(lying, le, 1000), /ใหญ่เกินกำหนดหลังคลาย/);
  // Header lies but stays under the cap: size mismatch.
  await assert.rejects(() => readZipEntry(lying, le, 1_000_000), /ขนาดหลังคลายไม่ตรง/);
  // The default cap is 2 MB.
  const huge = buildZip([{ name: "h", data: Buffer.alloc(3 * 1024 * 1024, 0x62) }]);
  await assert.rejects(() => readZipEntry(huge, readZipEntries(huge)[0]), /ใหญ่เกินกำหนด/);
});

test("readZipEntry: broken local header and truncated data", async () => {
  const zip = buildZip([{ name: "a.txt", data: hello }]);
  const [e] = readZipEntries(zip);
  const broken = zip.slice();
  broken[0] = 0;
  await assert.rejects(() => readZipEntry(broken, e), /local header/);
  await assert.rejects(() => readZipEntry(zip, { ...e, compressedSize: e.compressedSize + 100000 }), /เกินขอบเขต/);
});

test("findManifestEntry: exact bytes, then single style suffix, never by name alone", () => {
  const zip = buildZip([
    { name: "styles/Acme-s1/DESIGN.md", data: hello },
    { name: "styles/Acme-s2/DESIGN.md", data: hello },
    { name: "styles/ไทย-s3/DESIGN.md", data: hello },
    { name: "other/x-dup/DESIGN.md", data: hello },
    { name: "other2/y-dup/DESIGN.md", data: hello },
  ]);
  const entries = readZipEntries(zip);
  assert.equal(findManifestEntry(entries, "styles/Acme-s2/DESIGN.md", "zzz")?.name, "styles/Acme-s2/DESIGN.md");
  assert.equal(findManifestEntry(entries, "styles/ไทย-s3/DESIGN.md", "s3")?.name, "styles/ไทย-s3/DESIGN.md");
  // Path does not match: falls back to the unique suffix.
  assert.equal(findManifestEntry(entries, "wrong/path.md", "s1")?.name, "styles/Acme-s1/DESIGN.md");
  // Two entries end with -dup/DESIGN.md: ambiguous, no match.
  assert.equal(findManifestEntry(entries, "nope", "dup"), null);
  // The name alone never matches.
  assert.equal(findManifestEntry(entries, "Acme", "Acme"), null);
  assert.equal(findManifestEntry(entries, "nope", ""), null);
});

test("parseCsv: quotes, doubled quotes, commas and newlines inside quotes, BOM, CRLF", () => {
  const csv = '﻿name,style_id,note\r\n"Acme, Inc",a1,"say ""hi""\nsecond line"\r\nPlain,p2,\r\n\r\n"",,x';
  const rows = parseCsv(csv);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[0], { name: "Acme, Inc", style_id: "a1", note: 'say "hi"\nsecond line' });
  assert.deepEqual(rows[1], { name: "Plain", style_id: "p2", note: "" });
  assert.deepEqual(rows[2], { name: "", style_id: "", note: "x" });
  assert.deepEqual(parseCsv(""), []);
  assert.deepEqual(parseCsv("a,b\n"), []);
  assert.deepEqual(parseCsv("a,b\n1"), [{ a: "1", b: "" }]);
});

test("sha256Hex matches node:crypto", async () => {
  const bytes = new Uint8Array(Buffer.from("สวัสดี 🌟", "utf8"));
  assert.equal(await sha256Hex(bytes), createHash("sha256").update(bytes).digest("hex"));
  assert.equal(await sha256Hex(new Uint8Array(0)), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
});
