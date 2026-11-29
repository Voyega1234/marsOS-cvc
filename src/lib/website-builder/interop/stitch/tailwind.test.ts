/** Run: npx tsx src/lib/website-builder/interop/stitch/tailwind.test.ts */
import test from "node:test";
import assert from "node:assert/strict";
import { normalizeHex, resolveTailwind, splitVariants, TAILWIND_PALETTE } from "./tailwind";

test("palette: 20 colours x 11 shades plus white/black/transparent, known spot values", () => {
  assert.equal(Object.keys(TAILWIND_PALETTE).length, 20 * 11 + 3);
  assert.equal(TAILWIND_PALETTE["blue-500"], "#3B82F6");
  assert.equal(TAILWIND_PALETTE["slate-950"], "#020617");
  assert.equal(TAILWIND_PALETTE["rose-50"], "#FFF1F2");
  assert.equal(TAILWIND_PALETTE["emerald-600"], "#059669");
  assert.equal(TAILWIND_PALETTE.white, "#FFFFFF");
});

test("normalizeHex expands short forms and rejects junk", () => {
  assert.equal(normalizeHex("#fff"), "#FFFFFF");
  assert.equal(normalizeHex("#1a2b3c"), "#1A2B3C");
  assert.equal(normalizeHex("#1a2b3c80"), "#1A2B3C80");
  assert.equal(normalizeHex("#12"), null);
  assert.equal(normalizeHex("red"), null);
  assert.equal(normalizeHex("#gggggg"), null);
});

test("splitVariants keeps colons inside brackets", () => {
  assert.deepEqual(splitVariants("md:hover:bg-red-500"), ["md", "hover", "bg-red-500"]);
  assert.deepEqual(splitVariants("bg-[url(a:b)]"), ["bg-[url(a:b)]"]);
});

test("layout classes", () => {
  const r = resolveTailwind("flex flex-col items-center justify-between gap-6 flex-wrap");
  const d = r.effective.desktop;
  assert.equal(d.flex, true);
  assert.equal(d.direction, "column");
  assert.equal(d.alignItems, "center");
  assert.equal(d.justify, "space-between");
  assert.equal(d.gapRow, 24);
  assert.equal(d.gapColumn, 24);
  assert.equal(d.wrap, "wrap");
  assert.deepEqual(r.unknown, []);
  assert.deepEqual(r.unsupported, []);
});

test("gap-x / gap-y beat gap regardless of class order", () => {
  const d = resolveTailwind("gap-x-8 gap-2").effective.desktop;
  assert.equal(d.gapColumn, 32);
  assert.equal(d.gapRow, 8);
});

test("padding: p < px/py < pt.. regardless of order; arbitrary and rem values", () => {
  const d = resolveTailwind("pt-2 px-6 p-4 py-[1.5rem]").effective.desktop;
  assert.equal(d.paddingTop, 8); // pt wins over p and py
  assert.equal(d.paddingBottom, 24); // py-[1.5rem] wins over p-4
  assert.equal(d.paddingLeft, 24);
  assert.equal(d.paddingRight, 24);
  assert.equal(resolveTailwind("p-[10px]").effective.desktop.paddingLeft, 10);
});

test("margins map like padding: scale, px, [rem], sides and responsive variants", () => {
  const d = resolveTailwind("mb-8 mt-[10px] mx-4 ml-[1.5rem] my-2 mt-6").effective.desktop;
  assert.equal(d.marginBottom, 32); // mb-8 beats my-2
  assert.equal(d.marginTop, 24); // mt-6 beats mt-[10px] and my-2 (last side-specific class wins)
  assert.equal(d.marginRight, 16);
  assert.equal(d.marginLeft, 24); // ml-[1.5rem] beats mx-4
  assert.equal(d.marginSet, undefined);
  assert.equal(resolveTailwind("m-4").effective.mobile.marginLeft, 16);
  const r = resolveTailwind("mt-4 md:mt-8").effective;
  assert.equal(r.mobile.marginTop, 16);
  assert.equal(r.tablet.marginTop, 32);
  assert.equal(r.desktop.marginTop, 32);
  assert.equal(resolveTailwind("mt-8 md:mt-0").effective.desktop.marginTop, 0);
  assert.deepEqual(resolveTailwind("mt-8").unknown, []);
});

