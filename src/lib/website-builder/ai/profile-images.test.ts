/** Run: npx tsx --test src/lib/website-builder/ai/profile-images.test.ts */
import test from "node:test";
import assert from "node:assert/strict";
import { PROFILE_IMAGE_LIMITS, readProfileImages } from "./profile-images";

const PNG = "data:image/png;base64,AAAA";
const HEAD = "data:image/png;base64,";

test("readProfileImages: none, one and five images are accepted", () => {
  assert.deepEqual(readProfileImages(undefined), { ok: true, images: [] });
  assert.deepEqual(readProfileImages([]), { ok: true, images: [] });
  assert.deepEqual(readProfileImages([PNG, "data:image/webp;base64,QUJD", "data:image/jpeg;base64,QUJD"]), {
    ok: true,
    images: [PNG, "data:image/webp;base64,QUJD", "data:image/jpeg;base64,QUJD"],
  });
  assert.equal(readProfileImages(Array(5).fill(PNG)).ok, true);
});

test("readProfileImages: six images are refused", () => {
  assert.deepEqual(readProfileImages(Array(6).fill(PNG)), { ok: false, error: "รูปมากเกินไป แนบได้ไม่เกิน 5 ส่วน" });
});

test("readProfileImages: one image over 700,000 chars is refused, the limit itself is fine", () => {
  assert.equal(readProfileImages([HEAD + "A".repeat(PROFILE_IMAGE_LIMITS.dataUrlChars - HEAD.length)]).ok, true);
  assert.deepEqual(readProfileImages([HEAD + "A".repeat(PROFILE_IMAGE_LIMITS.dataUrlChars)]), { ok: false, error: "รูปใหญ่เกินไป" });
});

test("readProfileImages: total over 3,000,000 chars is refused", () => {
  const big = HEAD + "A".repeat(PROFILE_IMAGE_LIMITS.dataUrlChars - HEAD.length);
  assert.equal(readProfileImages([big, big, big, big]).ok, true); // 2,800,000
  assert.deepEqual(readProfileImages([big, big, big, big, big]), { ok: false, error: "รูปใหญ่เกินไป" }); // 3,500,000
});

test("readProfileImages: non-images are refused (text, gif, svg, not an array, not a string)", () => {
  for (const bad of [["hello"], ["data:image/gif;base64,AAAA"], ["data:image/svg+xml;base64,AAAA"], ["data:image/png;base64,AA AA"], [42], "data:image/png;base64,AAAA", {}]) {
    assert.deepEqual(readProfileImages(bad), { ok: false, error: "รองรับเฉพาะ PNG JPG WEBP" });
  }
});
