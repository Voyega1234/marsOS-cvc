import test from "node:test";
import assert from "node:assert/strict";
import { ASSET_ALT_MAX, cleanAssetAlt } from "./assets-server";

test("cleanAssetAlt: empty input gives null", () => {
  assert.equal(cleanAssetAlt(null), null);
  assert.equal(cleanAssetAlt(undefined), null);
  assert.equal(cleanAssetAlt("   "), null);
  assert.equal(cleanAssetAlt("\n\t\u0000"), null);
});

test("cleanAssetAlt: control characters and newlines collapse to single spaces", () => {
  assert.equal(cleanAssetAlt("a\nb\r\n\tc\u0000\u007fd   e"), "a b c d e");
  assert.equal(cleanAssetAlt("  hello  "), "hello");
});

test("cleanAssetAlt: long text is capped", () => {
  assert.equal(ASSET_ALT_MAX, 200);
  assert.equal(cleanAssetAlt("x".repeat(500))?.length, 200);
});
