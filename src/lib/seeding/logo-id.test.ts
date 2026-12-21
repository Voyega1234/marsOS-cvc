import assert from "node:assert/strict";
import { test } from "node:test";
import { logoBytes, logoIdOf } from "./logo-id";
import { mergeSettings } from "./projects";

test("logoIdOf reads only a plain id", () => {
  assert.equal(logoIdOf({ logoId: "cl_1-a" }), "cl_1-a");
  for (const v of [null, [], {}, { logoId: "" }, { logoId: "../x" }, { logoId: 3 }]) assert.equal(logoIdOf(v), null);
});

test("logoBytes takes PNG, JPEG and WebP, never SVG, and keeps the size limit", () => {
  const b64 = Buffer.from("hello").toString("base64");
  for (const t of ["png", "jpeg", "webp"]) assert.equal(logoBytes(`data:image/${t};base64,${b64}`, 100)?.toString(), "hello");
  for (const v of [`data:image/svg+xml;base64,${b64}`, `data:text/html;base64,${b64}`, "https://example.com/a.png", "", null]) assert.equal(logoBytes(v, 100), null);
  assert.equal(logoBytes(`data:image/png;base64,${b64}`, 4), null);
});

test("mergeSettings keeps the logo when something else changes, and can remove it", () => {
  const stored = { links: [], logoId: "img1" };
  assert.equal(logoIdOf(mergeSettings(stored, { links: [] })), "img1");
  assert.equal(logoIdOf(mergeSettings(stored, { logoId: "img2" })), "img2");
  assert.ok(!("logoId" in mergeSettings(stored, { logoId: null })));
});
