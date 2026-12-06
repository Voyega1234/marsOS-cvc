/** Run: npx tsx src/lib/website-builder/elementor/compile.test.ts */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { EXAMPLE_ELEMENTOR_JSON, EXAMPLE_ELEMENTOR_JSON_TEXT, EXAMPLE_TREE } from "../tree/fixtures/example-tree";
import type { WbDocument } from "../tree/types";
import { assertElements, compileDocument } from "./compile";
import { allowedKeys } from "./emitters";
import { EXAMPLE_ASSETS, EXAMPLE_CAPS, EXAMPLE_DESIGN_SYSTEM, EXAMPLE_LINKS } from "./fixtures";
import { kitIdsOf, compileKit } from "./kit";
import type { BridgeCapabilities, CompileInput, ElementorElement } from "./types";

const input = (over: Partial<CompileInput> = {}): CompileInput => ({
  doc: EXAMPLE_TREE,
  designSystem: EXAMPLE_DESIGN_SYSTEM,
  assets: EXAMPLE_ASSETS,
  links: EXAMPLE_LINKS,
  caps: EXAMPLE_CAPS,
  ...over,
});

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

function reverseKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(reverseKeys);
  if (typeof v === "object" && v !== null) {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v).reverse()) out[k] = reverseKeys((v as Record<string, unknown>)[k]);
    return out;
  }
  return v;
}

const ZERO_GAP = { column: "0", isLinked: true, row: "0", unit: "px" };
const CARD_IDS = ["3d0c1a4", "7f13c55", "0c6e9d2"];
test("CS-1: EXAMPLE_TREE compiles to the golden JSON, byte for byte, twice", () => {
  const a = compileDocument(input());
  const b = compileDocument(input());
  assert.equal(a.ok, true, JSON.stringify(a.issues));
  assert.deepEqual(a.issues, []);
  assert.equal(JSON.stringify(a.elementorData), JSON.stringify(b.elementorData));
  assert.equal(JSON.stringify(a.elementorData), JSON.stringify(EXAMPLE_ELEMENTOR_JSON));
  assert.equal(JSON.stringify(a.elementorData), JSON.stringify(JSON.parse(EXAMPLE_ELEMENTOR_JSON_TEXT)));
  assert.deepEqual(a.pageSettings, { hide_title: "yes" });
  assert.deepEqual(a.postFields, { post_title: "หน้าแรก", post_name: "home", post_status: "publish", page_template: "elementor_header_footer" });
});

test("EN-1: same input gives same bytes and same compiledHash", () => {
  const a = compileDocument(input());
  const b = compileDocument(input());
  assert.equal(JSON.stringify(a), JSON.stringify(b));
  assert.match(a.compiledHash, /^sha256:[0-9a-f]{64}$/);
  assert.equal(a.compiledHash, b.compiledHash);
});

test("determinism: shuffled input key order gives identical output", () => {
  const base = compileDocument(input());
  const shuffled = reverseKeys(clone(EXAMPLE_TREE)) as WbDocument;
  const other = compileDocument(input({ doc: shuffled }));
  assert.equal(other.ok, true, JSON.stringify(other.issues));
  assert.equal(JSON.stringify(other), JSON.stringify(base));
  const ds = reverseKeys(clone(EXAMPLE_DESIGN_SYSTEM)) as typeof EXAMPLE_DESIGN_SYSTEM;
  const third = compileDocument(input({ designSystem: ds }));
  assert.equal(third.compiledHash, base.compiledHash);
});

test("determinism: element keys follow D3 and settings are sorted", () => {
  const r = compileDocument(input());
  const walk = (el: ElementorElement): void => {
    const keys = Object.keys(el);
    const expected = el.elType === "container"
      ? ["id", "elType", "isInner", "settings", "elements"]
      : ["id", "elType", "widgetType", "settings", "elements"];
    assert.deepEqual(keys, expected);
    const sk = Object.keys(el.settings);
    assert.deepEqual(sk, [...sk].sort());
    el.elements.forEach(walk);
  };
  r.elementorData.forEach(walk);
  assert.deepEqual(r.elementorData.map((e) => e.isInner), [false, false]);
  assert.equal(r.elementorData[0]?.elements[0]?.elType, "widget");
});

