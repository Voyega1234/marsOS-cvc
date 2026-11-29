/** Run: npx tsx --test src/lib/website-builder/profile-import/ooxml-text.test.ts */
import test from "node:test";
import assert from "node:assert/strict";
import { extractFile, decodeEntities } from "./ooxml-text";
import { buildDocx, buildPptx, buildXlsx, buildZip, docxXml } from "./test-zip";
import { WbError } from "../util";

const enc = (s: string) => new TextEncoder().encode(s);

async function rejects(p: Promise<unknown>, status: number, messagePart?: string): Promise<void> {
  await assert.rejects(p, (e: unknown) => {
    assert.ok(e instanceof WbError, `expected WbError, got ${String(e)}`);
    assert.equal(e.status, status);
    if (messagePart) assert.ok(e.message.includes(messagePart), e.message);
    return true;
  });
}

test("docx: paragraphs, Thai text and headings", async () => {
  const bytes = buildDocx([
    { text: "เกี่ยวกับเรา", style: "Heading1" },
    { text: "เราขายกาแฟ & ชา" },
    { text: "บริการ", style: "Title" },
    { text: "ส่งฟรี" },
  ]);
  const ex = await extractFile(bytes, "profile.docx");
  assert.equal(ex.kind, "docx");
  assert.equal(ex.label, "profile.docx");
  assert.equal(ex.url, null);
  assert.equal(ex.text, "เกี่ยวกับเรา\nเราขายกาแฟ & ชา\nบริการ\nส่งฟรี");
  assert.deepEqual(ex.headings, ["เกี่ยวกับเรา", "บริการ"]);
  assert.equal(ex.units, 4);
  assert.equal(ex.truncated, false);
});

test("type comes from the bytes, not the file name", async () => {
  const ex = await extractFile(buildDocx([{ text: "hello" }]), "../../evil/report.csv");
  assert.equal(ex.kind, "docx");
  assert.equal(ex.label, "report.csv");
  const csv = await extractFile(enc("a,b\n1,2\n"), "photo.docx");
  assert.equal(csv.kind, "csv");
});

test("pptx: slides in numeric order separated by a blank line", async () => {
  const slides = Array.from({ length: 11 }, (_, i) => [`Slide ${i + 1}`, `บริการที่ ${i + 1}`]);
  const ex = await extractFile(buildPptx(slides), "deck.pptx");
  assert.equal(ex.kind, "pptx");
  const parts = ex.text.split("\n\n");
  assert.equal(parts.length, 11);
  assert.equal(parts[1], "Slide 2\nบริการที่ 2");
  assert.equal(parts[9], "Slide 10\nบริการที่ 10"); // slide10 sorts after slide9, not after slide1
  assert.equal(ex.units, 11);
  assert.equal(ex.headings[0], "Slide 1");
});

test("xlsx: shared strings, table and cached formula value only", async () => {
  const bytes = buildXlsx([
    ["field", "value"],
    ["บริการ", "ทำเว็บ; ทำ SEO"],
    ["about", { f: 'HYPERLINK("http://evil.example","click")', v: "cached text" }],
  ]);
  const ex = await extractFile(bytes, "x.xlsx");
  assert.equal(ex.kind, "xlsx");
  assert.deepEqual(ex.table, [
    ["field", "value"],
    ["บริการ", "ทำเว็บ; ทำ SEO"],
    ["about", "cached text"],
  ]);
  assert.ok(ex.text.includes("cached text"));
  assert.ok(!/HYPERLINK|evil\.example/.test(ex.text));
});

test("csv: Thai text, quotes, BOM, formula cell dropped", async () => {
  const csv = '﻿field,value\nบริการ,"ทำเว็บ, ทำ ""SEO"""\nlink,"=HYPERLINK(""http://evil.example"",""x"")"\nplus,+66(2) 123\n';
  const ex = await extractFile(enc(csv), "data.csv");
  assert.equal(ex.kind, "csv");
  assert.deepEqual(ex.table, [
    ["field", "value"],
    ["บริการ", 'ทำเว็บ, ทำ "SEO"'],
    ["link", ""],
    ["plus", "+66(2) 123"],
  ]);
  assert.ok(!ex.text.includes("HYPERLINK"));
});

test("csv: caps rows and columns", async () => {
  const row = Array.from({ length: 40 }, (_, i) => `c${i}`).join(",");
  const csv = Array.from({ length: 2100 }, () => row).join("\n");
  const ex = await extractFile(enc(csv), "big.csv");
  assert.equal(ex.table?.length, 2000);
  assert.equal(ex.table?.[0].length, 30);
  assert.equal(ex.truncated, true);
});

