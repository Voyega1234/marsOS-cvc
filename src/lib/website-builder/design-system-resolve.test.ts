/** Run: npx tsx src/lib/website-builder/design-system-resolve.test.ts */
import test from "node:test";
import assert from "node:assert/strict";
import { COLOR_TOKENS, SPACE_TOKENS, TYPE_TOKENS, contrastRatio, parseCssColor, resolveDesignSystem } from "./design-system-resolve";
import { parseDesignMd } from "./design-md";
import type { DesignTokens } from "./design-library-types";

const EMPTY: DesignTokens = {
  title: "", tagline: "", theme: null, overview: "", colors: [], fonts: [], typeScale: [], spacing: [], radius: [],
  density: "", sectionGap: "", elementGap: "", sections: [],
};

const HEX = /^#[0-9A-F]{6}([0-9A-F]{2})?$/;

function assertComplete(ds: ReturnType<typeof resolveDesignSystem>): void {
  for (const id of COLOR_TOKENS) assert.match(ds.colors[id] ?? "", HEX, id);
  for (const id of TYPE_TOKENS) {
    const t = ds.typography[id];
    assert.ok(t, id);
    assert.ok(t.fontFamily && t.fontFamily.length > 0, `${id} family`);
    assert.ok(t.fontSize && t.fontSize.value > 0, `${id} size`);
  }
  for (const id of SPACE_TOKENS) assert.ok((ds.spacing[id]?.value ?? -1) >= 0, id);
}

function assertContrast(ds: ReturnType<typeof resolveDesignSystem>): void {
  assert.ok(contrastRatio(ds.colors["color.text"], ds.colors["color.background"]) >= 4.5, "text on background");
  assert.ok(contrastRatio(ds.colors["color.onPrimary"], ds.colors["color.primary"]) >= 4.5, "onPrimary on primary");
  assert.ok(contrastRatio(ds.colors["color.muted"], ds.colors["color.background"]) >= 4.5, "muted on background");
}

test("an empty DesignTokens gives a complete valid system", () => {
  const ds = resolveDesignSystem(EMPTY, {});
  assertComplete(ds);
  assertContrast(ds);
  assert.equal(ds.colors["color.background"], "#FFFFFF");
  assert.equal(ds.colors["color.primary"], "#1D4ED8");
});

test("garbage input never throws", () => {
  const ds = resolveDesignSystem({ ...EMPTY, colors: [{ name: "x", value: "not-a-colour", token: "", role: "Page background" }] }, { colors: { text: "nope" } });
  assertComplete(ds);
  assertContrast(ds);
});

test("overrides win over document tokens", () => {
  const md = [
    "# Demo — Style Reference", "", "**Theme:** light", "",
    "## Colors", "| Name | Value | Role |", "|---|---|---|",
    "| Paper | #ffffff | Page background |", "| Ink | #111111 | Body text |", "| Brand | #e4572e | Accent button |",
  ].join("\n");
  const tokens = parseDesignMd(md);
  const base = resolveDesignSystem(tokens, {});
  const ds = resolveDesignSystem(tokens, {
    headingFont: "Kanit", bodyFont: "Sarabun",
    colors: { background: "#FAF7F2", text: "#222222", accent: "#0B6E4F", accentText: "#FFFFFF" },
  });
  assert.equal(ds.colors["color.background"], "#FAF7F2");
  assert.equal(ds.colors["color.text"], "#222222");
  assert.equal(ds.colors["color.primary"], "#0B6E4F");
  assert.equal(ds.colors["color.onPrimary"], "#FFFFFF");
  assert.equal(ds.typography["type.h1"].fontFamily, "Kanit");
  assert.equal(ds.typography["type.h3"].fontFamily, "Kanit");
  assert.equal(ds.typography["type.body"].fontFamily, "Sarabun");
  assert.equal(ds.typography["type.button"].fontFamily, "Sarabun");
  assert.notEqual(base.colors["color.primary"], ds.colors["color.primary"]);
  assertContrast(ds);
});

