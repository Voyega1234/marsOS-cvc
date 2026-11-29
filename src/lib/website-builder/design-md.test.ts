/** Run: npx tsx src/lib/website-builder/design-md.test.ts */
import test from "node:test";
import assert from "node:assert/strict";
import { applyOverrides, buildPreview, parseDesignMd, sanitizeCssColor, sanitizeFontFamily, sanitizeOverrides, tokenStatusOf } from "./design-md";

// A small hand-written document in the dialect of the real library (not copied from it).
const DOC = [
  "# Acme Bakery — Style Reference",
  "> Warm crumb, cool ink",
  "",
  "**Theme:** light",
  "",
  "Source measurements are normalized; roles and recommendations are interpreted. HTML examples are reconstructions.",
  "",
  "Acme Bakery is a cream-coloured page with chocolate ink and one bright tomato accent used on buttons only.",
  "",
  "## Tokens — Colors",
  "",
  "| Name | Value | Token | Role |",
  "|------|-------|-------|------|",
  "| Cream | `#FFF8EE` | `--color-cream` | Page background, the dough everything rests on |",
  "| Panel | `#F3E7D3` | `--color-panel` | Card surface and panel fill |",
  "| Cocoa | `#2B1B12` | `--color-cocoa` | Primary headings and body text |",
  "| Taupe | `#7A6A5D` | `--color-taupe` | Secondary text, muted captions \\| helper |",
  "| Crust | `#E3D2B8` | `--color-crust` | Hairline borders and dividers |",
  "| Tomato | `rgb(214, 62, 38)` | `--color-tomato` | Button background and links |",
  "| Bad | `#fff; background:url(x)` | `--color-bad` | Injection attempt |",
  "| Pale | `#fdfdfd` | `--color-pale` | Light tint |",
  "",
  "## Tokens — Typography",
  "",
  "### Fraunces — Display serif for headings · `--font-fraunces`",
  "- **Substitute:** Playfair Display",
  "- **Weights:** 400, 600",
  "- **Role:** Headings and hero lines",
  "",
  "### Work Sans — Humanist body face",
  "- **Substitute:** Inter",
  "- **Weights:** 400, 500",
  "- **Role:** Body copy and UI labels",
  "",
  "### Type Scale",
  "",
  "| Role | Family | Weight | Size | Line Height | Letter Spacing | Token |",
  "|------|--------|--------|------|-------------|----------------|-------|",
  "| h1 | Fraunces | 600 | 48px | 1.1 | -0.5px | `--text-h1` |",
  "| body | — | 400 | 16px | 1.5 | — | `--text-body` |",
  "",
  "## Tokens — Spacing & Shapes",
  "",
  "**Density:** comfortable",
  "",
  "### Spacing Scale",
  "",
  "| Name | Value | Token |",
  "|------|-------|-------|",
  "| 4 | 4px | `--spacing-4` |",
  "| 8 | 8px | `--spacing-8` |",
  "",
  "### Border Radius",
  "",
  "| Element | Value |",
  "|---------|-------|",
  "| cards | 12px |",
  "| buttons | 999px |",
  "",
  "### Layout",
  "",
  "- **Section gap:** 80px",
  "- **Element gap:** 12px",
  "",
  "## Components",
  "",
  "### Button",
  "```",
  "## not a heading inside a fence",
  "```",
  "",
  "## Quick Start",
  "",
].join("\n");

test("parseDesignMd: header, theme, overview (not the disclaimer), sections", () => {
  const t = parseDesignMd(DOC);
  assert.equal(t.title, "Acme Bakery");
  assert.equal(t.tagline, "Warm crumb, cool ink");
  assert.equal(t.theme, "light");
  assert.ok(t.overview.startsWith("Acme Bakery is a cream-coloured page"));
  assert.deepEqual(t.sections, ["Tokens — Colors", "Tokens — Typography", "Tokens — Spacing & Shapes", "Components", "Quick Start"]);
});

