/** Run: npx tsx --test src/components/website-builder/ai/image-attach-logic.test.ts */
import test from "node:test";
import assert from "node:assert/strict";
import { MAX_BASE64_CHARS, MAX_EDGE_PX, MAX_FILE_BYTES, canAddImage, checkAttachFile, pickQuality, planResize } from "./image-attach-logic";

test("checkAttachFile: png, jpeg, webp pass; others and big files are refused with Thai text", () => {
  for (const type of ["image/png", "image/jpeg", "image/webp"]) assert.equal(checkAttachFile({ name: "a", type, size: 1000 }), null);
  assert.match(checkAttachFile({ name: "a.gif", type: "image/gif", size: 10 }) ?? "", /PNG/);
  assert.match(checkAttachFile({ name: "a.pdf", type: "application/pdf", size: 10 }) ?? "", /PNG/);
  assert.equal(checkAttachFile({ name: "a", type: "image/png", size: MAX_FILE_BYTES }), null);
  assert.match(checkAttachFile({ name: "a", type: "image/png", size: MAX_FILE_BYTES + 1 }) ?? "", /12 MB/);
  assert.notEqual(checkAttachFile({ name: "a", type: "image/png", size: 0 }), null);
});

test("planResize: shrinks the long edge to 1600, keeps the ratio, never enlarges", () => {
  assert.deepEqual(planResize(800, 600), { width: 800, height: 600 });
  assert.deepEqual(planResize(1600, 900), { width: 1600, height: 900 });
  assert.deepEqual(planResize(3200, 1800), { width: 1600, height: 900 });
  assert.deepEqual(planResize(1000, 4000), { width: 400, height: MAX_EDGE_PX });
  assert.deepEqual(planResize(0, 0), { width: 1, height: 1 });
});

test("pickQuality: first result under the limit, null when none fits", () => {
  const seen: number[] = [];
  const out = pickQuality((q) => { seen.push(q); return "x".repeat(Math.round(q * 100)); }, 70);
  assert.equal(out?.length, 65);
  assert.deepEqual(seen, [0.85, 0.75, 0.65]);
  assert.equal(pickQuality(() => "x".repeat(MAX_BASE64_CHARS + 1)), null);
  assert.equal(pickQuality(() => "x".repeat(MAX_BASE64_CHARS))?.length, MAX_BASE64_CHARS);
});

test("canAddImage: at most 2", () => {
  assert.equal(canAddImage(0), true);
  assert.equal(canAddImage(1), true);
  assert.equal(canAddImage(2), false);
});
