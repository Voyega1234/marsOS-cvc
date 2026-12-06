import test from "node:test";
import assert from "node:assert/strict";
import { checkScreenshotImages, cleanSourceName, sourceKindForFile } from "./upload-logic";
import { SCREENSHOT_LIMITS, SOURCE_LIMITS } from "./types";

test("sourceKindForFile", () => {
  assert.equal(sourceKindForFile("a.JSON"), "figma");
  for (const n of ["a.docx", "B.XLSX", "c.pptx", "d.csv", "e.txt", "f.MD"]) assert.equal(sourceKindForFile(n), "doc");
  for (const n of ["a.pdf", "docx", "a.doc", "", "a.png"]) assert.equal(sourceKindForFile(n), null);
});

const img = (n = 10) => "data:image/png;base64," + "A".repeat(n);

test("checkScreenshotImages accepts good input", () => {
  const r = checkScreenshotImages([img(), "data:image/jpeg;base64,QUJD", "data:image/webp;base64,QUJD=="]);
  assert.equal(r.ok, true);
});

test("checkScreenshotImages rejects bad input", () => {
  assert.equal(checkScreenshotImages("x").ok, false);
  assert.equal(checkScreenshotImages([]).ok, false);
  assert.equal(checkScreenshotImages(Array(SOURCE_LIMITS.screenshotSlices + 1).fill(img())).ok, false);
  assert.equal(checkScreenshotImages([5]).ok, false);
  assert.equal(checkScreenshotImages(["data:image/gif;base64,AAAA"]).ok, false);
  assert.equal(checkScreenshotImages(["data:image/png;base64,AA AA"]).ok, false);
  const big = checkScreenshotImages([img(SCREENSHOT_LIMITS.sliceChars)]);
  assert.equal(big.ok, false);
  const sliceOk = Math.floor(SCREENSHOT_LIMITS.totalChars / 3);
  const total = checkScreenshotImages([img(sliceOk), img(sliceOk), img(sliceOk), img(sliceOk)].slice(0, 4));
  assert.equal(total.ok, false);
  const r = checkScreenshotImages([1]);
  if (!r.ok) assert.ok(r.problem.length > 0);
});

test("cleanSourceName", () => {
  assert.equal(cleanSourceName("  a/b\\c<d>.docx "), "abcd.docx");
  assert.equal(cleanSourceName("x".repeat(300)).length, 120);
  assert.equal(cleanSourceName(""), "ไฟล์");
  assert.equal(cleanSourceName(5), "ไฟล์");
  assert.equal(cleanSourceName("a\u0000b\n"), "ab");
});