test("parseDesignMd: colours (case, escaped pipe, injection dropped), fonts, type scale, spacing, radius, layout", () => {
  const t = parseDesignMd(DOC);
  assert.equal(t.colors.length, 7); // the injection row is dropped
  assert.ok(!t.colors.some((c) => c.name === "Bad"));
  assert.equal(t.colors[0].value, "#fff8ee");
  assert.equal(t.colors[0].token, "--color-cream");
  assert.ok(t.colors[3].role.includes("captions | helper"));
  assert.equal(t.colors[5].value, "rgb(214, 62, 38)");
  assert.deepEqual(t.fonts.map((f) => f.family), ["Fraunces", "Work Sans"]);
  assert.equal(t.fonts[0].substitute, "Playfair Display");
  assert.deepEqual(t.fonts[0].weights, [400, 600]);
  assert.equal(t.fonts[1].role, "Body copy and UI labels");
  assert.equal(t.typeScale.length, 2);
  assert.equal(t.typeScale[1].family, "");
  assert.equal(t.typeScale[0].letterSpacing, "-0.5px");
  assert.equal(t.density, "comfortable");
  assert.deepEqual(t.spacing.map((s) => s.value), ["4px", "8px"]);
  assert.deepEqual(t.radius.map((r) => [r.name, r.value]), [["cards", "12px"], ["buttons", "999px"]]);
  assert.equal(t.sectionGap, "80px");
  assert.equal(t.elementGap, "12px");
  assert.equal(tokenStatusOf(t), "PARSED");
});

test("buildPreview: background, text, muted, surface, border, accent, fonts, radius", () => {
  const p = buildPreview(parseDesignMd(DOC));
  assert.equal(p.background, "#fff8ee");
  assert.equal(p.text, "#2b1b12");
  assert.equal(p.mutedText, "#7a6a5d");
  assert.equal(p.surface, "#f3e7d3");
  assert.equal(p.border, "#e3d2b8");
  assert.equal(p.accent, "rgb(214, 62, 38)");
  assert.equal(p.accentText, "#ffffff");
  assert.equal(p.headingFont, "Fraunces");
  assert.equal(p.bodyFont, "Work Sans");
  assert.equal(p.radius, "12px");
  assert.equal(p.buttonRadius, "999px");
  assert.equal(p.palette.length, 7);
  for (const c of [p.background, p.surface, p.text, p.mutedText, p.accent, p.accentText, p.border, ...p.palette]) {
    assert.notEqual(sanitizeCssColor(c), null, c);
  }
});

test("buildPreview: dark theme without a background role picks the darkest colour; palette is at most 8 distinct", () => {
  const md = [
    "# Night — Style Reference", "> x", "", "**Theme:** dark", "", "para", "",
    "## Tokens — Colors", "", "| Name | Value | Token | Role |", "|---|---|---|---|",
    "| A | `#111111` | `--a` | Fill |", "| B | `#eeeeee` | `--b` | Text on dark |", "| B2 | `#EEEEEE` | `--b2` | Duplicate |",
    ...Array.from({ length: 12 }, (_, i) => `| C${i} | \`#${String(i).padStart(2, "0")}${String(i).padStart(2, "0")}aa\` | \`--c${i}\` | Misc |`),
  ].join("\n");
  const t = parseDesignMd(md);
  assert.equal(t.theme, "dark");
  const p = buildPreview(t);
  assert.ok(p.palette.length <= 8);
  assert.equal(new Set(p.palette).size, p.palette.length);
  assert.equal(p.text, "#eeeeee");
  assert.equal(p.background, "#111111");
});

