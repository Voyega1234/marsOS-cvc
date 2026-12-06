/** Run: npx tsx --test src/lib/website-builder/ai/chat-images.test.ts */
import test from "node:test";
import assert from "node:assert/strict";
import { CHAT_IMAGE_LIMITS, readChatEditImages } from "./chat-images";

const PNG = "data:image/png;base64,AAAA";
const refused = (v: unknown, re: RegExp) =>
  assert.throws(() => readChatEditImages(v), (e: unknown) => (e as { status?: number }).status === 400 && re.test((e as Error).message));

test("readChatEditImages: none, one and two images are accepted", () => {
  assert.deepEqual(readChatEditImages(undefined), []);
  assert.deepEqual(readChatEditImages([]), []);
  assert.deepEqual(readChatEditImages([PNG, "data:image/webp;base64,QUJD"]), [PNG, "data:image/webp;base64,QUJD"]);
  assert.deepEqual(readChatEditImages(["data:image/jpeg;base64,QUJD"]).length, 1);
});

test("readChatEditImages: 3 images are refused", () => {
  refused([PNG, PNG, PNG], /สูงสุด 2 รูป/);
});

test("readChatEditImages: an oversized image is refused, the limit itself is fine", () => {
  const head = "data:image/png;base64,";
  assert.equal(readChatEditImages([head + "A".repeat(CHAT_IMAGE_LIMITS.dataUrlChars - head.length)]).length, 1);
  refused([head + "A".repeat(CHAT_IMAGE_LIMITS.dataUrlChars)], /ใหญ่เกินไป/);
});

test("readChatEditImages: non-images are refused (text, gif, svg, not an array, not a string)", () => {
  for (const bad of [["hello"], ["data:image/gif;base64,AAAA"], ["data:image/svg+xml;base64,AAAA"], ["data:image/png;base64,AA AA"], [42], "data:image/png;base64,AAAA", {}]) {
    refused(bad, /ไม่ใช่ไฟล์รูป/);
  }
});
