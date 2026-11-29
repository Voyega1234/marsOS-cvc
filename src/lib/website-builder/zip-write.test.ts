/** Run: npx tsx src/lib/website-builder/zip-write.test.ts */
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, writeZip } from "./zip-write";
import { readZipEntries, readZipEntry } from "./zip-read";

const enc = new TextEncoder();
const f = (path: string, text: string) => ({ path, bytes: enc.encode(text) });

test("crc32 matches the known check value", () => {
  assert.equal(crc32(enc.encode("123456789")), 0xcbf43926);
  assert.equal(crc32(new Uint8Array(0)), 0);
});

test("round trip through zip-read: names (incl. Thai), bytes, empty file, binary", async () => {
  const binary = new Uint8Array(1000);
  for (let i = 0; i < binary.length; i++) binary[i] = (i * 7) & 0xff;
  const zip = writeZip([
    f("folder/b.txt", "second"),
    f("a.txt", "first"),
    { path: "empty.bin", bytes: new Uint8Array(0) },
    { path: "bin/data.bin", bytes: binary },
    f("ไทย/ทดสอบ.txt", "สวัสดี"),
  ]);
  const entries = readZipEntries(zip);
  assert.deepEqual(entries.map((e) => e.name), ["a.txt", "bin/data.bin", "empty.bin", "folder/b.txt", "ไทย/ทดสอบ.txt"]);
  assert.ok(entries.every((e) => e.method === 0 && e.compressedSize === e.uncompressedSize));
  const byName = (n: string) => entries.find((e) => e.name === n) as (typeof entries)[number];
  assert.equal(new TextDecoder().decode(await readZipEntry(zip, byName("a.txt"))), "first");
  assert.equal(new TextDecoder().decode(await readZipEntry(zip, byName("ไทย/ทดสอบ.txt"))), "สวัสดี");
  assert.equal((await readZipEntry(zip, byName("empty.bin"))).length, 0);
  assert.deepEqual(Array.from(await readZipEntry(zip, byName("bin/data.bin"))), Array.from(binary));
});

test("deterministic: input order does not matter, repeated writes are byte-identical", () => {
  const a = writeZip([f("z.txt", "1"), f("a/b.txt", "2"), f("m.txt", "3")]);
  const b = writeZip([f("m.txt", "3"), f("z.txt", "1"), f("a/b.txt", "2")]);
  const c = writeZip([f("m.txt", "3"), f("z.txt", "1"), f("a/b.txt", "2")]);
  assert.deepEqual(Array.from(a), Array.from(b));
  assert.deepEqual(Array.from(b), Array.from(c));
  // fixed DOS date 1980-01-01, time 00:00, in the first local header
  const dv = new DataView(a.buffer, a.byteOffset, a.byteLength);
  assert.equal(dv.getUint16(10, true), 0);
  assert.equal(dv.getUint16(12, true), 33);
  assert.equal(dv.getUint16(6, true) & 0x0800, 0x0800);
});

test("rejects absolute paths, .., backslashes, bad segments and duplicates", () => {
  const bad = ["/abs.txt", "../x.txt", "a/../x.txt", "a\\b.txt", "", "a//b.txt", "dir/", "./x.txt", "C:/x.txt", "a\u0000b"];
  for (const p of bad) assert.throws(() => writeZip([f(p, "x")]), /zip path/, JSON.stringify(p));
  assert.throws(() => writeZip([f("a.txt", "1"), f("a.txt", "2")]), /duplicate zip path/);
  assert.throws(() => writeZip([{ path: "a.txt", bytes: "text" as unknown as Uint8Array }]), /Uint8Array/);
});

test("an empty archive is valid", () => {
  const zip = writeZip([]);
  assert.equal(zip.length, 22);
  assert.deepEqual(readZipEntries(zip), []);
});

test("the system unzip -t accepts a written archive", (t) => {
  const probe = spawnSync("unzip", ["-v"], { encoding: "utf8" });
  if (probe.error || probe.status === null) {
    t.skip("unzip is not installed");
    return;
  }
  const dir = mkdtempSync(join(tmpdir(), "wb-zip-write-"));
  try {
    const big = new Uint8Array(100_000);
    for (let i = 0; i < big.length; i++) big[i] = (i * 31 + 7) & 0xff;
    const zip = writeZip([f("pkg/readme.txt", "hello"), { path: "pkg/big.bin", bytes: big }, f("pkg/sub/ไทย.txt", "สวัสดี")]);
    const file = join(dir, "test.zip");
    writeFileSync(file, zip);
    const r = spawnSync("unzip", ["-t", file], { encoding: "utf8" });
    assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
    assert.match(r.stdout, /No errors detected/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