test("text is capped at 40,000 chars", async () => {
  const para = "ก".repeat(1000);
  const ex = await extractFile(buildDocx(Array.from({ length: 60 }, () => ({ text: para }))), "long.docx");
  assert.ok(ex.text.length <= 40_000);
  assert.equal(ex.truncated, true);
});

test("hostile: zip bomb (declared small, inflates large) is rejected", async () => {
  const bomb = Buffer.alloc(9_000_000, 0x61); // 9 MB of "a" deflates to a few KB
  const bytes = buildZip([{ name: "word/document.xml", data: bomb, declaredSize: 100 }]);
  assert.ok(bytes.length < 100_000);
  await rejects(extractFile(bytes, "bomb.docx"), 422);
});

test("hostile: declared size over the per-entry cap is rejected", async () => {
  const bytes = buildZip([{ name: "word/document.xml", data: "<w:document/>", declaredSize: 9_000_000 }]);
  await rejects(extractFile(bytes, "a.docx"), 422);
});

test("hostile: declared sizes summing over 25 MB are rejected before any inflating", async () => {
  const slide = Buffer.alloc(500_000, 0x20); // honest size, tiny when deflated
  const entries = [{ name: "ppt/presentation.xml", data: "<p/>" }];
  for (let i = 1; i <= 60; i++) entries.push({ name: `ppt/slides/slide${i}.xml`, data: slide as unknown as string });
  await rejects(extractFile(buildZip(entries), "many.pptx"), 422);
});

test("hostile: 1,001 entries are rejected", async () => {
  const entries = [{ name: "word/document.xml", data: docxXml([{ text: "x" }]) }];
  for (let i = 0; i < 1000; i++) entries.push({ name: `junk/${i}.txt`, data: "x" });
  assert.equal(entries.length, 1001);
  await rejects(extractFile(buildZip(entries), "many.docx"), 422);
  // 1,000 exactly is fine
  assert.equal((await extractFile(buildZip(entries.slice(0, 1000)), "ok.docx")).kind, "docx");
});

test("hostile: DOCTYPE and ENTITY are rejected", async () => {
  const xml = `<?xml version="1.0"?><!DOCTYPE w [<!ENTITY a "aaaa">]><w:document><w:body><w:p><w:r><w:t>&a;</w:t></w:r></w:p></w:body></w:document>`;
  await rejects(extractFile(buildDocx([], xml), "x.docx"), 422, "ไม่รองรับ");
  const lower = `<!doctype x><w:document/>`;
  await rejects(extractFile(buildDocx([], lower), "x.docx"), 422);
  const ent = `<w:document><!entity a "b"></w:document>`;
  await rejects(extractFile(buildDocx([], ent), "x.docx"), 422);
});

test("hostile: huge or invalid numeric entities stay literal", async () => {
  assert.equal(decodeEntities("&#99999999;"), "&#99999999;");
  assert.equal(decodeEntities("&#xD800;"), "&#xD800;");
  assert.equal(decodeEntities("&#0;"), "&#0;");
  assert.equal(decodeEntities("&#x110000;"), "&#x110000;");
  assert.equal(decodeEntities("&#3585;&amp;&lt;&unknown;"), "ก&<&unknown;");
  assert.equal(decodeEntities("&amp;lt;"), "&lt;");
  const ex = await extractFile(buildDocx([{ text: "x" }], docxXml([{ text: "a" }]).replace(">a<", ">a&#99999999;b<")), "x.docx");
  assert.equal(ex.text, "a&#99999999;b");
});

test("hostile: binary garbage and unknown zips are 415", async () => {
  await rejects(extractFile(new Uint8Array([0xff, 0xfe, 0x00, 0x01, 0x02, 0x80, 0x81]), "a.docx"), 415);
  await rejects(extractFile(enc("abc\u0000def"), "a.csv"), 415);
  await rejects(extractFile(buildZip([{ name: "readme.txt", data: "hi" }]), "a.docx"), 415);
  await rejects(extractFile(new Uint8Array(0), "a.csv"), 400);
});

test("hostile: pathological XML scans in linear time", async () => {
  const xml = `<w:document>${"<w:t ".repeat(400_000)}</w:document>`;
  const t0 = Date.now();
  const ex = await extractFile(buildDocx([], xml), "x.docx");
  assert.equal(ex.text, "");
  assert.ok(Date.now() - t0 < 3000);
});