test("mx-auto keeps meaning, auto and negative margins stay unmapped and set marginSet", () => {
  const r = resolveTailwind("mx-auto mt-8");
  assert.equal(r.effective.desktop.mxAuto, true);
  assert.equal(r.effective.desktop.marginSet, undefined);
  assert.equal(r.effective.desktop.marginLeft, undefined);
  assert.equal(r.effective.desktop.marginTop, 32);
  for (const c of ["-mt-2", "mt-auto", "ml-auto", "my-auto", "-mx-4"]) {
    const e = resolveTailwind(c).effective.desktop;
    assert.equal(e.marginSet, true, c);
    assert.equal(e.marginTop, undefined, c);
    assert.equal(e.marginLeft, undefined, c);
  }
  assert.equal(resolveTailwind("m-0").effective.desktop.marginSet, undefined);
});

test("sizes", () => {
  const d = resolveTailwind("w-full max-w-6xl min-h-screen").effective.desktop;
  assert.deepEqual(d.width, { value: 100, unit: "%" });
  assert.deepEqual(d.maxWidth, { value: 1152, unit: "px" });
  assert.deepEqual(d.minHeight, { value: 100, unit: "vh" });
  assert.deepEqual(resolveTailwind("w-1/2").effective.desktop.width, { value: 50, unit: "%" });
  assert.deepEqual(resolveTailwind("w-[320px]").effective.desktop.width, { value: 320, unit: "px" });
  assert.deepEqual(resolveTailwind("min-h-[480px]").effective.desktop.minHeight, { value: 480, unit: "px" });
  assert.deepEqual(resolveTailwind("max-w-screen-xl").effective.desktop.maxWidth, { value: 1280, unit: "px" });
});

test("typography: size sets line height, leading overrides it, weights, tracking, align", () => {
  const d = resolveTailwind("text-5xl font-extrabold leading-tight tracking-tight text-center uppercase").effective.desktop;
  assert.equal(d.fontSize, 48);
  assert.equal(d.fontWeight, 800);
  assert.deepEqual(d.lineHeight, { value: 1.25, unit: "em" });
  assert.deepEqual(d.letterSpacing, { value: -0.025, unit: "em" });
  assert.equal(d.textAlign, "center");
  assert.equal(d.textTransform, "uppercase");
  assert.deepEqual(resolveTailwind("text-base").effective.desktop.lineHeight, { value: 1.5, unit: "em" });
  assert.equal(resolveTailwind("text-[18px]").effective.desktop.fontSize, 18);
  assert.equal(resolveTailwind("text-[1.25rem]").effective.desktop.fontSize, 20);
  assert.equal(resolveTailwind("font-[600]").effective.desktop.fontWeight, 600);
  assert.equal(resolveTailwind("text-left").effective.desktop.textAlign, "start");
  assert.equal(resolveTailwind("text-right").effective.desktop.textAlign, "end");
});

test("colours: palette, arbitrary hex, alpha, custom names", () => {
  const d = resolveTailwind("text-white bg-[#0a3] border-slate-200 border").effective.desktop;
  assert.equal(d.color, "#FFFFFF");
  assert.equal(d.background, "#00AA33");
  assert.equal(d.borderColor, "#E2E8F0");
  assert.equal(d.borderWidth, 1);
  assert.equal(resolveTailwind("bg-blue-600/50").effective.desktop.background, "#2563EB80");
  assert.equal(resolveTailwind("text-[#112233]").effective.desktop.color, "#112233");
  const custom = resolveTailwind("bg-primary text-on-primary", { customColors: { primary: "#1a73e8", "on-primary": "#ffffff" } });
  assert.equal(custom.effective.desktop.background, "#1A73E8");
  assert.equal(custom.effective.desktop.color, "#FFFFFF");
  const noCustom = resolveTailwind("bg-primary");
  assert.deepEqual(noCustom.unknown, ["bg-primary"]);
});