test("odd colour formats convert to #RRGGBB", () => {
  assert.equal(parseCssColor("#abc"), "#AABBCC");
  assert.equal(parseCssColor("#aabbccdd")?.length, 7);
  assert.equal(parseCssColor("rgb(255, 0, 0)"), "#FF0000");
  assert.equal(parseCssColor("rgb(0 128 255 / 50%)"), "#80C0FF");
  assert.equal(parseCssColor("hsl(0, 100%, 50%)"), "#FF0000");
  assert.equal(parseCssColor("hsl(120deg 100% 25%)"), "#008000");
  assert.equal(parseCssColor("oklch(1 0 0)"), "#FFFFFF");
  assert.equal(parseCssColor("oklch(0 0 0)"), "#000000");
  assert.equal(parseCssColor("oklch(62.8% 0.2577 29.23)"), "#FF0000");
  assert.equal(parseCssColor("white"), "#FFFFFF");
  assert.equal(parseCssColor("var(--x)"), null);
  assert.equal(parseCssColor("rgb(1,2)"), null);
  assert.equal(parseCssColor(42), null);
});

test("hsl, oklch and rgb document colours reach the design system", () => {
  const tokens: DesignTokens = {
    ...EMPTY,
    colors: [
      { name: "Canvas", value: "hsl(40, 30%, 96%)", token: "", role: "Page background" },
      { name: "Ink", value: "oklch(0.25 0.02 260)", token: "", role: "Body text" },
      { name: "Brand", value: "rgb(228 87 46)", token: "", role: "Accent button" },
    ],
  };
  const ds = resolveDesignSystem(tokens, {});
  assertComplete(ds);
  assertContrast(ds);
  assert.equal(ds.colors["color.primary"], "#E4572E");
  assert.notEqual(ds.colors["color.background"], "#FFFFFF");
});

test("the contrast rule holds when the document colours are unreadable", () => {
  const tokens: DesignTokens = {
    ...EMPTY,
    colors: [
      { name: "Canvas", value: "#f5f5f5", token: "", role: "Page background" },
      { name: "Ink", value: "#eeeeee", token: "", role: "Body text" },
      { name: "Brand", value: "#ffee00", token: "", role: "Accent button" },
    ],
  };
  const ds = resolveDesignSystem(tokens, { colors: { accentText: "#ffffff", mutedText: "#f0f0f0" } });
  assertContrast(ds);
  const dark = resolveDesignSystem({ ...tokens, theme: "dark" }, { colors: { background: "#101010", text: "#202020" } });
  assertContrast(dark);
});

test("type scale: tablet and mobile sizes shrink for headings", () => {
  const ds = resolveDesignSystem(EMPTY, {});
  const h1 = ds.typography["type.h1"];
  assert.ok(h1.fontSizeTablet && h1.fontSizeMobile && h1.fontSize);
  assert.ok(h1.fontSizeTablet.value < h1.fontSize.value);
  assert.ok(h1.fontSizeMobile.value < h1.fontSizeTablet.value);
  const parsed = resolveDesignSystem({
    ...EMPTY,
    typeScale: [{ role: "H1", family: "X", weight: "800", size: "4rem", lineHeight: "110%", letterSpacing: "", token: "" }],
  }, {});
  assert.equal(parsed.typography["type.h1"].fontSize?.value, 64);
  assert.equal(parsed.typography["type.h1"].fontWeight, 800);
  assert.equal(parsed.typography["type.h1"].lineHeight?.value, 1.1);
});

test("deterministic", () => {
  const tokens: DesignTokens = { ...EMPTY, colors: [{ name: "B", value: "hsl(200 70% 40%)", token: "", role: "Accent" }], theme: "dark", density: "compact" };
  const a = JSON.stringify(resolveDesignSystem(tokens, { headingFont: "Prompt" }));
  const b = JSON.stringify(resolveDesignSystem(tokens, { headingFont: "Prompt" }));
  assert.equal(a, b);
});