test("parseDesignMd: malformed, empty and non-string input never throw", () => {
  const empty = parseDesignMd("");
  assert.equal(empty.colors.length, 0);
  assert.equal(tokenStatusOf(empty), "PARTIAL");
  const junk = parseDesignMd("## Tokens — Colors\n| a | b\n|--|\n| x |\n\n## Tokens — Typography\n### \n- **Weights:** zz\n\u0000\u0001");
  assert.equal(junk.colors.length, 0);
  assert.equal(tokenStatusOf(junk), "PARTIAL");
  assert.doesNotThrow(() => parseDesignMd(undefined as unknown as string));
  assert.doesNotThrow(() => parseDesignMd(null as unknown as string));
  assert.doesNotThrow(() => parseDesignMd("# only a title"));
  // The preview of an empty document is still complete and safe.
  const p = buildPreview(empty);
  assert.equal(p.background, "#ffffff");
  assert.equal(p.text, "#000000");
  assert.equal(p.headingFont, "Inter");
  assert.equal(p.radius, "8px");
  assert.deepEqual(p.palette, []);
});

test("CRLF line endings and a BOM parse the same as LF", () => {
  const a = parseDesignMd(DOC);
  const b = parseDesignMd("﻿" + DOC.replace(/\n/g, "\r\n"));
  assert.deepEqual(b, a);
});

test("sanitizeCssColor: accepts hex and rgb(a), rejects everything else", () => {
  for (const ok of ["#fff", "#ABCD", "#a1b2c3", "#a1b2c3d4", "rgb(1,2,3)", "rgba(1, 2, 3, 0.5)", "rgb(10% 20% 30% / 50%)"]) {
    assert.notEqual(sanitizeCssColor(ok), null, ok);
  }
  for (const bad of ["#ff", "#fffff", "#ggg", "red", "#fff; background:url(x)", "rgb(1,2,3); x", "url(x)", "rgb(var(--a))", "rgb(1,2)", "rgb(1..2,3,4)", "expression(1)", "", 5, null, undefined]) {
    assert.equal(sanitizeCssColor(bad), null, String(bad));
  }
  assert.equal(sanitizeCssColor("  #ABC "), "#abc");
});

test("sanitizeFontFamily: letters, digits, space, hyphen; 60 chars", () => {
  assert.equal(sanitizeFontFamily("Plus Jakarta Sans"), "Plus Jakarta Sans");
  assert.equal(sanitizeFontFamily("IBM Plex Sans Thai"), "IBM Plex Sans Thai");
  assert.equal(sanitizeFontFamily("Inter; } body { x: y"), "Inter body x y");
  assert.equal(sanitizeFontFamily('"Evil", url(x)'), "Evil urlx");
  assert.equal(sanitizeFontFamily("a".repeat(100)).length, 60);
  assert.equal(sanitizeFontFamily("Noto Sans Thai-Looped"), "Noto Sans Thai-Looped");
  assert.equal(sanitizeFontFamily(42), "");
});

test("applyOverrides: valid values win, invalid ones are dropped, accentText follows a new accent", () => {
  const base = buildPreview(parseDesignMd(DOC));
  const next = applyOverrides(base, {
    headingFont: "Playfair Display",
    bodyFont: "x}{y",
    colors: { accent: "#ffff00", background: "red", text: "#000000", border: "#fff; background:url(x)" },
  });
  assert.equal(next.headingFont, "Playfair Display");
  assert.equal(next.bodyFont, "xy");
  assert.equal(next.accent, "#ffff00");
  assert.equal(next.accentText, "#000000");
  assert.equal(next.background, base.background);
  assert.equal(next.text, "#000000");
  assert.equal(next.border, base.border);
  assert.deepEqual(next.palette, base.palette);
  // The input is not mutated.
  assert.equal(base.accent, "rgb(214, 62, 38)");
  assert.deepEqual(applyOverrides(base, {}), base);
  assert.deepEqual(applyOverrides(base, null), base);
  assert.deepEqual(sanitizeOverrides({ colors: { accent: "nope" }, headingFont: "" }), {});
  assert.deepEqual(sanitizeOverrides("x"), {});
});
