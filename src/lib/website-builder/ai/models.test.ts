/** Run: npx tsx --test src/lib/website-builder/ai/models.test.ts */
import assert from "node:assert/strict";
import { test } from "node:test";
import { BUILD_MODEL_DEFAULT, BUILD_MODEL_OPS, IMAGE_LIMITS, VISION_OPS, buildModel, checkImages, modelFor } from "./models";
import { OP } from "./types";

const PNG = "data:image/png;base64,AAAA";

function withEnv(value: string | undefined, fn: () => void): void {
  const prev = process.env.WB_AI_MODEL_BUILD;
  if (value === undefined) delete process.env.WB_AI_MODEL_BUILD;
  else process.env.WB_AI_MODEL_BUILD = value;
  try {
    fn();
  } finally {
    if (prev === undefined) delete process.env.WB_AI_MODEL_BUILD;
    else process.env.WB_AI_MODEL_BUILD = prev;
  }
}

test("modelFor: build ops get the build model, others the app default", () => {
  withEnv(undefined, () => {
    assert.equal(buildModel(), BUILD_MODEL_DEFAULT);
    assert.equal(modelFor(OP.critique), BUILD_MODEL_DEFAULT);
    assert.equal(modelFor(OP.chatEdit), BUILD_MODEL_DEFAULT);
    assert.equal(modelFor(OP.seoMeta), undefined);
    assert.equal(modelFor(OP.siteCopy), undefined);
  });
  assert.ok(BUILD_MODEL_OPS.has(OP.critique) && BUILD_MODEL_OPS.has(OP.chatEdit));
});

test("modelFor: WB_AI_MODEL_BUILD overrides, blank falls back", () => {
  withEnv("  vendor/custom-model ", () => {
    assert.equal(buildModel(), "vendor/custom-model");
    assert.equal(modelFor(OP.chatEdit), "vendor/custom-model");
    assert.equal(modelFor(OP.seoMeta), undefined);
  });
  withEnv("   ", () => assert.equal(buildModel(), BUILD_MODEL_DEFAULT));
});

test("checkImages: nothing to check", () => {
  assert.equal(checkImages(OP.seoMeta, undefined), null);
  assert.equal(checkImages(OP.seoMeta, []), null);
});

test("checkImages: wrong operation", () => {
  assert.ok(!VISION_OPS.has(OP.seoMeta));
  assert.match(checkImages(OP.seoMeta, [PNG]) ?? "", /not allowed/);
});

test("checkImages: count limit", () => {
  assert.equal(checkImages(OP.chatEdit, Array(IMAGE_LIMITS.count).fill(PNG)), null);
  assert.match(checkImages(OP.chatEdit, Array(IMAGE_LIMITS.count + 1).fill(PNG)) ?? "", /too many/);
});

test("checkImages: format", () => {
  for (const ok of ["png", "jpeg", "webp", "gif"]) assert.equal(checkImages(OP.chatEdit, [`data:image/${ok};base64,QUJD+/=`]), null);
  for (const bad of ["https://example.com/a.png", "data:image/svg+xml;base64,AAAA", "data:image/png;base64,", "data:image/png;base64,AA AA", "data:text/html;base64,AAAA"]) {
    assert.match(checkImages(OP.chatEdit, [bad]) ?? "", /image 1/, bad);
  }
});

test("checkImages: size limit", () => {
  const head = "data:image/png;base64,";
  assert.equal(checkImages(OP.chatEdit, [head + "A".repeat(IMAGE_LIMITS.dataUrlChars - head.length)]), null);
  assert.match(checkImages(OP.chatEdit, [head + "A".repeat(IMAGE_LIMITS.dataUrlChars)]) ?? "", /too large/);
});

test("site build ops: build model for all three, images only for plan and page build", () => {
  withEnv(undefined, () => {
    for (const op of [OP.sitePlan, OP.pageBuild, OP.pageRedesign]) assert.equal(modelFor(op), BUILD_MODEL_DEFAULT);
  });
  assert.equal(checkImages(OP.sitePlan, [PNG]), null);
  assert.equal(checkImages(OP.pageBuild, [PNG]), null);
  assert.match(checkImages(OP.pageRedesign, [PNG]) ?? "", /not allowed/);
});

test("profile fill: may send page-design images, within the shared limits", () => {
  assert.ok(VISION_OPS.has(OP.profileFill));
  assert.equal(checkImages(OP.profileFill, [PNG]), null);
  assert.equal(checkImages(OP.profileFill, Array(5).fill(PNG)), null);
  assert.match(checkImages(OP.companyAnalysis, [PNG]) ?? "", /not allowed/);
});

test("sample scan: may send page-design images, app default model", () => {
  assert.ok(VISION_OPS.has(OP.sampleScan));
  assert.equal(checkImages(OP.sampleScan, [PNG]), null);
  assert.equal(checkImages(OP.sampleScan, Array(5).fill(PNG)), null);
  withEnv(undefined, () => assert.equal(modelFor(OP.sampleScan), undefined));
});
