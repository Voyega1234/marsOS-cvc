/** Run: npx tsx src/lib/website-builder/tree/tokens.test.ts */
import test from "node:test";
import assert from "node:assert/strict";
import { globalsReference, isTokenId, kitItemId, kitRefForToken, parseTokenId } from "./tokens";

test("kitItemId reproduces the ids published in COMPONENT_SCHEMA T1 and §8", () => {
  assert.equal(kitItemId("color", "surface"), "7dd9cf2");
  assert.equal(kitItemId("type", "h1"), "08d8bd9");
  assert.equal(kitItemId("color", "background"), "04efd9a");
  assert.equal(kitItemId("color", "accentText"), "ed95316");
  assert.equal(kitItemId("color", "border"), "84800b3");
  assert.equal(kitItemId("type", "h3"), "5459653");
});

test("parseTokenId / isTokenId", () => {
  assert.deepEqual(parseTokenId("color.primary"), { kind: "color", role: "primary" });
  assert.deepEqual(parseTokenId("space.section"), { kind: "space", role: "section" });
  assert.equal(isTokenId("colour.primary"), false);
  assert.equal(isTokenId("color."), false);
  assert.equal(isTokenId("color.a b"), false);
  assert.equal(isTokenId(42), false);
});

test("globalsReference matches the §8 compiled JSON", () => {
  assert.equal(globalsReference("color.primary"), "globals/colors?id=primary");
  assert.equal(globalsReference("color.accentText"), "globals/colors?id=ed95316");
  assert.equal(globalsReference("type.h1"), "globals/typography?id=08d8bd9");
  assert.equal(globalsReference("type.lead"), "globals/typography?id=secondary");
  assert.equal(globalsReference("type.body"), "globals/typography?id=text");
  assert.equal(globalsReference("type.button"), "globals/typography?id=accent");
});

test("spacing tokens have no kit item (T5)", () => {
  assert.equal(kitRefForToken("space.section"), null);
  assert.equal(globalsReference("space.card"), null);
});
