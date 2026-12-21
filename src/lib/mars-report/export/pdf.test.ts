import assert from "node:assert/strict";
import { PAGE_H, PAGE_W, buildPdf, layoutPages, type PdfPicture } from "./pdf";

const pic = (width: number, height: number): PdfPicture => ({ jpeg: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), pixelWidth: width * 2, pixelHeight: height * 2, width, height });

// every picture stays inside its page
const pages = layoutPages([pic(1100, 600), pic(1100, 1080)], [pic(1100, 40)]);
for (const page of pages) for (const p of page) assert.ok(p.x >= 0 && p.y >= 0 && p.x + p.w <= PAGE_W + 0.01 && p.y + p.h <= PAGE_H + 0.01);
assert.equal(pages.length, 3); // no room under a full page: notes go on their own
assert.equal(layoutPages([pic(1100, 600)], [pic(1100, 40)]).length, 1);

// a short slide sits in the middle, alone or together with its notes
const [[short]] = layoutPages([pic(1100, 300)]);
assert.ok(Math.abs(short.y - (PAGE_H - short.y - short.h)) < 0.01);
const [[slide, note]] = layoutPages([pic(1100, 300)], [pic(1100, 40)]);
assert.ok(Math.abs(note.y - slide.y - slide.h) < 0.01 && Math.abs(slide.y - (PAGE_H - note.y - note.h)) < 0.01);

const bytes = buildPdf(pages, "รายงาน (ทดสอบ)");
const text = Buffer.from(bytes).toString("latin1");
assert.ok(text.startsWith("%PDF-1.4") && text.endsWith("%%EOF\n"));
assert.match(text, /\/Count 3 /);
assert.match(text, /\/Title <FEFF0E23/);
// the table of offsets points at the objects
const start = Number(/startxref\n(\d+)/.exec(text)![1]);
assert.equal(text.slice(start, start + 4), "xref");
const rows = text.slice(start).split("\n").slice(3).filter((l) => / 00000 n/.test(l));
rows.forEach((l, i) => assert.ok(text.slice(Number(l.slice(0, 10))).startsWith(`${i + 1} 0 obj`), `object ${i + 1}`));
console.log("mars-report pdf: ok");