test("determinism: no Date, Math.random or process.env in compiler sources", () => {
  const dir = import.meta.dirname ?? __dirname;
  for (const file of ["compile.ts", "kit.ts", "emitters.ts", "values.ts", "types.ts"]) {
    const src = readFileSync(join(dir, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    assert.doesNotMatch(src, /\bDate\b/, `${file} uses Date`);
    assert.doesNotMatch(src, /Math\.random/, `${file} uses Math.random`);
    assert.doesNotMatch(src, /process\.env/, `${file} uses process.env`);
  }
});

test("EN-3: every emitted key is in the allow-list and no forbidden construct appears", () => {
  const r = compileDocument(input());
  const walk = (el: ElementorElement): void => {
    const type = el.elType === "container" ? "container" : el.widgetType === "text-editor" ? "text" : (el.widgetType ?? "");
    const allowed = allowedKeys(type);
    for (const key of Object.keys(el.settings)) assert.ok(allowed.has(key), `${el.id}: ${key}`);
    assert.notEqual(el.widgetType, "html");
    el.elements.forEach(walk);
  };
  r.elementorData.forEach(walk);
  const keys = new Set<string>();
  const collect = (v: unknown): void => {
    if (Array.isArray(v)) v.forEach(collect);
    else if (typeof v === "object" && v !== null) for (const [k, x] of Object.entries(v)) { keys.add(k); collect(x); }
  };
  collect(r.elementorData);
  for (const bad of ["__dynamic__", "custom_css", "_attributes"]) assert.ok(!keys.has(bad), bad);
});

test("EN-3 negative: assertElements rejects unknown key, html widget, __dynamic__, custom_css, _attributes, unknown global", () => {
  const kitIds = kitIdsOf(compileKit(EXAMPLE_DESIGN_SYSTEM, null, EXAMPLE_CAPS));
  const run = (el: ElementorElement): string[] => {
    const got: string[] = [];
    assertElements([el], kitIds, { report: (code, path) => void got.push(`${code}@${path}`) });
    return got;
  };
  const heading = (settings: Record<string, unknown>): ElementorElement => ({ id: "aaaaaaa", elType: "widget", widgetType: "heading", settings, elements: [] });
  assert.deepEqual(run(heading({ title: "x" })), []);
  assert.ok(run(heading({ bogus_key: 1 })).includes("E-020@nodes.aaaaaaa.settings.bogus_key"));
  assert.ok(run({ id: "aaaaaaa", elType: "widget", widgetType: "html", settings: {}, elements: [] }).some((s) => s.startsWith("E-050")));
  assert.ok(run(heading({ __dynamic__: {} })).some((s) => s.startsWith("E-050")));
  assert.ok(run(heading({ custom_css: "a{}" })).some((s) => s.startsWith("E-050")));
  assert.ok(run(heading({ _attributes: "a|b" })).some((s) => s.startsWith("E-050")));
  assert.ok(run(heading({ __globals__: { title_color: "globals/colors?id=nope" } })).some((s) => s.startsWith("E-043")));
  assert.deepEqual(run(heading({ __globals__: { title_color: "globals/colors?id=primary" } })), []);
});

test("EN-4: container with no designed padding emits padding all 0 and flex_gap", () => {
  const r = compileDocument(input());
  for (const id of CARD_IDS) {
    const walk = (el: ElementorElement): ElementorElement | undefined =>
      el.id === id ? el : el.elements.map(walk).find((x) => x !== undefined);
    const card = r.elementorData.map(walk).find((x) => x !== undefined);
    assert.ok(card, id);
    assert.equal(card.isInner, true);
    assert.deepEqual(card.settings.flex_gap, ZERO_GAP);
    assert.ok(card.settings.padding);
  }
  const bare = clone(EXAMPLE_TREE);
  const node = bare.nodes["3d0c1a4"];
  assert.ok(node);
  node.style = {};
  const out = compileDocument(input({ doc: bare }));
  assert.equal(out.ok, true, JSON.stringify(out.issues));
  const card = out.elementorData[1]?.elements[0];
  assert.deepEqual(card?.settings.padding, { bottom: "0", isLinked: true, left: "0", right: "0", top: "0", unit: "px" });
  assert.deepEqual(card?.settings.flex_gap, ZERO_GAP);
});

test("tokens compile to __globals__ only, literals for spacing", () => {
  const r = compileDocument(input());
  const heading = r.elementorData[0]?.elements[0];
  assert.deepEqual(heading?.settings.__globals__, {
    title_color: "globals/colors?id=primary",
    typography_typography: "globals/typography?id=08d8bd9",
  });
  assert.equal(heading?.settings.title_color, undefined);
  const root = r.elementorData[0];
  assert.deepEqual(root?.settings.padding, { bottom: "96", isLinked: false, left: "24", right: "24", top: "96", unit: "px" });
});

test("responsive: mobile override emits _mobile keys; equal-to-inherited values are pruned", () => {
  const r = compileDocument(input());
  const root = r.elementorData[0];
  assert.deepEqual(root?.settings.padding_mobile, { bottom: "64", isLinked: false, left: "16", right: "16", top: "64", unit: "px" });
  const row = r.elementorData[1];
  assert.equal(row?.settings.flex_direction, "row");
  assert.equal(row?.settings.flex_direction_mobile, "column");

  const pruned = clone(EXAMPLE_TREE);
  const n = pruned.nodes["a1c3e50"];
  assert.ok(n);
  n.responsive = { mobile: { style: { padding: n.style.padding as never } } };
  const out = compileDocument(input({ doc: pruned }));
  assert.equal(out.ok, true, JSON.stringify(out.issues));
  assert.equal(out.elementorData[0]?.settings.padding_mobile, undefined);
});

test("validation error returns ok:false with empty output", () => {
  const bad = clone(EXAMPLE_TREE);
  const h = bad.nodes["2b7d4f1"];
  assert.ok(h);
  h.tokens = { "style.color": "color.doesNotExist" };
  const r = compileDocument(input({ doc: bad }));
  assert.equal(r.ok, false);
  assert.ok(r.issues.some((i) => i.severity === "error"));
  assert.deepEqual(r.elementorData, []);
  assert.deepEqual(r.pageSettings, {});
  assert.equal(r.compiledHash, "");
});

test("EN-7 / V-081: capability gate fails the compile", () => {
  const noContainer: BridgeCapabilities = { ...EXAMPLE_CAPS, elementor: { ...EXAMPLE_CAPS.elementor, features: { container: false } } };
  const r = compileDocument(input({ caps: noContainer }));
  assert.equal(r.ok, false);
  assert.ok(r.issues.some((i) => i.code === "E-081"));
  assert.deepEqual(r.elementorData, []);

  const noWidget: BridgeCapabilities = { ...EXAMPLE_CAPS, elementor: { ...EXAMPLE_CAPS.elementor, widgets: ["heading"] } };
  const r2 = compileDocument(input({ caps: noWidget }));
  assert.equal(r2.ok, false);
  assert.ok(r2.issues.some((i) => i.code === "E-081"));

  const off: BridgeCapabilities = { ...EXAMPLE_CAPS, elementor: { ...EXAMPLE_CAPS.elementor, active: false } };
  assert.ok(compileDocument(input({ caps: off })).issues.some((i) => i.code === "E-081"));
});

test("missing link target gives E-053", () => {
  const r = compileDocument(input({ links: {} }));
  assert.equal(r.ok, false);
  assert.ok(r.issues.some((i) => i.code === "E-053"), JSON.stringify(r.issues));
  assert.deepEqual(r.elementorData, []);
});

test("image: MEDIA value from the asset map; missing asset gives E-070", () => {
  const withImage = clone(EXAMPLE_TREE);
  const root = withImage.nodes["a1c3e50"];
  assert.ok(root);
  root.children = [...root.children, "1a2b3c4"];
  withImage.nodes["1a2b3c4"] = {
    id: "1a2b3c4", type: "image", parentId: "a1c3e50", children: [],
    content: {}, style: {}, advanced: {}, responsive: {},
    tokens: {}, assets: { "content.image": { assetId: "asset0001", alt: "ทีมงานกำลังประชุม" } },
  } as never;
  const ok = compileDocument(input({ doc: withImage }));
  if (ok.ok) {
    const img = ok.elementorData[0]?.elements.find((e) => e.id === "1a2b3c4");
    assert.deepEqual(img?.settings.image, { alt: "", id: 42, size: "", source: "library", url: "https://example.test/wp-content/uploads/hero.jpg" });
    const missing = compileDocument(input({ doc: withImage, assets: {} }));
    assert.equal(missing.ok, false);
    assert.ok(missing.issues.some((i) => i.code === "E-070"), JSON.stringify(missing.issues));
  } else {
    // Surface what the validator thinks of the hand-built image node.
    assert.fail(JSON.stringify(ok.issues));
  }
});

test("image: a percentage width makes the widget 100% wide; an explicit widget width wins; px widths are left alone", () => {
  const build = (style: Record<string, unknown>, advanced: Record<string, unknown>) => {
    const doc = clone(EXAMPLE_TREE);
    const root = doc.nodes["a1c3e50"];
    assert.ok(root);
    root.children = [...root.children, "1a2b3c4"];
    doc.nodes["1a2b3c4"] = {
      id: "1a2b3c4", type: "image", parentId: "a1c3e50", children: [],
      content: {}, style, advanced, responsive: {},
      tokens: {}, assets: { "content.image": { assetId: "asset0001", alt: "ทีมงานกำลังประชุม" } },
    } as never;
    const r = compileDocument(input({ doc }));
    if (!r.ok) assert.fail(JSON.stringify(r.issues));
    const img = r.elementorData[0]?.elements.find((e) => e.id === "1a2b3c4");
    assert.ok(img);
    return img.settings;
  };
  const percent = build({ width: { value: 60, unit: "%" } }, {});
  assert.equal(percent._element_width, "initial");
  assert.deepEqual(percent._element_custom_width, { unit: "%", size: 100, sizes: [] });
  const explicit = build({ width: { value: 60, unit: "%" } }, { width: { value: 50, unit: "%" } });
  assert.deepEqual(explicit._element_custom_width, { unit: "%", size: 50, sizes: [] });
  const px = build({ width: { value: 320, unit: "px" } }, {});
  assert.equal(px._element_custom_width, undefined);
  assert.equal(px._element_width, undefined);
});

/** Tokens the validator requires on a bare widget of each type (E-041). */
const REQUIRED_TOKENS: Record<string, Record<string, string>> = {
  "icon-box": {
    "style.iconColor": "color.accent", "style.titleColor": "color.primary", "style.titleTypography": "type.h3",
    "style.descriptionColor": "color.text", "style.descriptionTypography": "type.body",
  },
  button: { "style.background": "color.accent", "style.typography": "type.button" },
  heading: { "style.color": "color.primary", "style.typography": "type.h1" },
};

/** Compiles EXAMPLE_TREE with one extra child under the hero container and returns that child's settings. */
function settingsOfAdded(id: string, type: string, parts: Record<string, unknown>, parentId = "a1c3e50"): Record<string, unknown> {
  const doc = clone(EXAMPLE_TREE);
  const parent = doc.nodes[parentId];
  assert.ok(parent);
  parent.children = [...parent.children, id];
  doc.nodes[id] = {
    id, type, parentId, children: [],
    content: {}, style: {}, advanced: {}, responsive: {}, tokens: REQUIRED_TOKENS[type] ?? {}, assets: {},
    ...parts,
  } as never;
  const r = compileDocument(input({ doc }));
  if (!r.ok) assert.fail(JSON.stringify(r.issues));
  const find = (el: ElementorElement): ElementorElement | undefined =>
    el.id === id ? el : el.elements.map(find).find((x) => x !== undefined);
  const found = r.elementorData.map(find).find((x) => x !== undefined);
  assert.ok(found, id);
  return found.settings;
}

test("icon box defaults: no icon writes an empty icon, no description writes empty text, real values pass through", () => {
  const bare = settingsOfAdded("1b0a001", "icon-box", { content: { title: "Only a title" } });
  assert.deepEqual(bare.selected_icon, { library: "", value: "" });
  assert.equal(bare.description_text, "");
  assert.equal(bare.title_text, "Only a title");

  const full = settingsOfAdded("1b0a002", "icon-box", {
    content: { icon: { value: "fas fa-bolt", library: "fa-solid" }, title: "T", description: "Real description" },
  });
  assert.deepEqual(full.selected_icon, { library: "fa-solid", value: "fas fa-bolt" });
  assert.equal(full.description_text, "Real description");
});

test("spacer without a height gets a 20px slider; a designed height wins", () => {
  const bare = settingsOfAdded("1b0a003", "spacer", {});
  assert.deepEqual(bare.space, { unit: "px", size: 20, sizes: [] });
  const sized = settingsOfAdded("1b0a004", "spacer", { style: { height: { value: 48, unit: "px" } } });
  assert.deepEqual(sized.space, { unit: "px", size: 48, sizes: [] });
});

test("button without a link writes an empty link; with a link the real url", () => {
  const bare = settingsOfAdded("1b0a005", "button", { content: { text: "No link" } });
  assert.deepEqual(bare.link, { custom_attributes: "", is_external: "", nofollow: "", url: "" });
  const linked = settingsOfAdded("1b0a006", "button", { content: { text: "Go", link: { url: "https://example.test/go/" } } });
  assert.deepEqual(linked.link, { custom_attributes: "", is_external: "", nofollow: "", url: "https://example.test/go/" });
});

test("noPrune: container width, boxedWidth and icon-box position keep a mobile value equal to desktop", () => {
  const w = { value: 600, unit: "px" };
  const full = settingsOfAdded("1b0a007", "container", {
    style: { contentWidth: "full", width: w }, responsive: { mobile: { style: { width: w } } },
  });
  assert.deepEqual(full.width, { unit: "px", size: 600, sizes: [] });
  assert.deepEqual(full.width_mobile, { unit: "px", size: 600, sizes: [] });

  const boxed = settingsOfAdded("1b0a008", "container", {
    style: { contentWidth: "boxed", boxedWidth: w }, responsive: { mobile: { style: { boxedWidth: w } } },
  });
  assert.deepEqual(boxed.boxed_width, { unit: "px", size: 600, sizes: [] });
  assert.deepEqual(boxed.boxed_width_mobile, { unit: "px", size: 600, sizes: [] });

  const box = settingsOfAdded("1b0a009", "icon-box", {
    content: { icon: { value: "fas fa-bolt", library: "fa-solid" }, title: "T" },
    style: { position: "inline-start" }, responsive: { mobile: { style: { position: "inline-start" } } },
  });
  assert.equal(box.position, "inline-start");
  assert.equal(box.position_mobile, "inline-start");
});

test("fields without noPrune are still pruned when mobile equals desktop", () => {
  const h = { value: 300, unit: "px" };
  const container = settingsOfAdded("1b0a010", "container", {
    style: { minHeight: h }, responsive: { mobile: { style: { minHeight: h } } },
  });
  assert.deepEqual(container.min_height, { unit: "px", size: 300, sizes: [] });
  assert.equal(container.min_height_mobile, undefined);

  const heading = settingsOfAdded("1b0a011", "heading", {
    content: { text: "H" }, style: { align: "center" }, responsive: { mobile: { style: { align: "center" } } },
  });
  assert.equal(heading.align, "center");
  assert.equal(heading.align_mobile, undefined);
});

test("video widget writes video_type, youtube_url and the Elementor aspect ratio code", () => {
  const wide = settingsOfAdded("1b0a0a1", "video", { content: { youtubeUrl: "https://youtu.be/dQw4w9WgXcQ" } });
  assert.equal(wide.video_type, "youtube");
  assert.equal(wide.youtube_url, "https://youtu.be/dQw4w9WgXcQ");
  assert.equal(wide.aspect_ratio, "169");
  const std = settingsOfAdded("1b0a0a2", "video", { content: { youtubeUrl: "https://youtu.be/dQw4w9WgXcQ", aspect: "4:3" } });
  assert.equal(std.aspect_ratio, "43");
  const sq = settingsOfAdded("1b0a0a3", "video", { content: { youtubeUrl: "https://youtu.be/dQw4w9WgXcQ", aspect: "1:1" } });
  assert.equal(sq.aspect_ratio, "11");
});