test("rounded, border widths, opacity, shadow, object-fit", () => {
  const d = resolveTailwind("rounded-xl border-2 border-dashed opacity-50 shadow-md object-cover overflow-hidden").effective.desktop;
  assert.equal(d.radius, 12);
  assert.equal(d.borderWidth, 2);
  assert.equal(d.borderStyle, "dashed");
  assert.equal(d.opacity, 0.5);
  assert.deepEqual(d.shadow, { x: 0, y: 4, blur: 6, spread: -1, color: "#0000001A" });
  assert.equal(d.objectFit, "cover");
  assert.equal(d.overflow, "hidden");
  assert.equal(resolveTailwind("rounded").effective.desktop.radius, 4);
  assert.equal(resolveTailwind("rounded-full").effective.desktop.radius, 9999);
  assert.equal(resolveTailwind("rounded-[20px]").effective.desktop.radius, 20);
});

test("responsive: mobile-first values at 390 / 768 / 1440", () => {
  const r = resolveTailwind("flex-col md:flex-row p-4 md:p-8 lg:p-16 text-2xl lg:text-5xl");
  assert.equal(r.effective.mobile.direction, "column");
  assert.equal(r.effective.tablet.direction, "row");
  assert.equal(r.effective.desktop.direction, "row");
  assert.equal(r.effective.mobile.paddingTop, 16);
  assert.equal(r.effective.tablet.paddingTop, 32);
  assert.equal(r.effective.desktop.paddingTop, 64);
  assert.equal(r.effective.mobile.fontSize, 24);
  assert.equal(r.effective.tablet.fontSize, 24);
  assert.equal(r.effective.desktop.fontSize, 48);
  // sm: (640) applies at tablet width; xl: (1280) applies at 1440; 2xl: (1536) does not.
  const s = resolveTailwind("gap-2 sm:gap-4 xl:gap-6 2xl:gap-8");
  assert.equal(s.effective.mobile.gapRow, 8);
  assert.equal(s.effective.tablet.gapRow, 16);
  assert.equal(s.effective.desktop.gapRow, 24);
});

test("unsupported: positioning, grid, transforms, hidden, state variants", () => {
  const r = resolveTailwind("absolute top-2 -right-3 fixed sticky grid grid-cols-3 col-span-2 rotate-45 -translate-x-1/2 hidden md:hidden hover:bg-red-500 border-t rounded-t-lg");
  const code = (cls: string) => r.unsupported.find((u) => u.cls === cls)?.code;
  assert.equal(code("absolute"), "ABSOLUTE_POSITION");
  assert.equal(code("fixed"), "FIXED_POSITION");
  assert.equal(code("sticky"), "STICKY_POSITION");
  assert.equal(code("top-2"), "POSITION_OFFSET");
  assert.equal(code("-right-3"), "POSITION_OFFSET");
  assert.equal(code("grid"), "GRID_LAYOUT");
  assert.equal(code("grid-cols-3"), "GRID_LAYOUT");
  assert.equal(code("col-span-2"), "GRID_LAYOUT");
  assert.equal(code("rotate-45"), "TRANSFORM");
  assert.equal(code("-translate-x-1/2"), "TRANSFORM");
  assert.equal(code("hidden"), "HIDDEN_VARIANT");
  assert.equal(code("md:hidden"), "HIDDEN_VARIANT");
  assert.equal(code("hover:bg-red-500"), "STATE_VARIANT");
  assert.equal(code("border-t"), "PARTIAL_BORDER");
  assert.equal(code("rounded-t-lg"), "PARTIAL_RADIUS");
  assert.deepEqual(r.unknown, []);
  // a hover: colour never leaks into the resting style
  assert.equal(r.effective.desktop.background, undefined);
});

test("unknown classes are collected, harmless ones are ignored, nothing is guessed", () => {
  const r = resolveTailwind("flex banana font-display bg-gradient-to-r transition-colors cursor-pointer z-10 shrink-0 text-xl");
  assert.deepEqual(r.unknown, ["banana", "font-display", "bg-gradient-to-r"]);
  assert.ok(r.ignored.includes("transition-colors"));
  assert.ok(r.ignored.includes("cursor-pointer"));
  assert.equal(r.effective.desktop.fontSize, 20);
});

test("deterministic and never throws on junk", () => {
  const input = "flex  md:flex-row   p-4 [weird]:x !!bad -- : ::: text-[";
  assert.deepEqual(resolveTailwind(input), resolveTailwind(input));
  assert.doesNotThrow(() => resolveTailwind(["", "   ", "md:", ":", "[", "]]"]));
});
