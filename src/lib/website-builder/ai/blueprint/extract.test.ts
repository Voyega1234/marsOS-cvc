import assert from "node:assert/strict";
import { test } from "node:test";
import type { WbDocument, WbNode } from "../../tree/types";
import { compilePage } from "./compile";
import type { CompileInput, RefNode } from "./compile";
import { extractContent } from "./extract";
import type { Block, PageBlueprint, Section } from "./types";

const assets = new Map([["a1", { id: "a1", alt: "Alpha" }]]);
const section = (blocks: Block[], extra: Partial<Section> = {}): Section => ({ role: "text", variant: "stacked", width: "boxed", bg: null, columns: [{ blocks }], ...extra });

function base(blueprint: PageBlueprint, over: Partial<CompileInput> = {}): CompileInput {
  return { seed: "seed", pageKey: "home", used: new Set<string>(), page: { pageId: "cm4home001", title: "Home", slug: "home" }, blueprint, assets, pages: new Map([["contact", "cm4contact001"]]), channels: null, ...over };
}

function widgetsInOrder(doc: WbDocument): WbNode[] {
  const out: WbNode[] = [];
  const walk = (id: string): void => {
    const n = doc.nodes[id] as WbNode;
    if (n.type !== "container") out.push(n);
    n.children.forEach(walk);
  };
  doc.roots.forEach(walk);
  return out;
}

const original: PageBlueprint = {
  sections: [
    { role: "hero", variant: "split-left", width: "boxed", bg: null, columns: [
      { blocks: [{ t: "heading", text: "Big \"title\"", level: 1 }, { t: "text", paras: ["Para & more", "Second"], bullets: ["x"] }, { t: "button", label: "Contact", to: "page:contact", style: "primary" }] },
      { blocks: [{ t: "image", assetId: "a1", alt: "Hero pic", aspect: "auto" }] },
    ] },
    section([{ t: "cards", columns: 2, items: [{ title: "One", body: "b1", icon: "bolt" }, { title: "Two", body: "b2", assetId: "a1" }] }]),
  ],
};

test("every widget gets a ref in visual order and the outline lists them", () => {
  const { doc } = compilePage(base(original));
  const { items, refs, outline } = extractContent(doc);
  const widgets = widgetsInOrder(doc);
  assert.equal(items.length, widgets.length);
  assert.deepEqual(items.map((i) => i.ref), widgets.map((_, i) => `c${i + 1}`));
  assert.deepEqual(items.map((i) => i.type), widgets.map((w) => w.type));
  assert.equal(refs.size, widgets.length);
  const lines = outline.split("\n");
  assert.equal(lines[0], "section 1 (2 columns)");
  assert.equal(lines[1], "  c1 heading h1: \"Big 'title'\"");
  assert.ok(lines.some((l) => l === "section 2 (1 column)"));
  const order = items.map((i) => i.ref);
  const seen = lines.filter((l) => /^  c\d+ /.test(l)).map((l) => /^  (c\d+) /.exec(l)?.[1]);
  assert.deepEqual(seen, order);
  const text = items.find((i) => i.type === "text");
  assert.equal(text?.text, "Para & more Second x");
  assert.ok(items.find((i) => i.type === "image")?.hasImage);
  assert.ok(items.every((i) => i.text.length <= 300));
  assert.deepEqual(items.map((i) => i.sectionIndex).filter((s, k, a) => a.indexOf(s) === k), [0, 1]);
});

test("a long text is cut to 300 characters and tags are stripped", () => {
  const { doc } = compilePage(base({ sections: [section([{ t: "text", paras: ["w".repeat(1000)] }])] }));
  const { items } = extractContent(doc);
  assert.equal(items[0]?.text.length, 300);
  assert.ok(!items[0]?.text.includes("<"));
});

test("a blueprint made only of ref blocks reproduces the same widget contents", () => {
  const first = compilePage(base(original));
  const { items, refs } = extractContent(first.doc);
  const bp: PageBlueprint = { sections: [section(items.map((i): Block => ({ t: "ref", ref: i.ref })))] };
  // the widgets above exceed 40 children only if there are many; this page has fewer
  assert.ok(items.length <= 40);
  const second = compilePage(base(bp, { refs: refs as ReadonlyMap<string, RefNode>, used: new Set() }));
  const a = widgetsInOrder(first.doc).map((n) => ({ type: n.type, content: n.content, assets: n.assets, tokens: n.tokens }));
  const b = widgetsInOrder(second.doc).map((n) => ({ type: n.type, content: n.content, assets: n.assets, tokens: n.tokens }));
  assert.deepEqual(b, a);
  assert.equal(second.dropped.length, 0);
  // and the same via the append path: no ref blocks at all
  const third = compilePage(base({ sections: [section([{ t: "heading", text: "New", level: 2 }])] }, { refs, used: new Set() }));
  assert.equal(widgetsInOrder(third.doc).length, items.length + 1);
});
