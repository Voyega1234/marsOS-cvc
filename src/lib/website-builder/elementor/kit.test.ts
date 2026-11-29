/** Run: npx tsx src/lib/website-builder/elementor/kit.test.ts */
import test from "node:test";
import assert from "node:assert/strict";
import { kitItemId } from "../tree/tokens";
import { EXAMPLE_CAPS, EXAMPLE_DESIGN_SYSTEM } from "./fixtures";
import { compileKit, kitIdsOf } from "./kit";

const delta = compileKit(EXAMPLE_DESIGN_SYSTEM, null, EXAMPLE_CAPS);
const list = (key: string): Record<string, unknown>[] => {
  const v = delta.settings[key];
  assert.ok(Array.isArray(v), key);
  return v as Record<string, unknown>[];
};

test("kit delta carries the kit id and sorted keys", () => {
  assert.equal(delta.kitId, 7);
  const keys = Object.keys(delta.settings);
  assert.deepEqual(keys, [...keys].sort());
});

test("system colours fill primary, secondary, text, accent", () => {
  assert.deepEqual(list("system_colors"), [
    { _id: "primary", color: "#1B2B3A" },
    { _id: "secondary", color: "#6B7785" },
    { _id: "text", color: "#3B4652" },
    { _id: "accent", color: "#E4572E" },
  ]);
});

test("custom colours use kitItemId and the MarsOS title", () => {
  const custom = list("custom_colors");
  const byId = Object.fromEntries(custom.map((c) => [String(c._id), c]));
  assert.equal(kitItemId("color", "surface"), "7dd9cf2");
  assert.deepEqual(byId["7dd9cf2"], { _id: "7dd9cf2", title: "MarsOS · surface", color: "#F6F4EF" });
  assert.deepEqual(byId["84800b3"], { _id: "84800b3", title: "MarsOS · border", color: "#E2DED6" });
  assert.ok(byId["04efd9a"] && byId["ed95316"]);
  assert.equal(custom.length, 5); // surface, border, background, accentText, muted
  for (const sys of ["primary", "text", "accent"]) assert.ok(!custom.some((c) => String(c.title).endsWith(sys)));
});

test("typography: system items and custom items with unlinked groups", () => {
  const sys = list("system_typography");
  assert.deepEqual(sys.map((s) => s._id), ["primary", "secondary", "text", "accent"]);
  const primary = sys[0];
  assert.equal(primary?.typography_typography, "custom");
  assert.equal(primary?.typography_font_family, "Kanit");
  assert.equal(primary?.typography_font_weight, "700");
  assert.deepEqual(primary?.typography_font_size, { unit: "px", size: 56, sizes: [] });
  assert.deepEqual(primary?.typography_font_size_tablet, { unit: "px", size: 44, sizes: [] });
  assert.deepEqual(primary?.typography_font_size_mobile, { unit: "px", size: 34, sizes: [] });
  const custom = list("custom_typography");
  assert.equal(kitItemId("type", "h1"), "08d8bd9");
  assert.deepEqual(custom.map((c) => c._id).sort(), [kitItemId("type", "h1"), kitItemId("type", "h3")].sort());
  assert.deepEqual(custom.map((c) => c.title).sort(), ["MarsOS · h1", "MarsOS · h3"]);
  const ids = kitIdsOf(delta);
  assert.ok(ids.colors.has("7dd9cf2") && ids.colors.has("primary"));
  assert.ok(ids.typography.has("5459653") && ids.typography.has("text"));
});

test("container width default, body background, no client items or viewport keys", () => {
  assert.deepEqual(delta.settings.container_width, { unit: "px", size: 1200, sizes: [] });
  assert.equal(delta.settings.body_background_color, "#FFFFFF");
  assert.equal(delta.settings.space_between_widgets, undefined);
  const text = JSON.stringify(delta.settings);
  assert.ok(!text.includes("viewport_") && !text.includes("active_breakpoints"));
  const withGap = compileKit({ ...EXAMPLE_DESIGN_SYSTEM, contentWidth: 1140, defaultGap: 20 }, null, EXAMPLE_CAPS);
  assert.deepEqual(withGap.settings.container_width, { unit: "px", size: 1140, sizes: [] });
  assert.deepEqual(withGap.settings.space_between_widgets, { column: "20", isLinked: true, row: "20", unit: "px" });
});

test("compileKit is deterministic and ignores Hello settings in P0", () => {
  const a = JSON.stringify(compileKit(EXAMPLE_DESIGN_SYSTEM, null, EXAMPLE_CAPS));
  const b = JSON.stringify(compileKit(EXAMPLE_DESIGN_SYSTEM, { header: { logo: 1 } }, EXAMPLE_CAPS));
  assert.equal(a, b);
});
