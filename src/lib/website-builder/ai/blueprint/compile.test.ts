import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChannelLinks } from "../../sources/types";
import type { WbDocument, WbNode } from "../../tree/types";
import { compilePage } from "./compile";
import type { BlueprintAsset, CompileInput, RefNode } from "./compile";
import type { Block, PageBlueprint, Section } from "./types";

const assets = new Map<string, BlueprintAsset>([["a1", { id: "a1", alt: "Alpha" }], ["a2", { id: "a2" }]]);
const pages = new Map([["home", "cm4home001"], ["contact", "cm4contact001"]]);
const channels: ChannelLinks = {
  youtube: [], youtubeChannel: "", facebook: "https://facebook.com/shop", instagram: "", tiktok: "", line: "", phones: ["02 123 4567"], emails: [], address: "", mapUrl: "",
};

const section = (blocks: Block[], extra: Partial<Section> = {}): Section => ({ role: "text", variant: "stacked", width: "boxed", bg: null, columns: [{ blocks }], ...extra });
const H = (text: string, level: 1 | 2 | 3 | 4 = 2): Block => ({ t: "heading", text, level });

function input(blueprint: PageBlueprint, over: Partial<CompileInput> = {}): CompileInput {
  return { seed: "seed", pageKey: "home", used: new Set<string>(), page: { pageId: "cm4home001", title: "Home", slug: "home" }, blueprint, assets, pages, channels, ...over };
}

const nodes = (doc: WbDocument): WbNode[] => Object.values(doc.nodes);
const ofType = (doc: WbDocument, type: string): WbNode[] => nodes(doc).filter((n) => n.type === type);
/** Nodes of a type in visual order (object key order is not reliable for hex ids). */
function ordered(doc: WbDocument, type: string): WbNode[] {
  const out: WbNode[] = [];
  const walk = (id: string): void => {
    const n = doc.nodes[id] as WbNode;
    if (n.type === type) out.push(n);
    n.children.forEach(walk);
  };
  doc.roots.forEach(walk);
  return out;
}
const root = (doc: WbDocument, i: number): WbNode => doc.nodes[doc.roots[i] as string] as WbNode;

function assertClean(doc: WbDocument): void {
  const all = JSON.stringify(doc.nodes);
  assert.ok(!all.includes("—"), "no em dash");
  assert.ok(!/[\uD800-\uDBFF\u2600-\u27BF]/.test(all), "no emoji");
  assert.ok(!all.toLowerCase().includes("<script"), "no script");
  assert.ok(!/#[0-9a-fA-F]{6}\b/.test(all), "no raw hex colour");
}

test("every block type compiles to a valid document", () => {
  const bp: PageBlueprint = {
    sections: [
      section([H("Welcome", 1), { t: "text", paras: ["Hello & welcome", "Second"], bullets: ["a", "b"], ordered: true }, { t: "button", label: "Go", to: "page:contact", style: "primary" }], { role: "hero", variant: "centered", bgAssetId: "a1" }),
      section([{ t: "cards", columns: 2, items: [{ title: "A", body: "b", price: "10", assetId: "a1", to: "page:home" }, { title: "B", body: "b", icon: "bolt" }, { title: "C", body: "c", icon: "no-such-icon" }] }]),
      section([{ t: "faq", items: [{ q: "Q1", a: "A1" }, { q: "Q2", a: "A2" }] }, { t: "table", header: ["x", "y"], rows: [["1", "2"]] }, { t: "steps", items: [{ title: "One", body: "b" }, { title: "Two", body: "b" }] }]),
      section([{ t: "channels", kinds: ["phone", "facebook"] }, { t: "spacer", size: "space.section" }, { t: "image", assetId: "a1", alt: "Pic", aspect: "4:3" }], { role: "contact" }),
      section([H("Footer", 3)], { role: "footer" }),
    ],
  };
  const r = compilePage(input(bp));
  assert.equal(r.needsImage.length, 0);
  assert.equal(ofType(r.doc, "image").length, 2); // one card image, one image block
  assert.equal(ofType(r.doc, "spacer").length, 1);
  assert.equal(root(r.doc, 0).content.htmlTag, "section");
  assert.equal(root(r.doc, 4).content.htmlTag, "footer");
  assert.ok(root(r.doc, 0).assets["style.backgroundImage"]);
  const icons = ofType(r.doc, "icon-box").map((n) => (n.content.icon as { value: string }).value);
  assert.ok(icons.includes("fas fa-bolt"));
  assert.ok(icons.includes("fas fa-check-circle")); // unknown icon falls back
  assertClean(r.doc);
});

test("two-column hero: row with two columns that stack on mobile", () => {
  const bp: PageBlueprint = { sections: [{ role: "hero", variant: "split-right", width: "boxed", bg: "color.primary", columns: [{ blocks: [H("Hi", 1)] }, { blocks: [{ t: "image", assetId: "a1", alt: "x", aspect: "auto" }] }] }] };
  const { doc } = compilePage(input(bp));
  const rootNode = root(doc, 0);
  assert.equal(rootNode.children.length, 1);
  const row = doc.nodes[rootNode.children[0] as string] as WbNode;
  assert.equal(row.children.length, 2);
  assert.equal(row.style.direction, "row-reverse");
  assert.deepEqual((row.responsive.mobile?.style ?? {}).direction, "column");
  assert.equal(rootNode.tokens["style.background"], "color.primary");
});

test("cards wrap after `columns` per row and the card background differs from the section", () => {
  const items = Array.from({ length: 5 }, (_, i) => ({ title: `T${i}`, body: "b" }));
  const { doc } = compilePage(input({ sections: [section([{ t: "cards", columns: 2, items }], { bg: "color.background" })] }));
  const rows = (doc.nodes[root(doc, 0).children[0] as string] as WbNode);
  void rows;
  const cardRows = root(doc, 0).children.map((id) => doc.nodes[id] as WbNode);
  assert.deepEqual(cardRows.map((r) => r.children.length), [2, 2, 1]);
  const card = doc.nodes[cardRows[0]?.children[0] as string] as WbNode;
  assert.equal(card.tokens["style.background"], "color.surface");
});

test("table: header row uses a token background, one row per table row, one cell per column", () => {
  const { doc } = compilePage(input({ sections: [section([{ t: "table", header: ["H1", "H2", "H3"], rows: [["a", "b", "c"], ["d", "e", "f"]] }])] }));
  const rows = root(doc, 0).children.map((id) => doc.nodes[id] as WbNode);
  assert.equal(rows.length, 3);
  assert.equal(rows[0]?.tokens["style.background"], "color.primary");
  assert.equal(rows[1]?.tokens["style.background"], undefined);
  assert.ok(rows.every((r) => r.children.length === 3));
  const headCell = doc.nodes[(doc.nodes[rows[0]?.children[0] as string] as WbNode).children[0] as string] as WbNode;
  assert.equal(headCell.tokens["style.color"], "color.onPrimary");
  assert.equal(rows[0]?.style.wrap, "nowrap");
});

test("faq gives an h3 heading and a text widget per item", () => {
  const { doc } = compilePage(input({ sections: [section([{ t: "faq", items: [{ q: "Q1", a: "A1" }, { q: "Q2", a: "A2" }] }])] }));
  const kids = root(doc, 0).children.map((id) => doc.nodes[id] as WbNode);
  assert.deepEqual(kids.map((k) => k.type), ["heading", "text", "heading", "text"]);
  assert.equal(kids[0]?.content.tag, "h3");
});

test("steps are numbered cards", () => {
  const { doc } = compilePage(input({ sections: [section([{ t: "steps", items: [{ title: "A", body: "x" }, { title: "B", body: "y" }, { title: "C", body: "z" }] }])] }));
  const numbers = ofType(doc, "heading").filter((h) => h.content.tag === "p").map((h) => h.content.text);
  assert.deepEqual(numbers.sort(), ["1", "2", "3"]);
});

test("channels: only kinds with a stored value, phone uses tel:", () => {
  const { doc } = compilePage(input({ sections: [section([{ t: "channels", kinds: ["phone", "email", "facebook", "line", "map"] }])] }));
  const boxes = ordered(doc, "icon-box");
  assert.equal(boxes.length, 2);
  assert.deepEqual(boxes.map((b) => (b.content.link as { url: string }).url).sort(), ["https://facebook.com/shop", "tel:021234567"]);
  const none = compilePage(input({ sections: [section([H("x"), { t: "channels", kinds: ["phone"] }])] }, { channels: null, used: new Set() }));
  assert.equal(ofType(none.doc, "icon-box").length, 0);
});

test("channel:youtube points at the channel page, and falls back to the first video", () => {
  const bp: PageBlueprint = { sections: [section([H("Watch"), { t: "button", label: "YouTube", to: "channel:youtube", style: "primary" }])] };
  const video = "https://www.youtube.com/watch?v=abcdefghijk";
  const link = (ch: ChannelLinks): unknown => ordered(compilePage(input(bp, { channels: ch, used: new Set() })).doc, "button")[0]?.content.link;
  assert.deepEqual(link({ ...channels, youtube: [video], youtubeChannel: "https://www.youtube.com/@shop" }), { url: "https://www.youtube.com/@shop", newTab: true });
  assert.deepEqual(link({ ...channels, youtube: [video] }), { url: video, newTab: true });
  assert.equal(link(channels), undefined);
});

test("button targets: page, channel, external url; unusable targets are dropped with a note", () => {
  const bp: PageBlueprint = {
    sections: [section([
      { t: "button", label: "Page", to: "page:contact", style: "primary" },
      { t: "button", label: "Call", to: "channel:phone", style: "secondary" },
      { t: "button", label: "Out", to: "https://example.com/shop", style: "primary" },
      { t: "button", label: "Mail", to: "channel:email", style: "primary" },
      { t: "button", label: "Ghost", to: "page:ghost", style: "primary" },
    ])],
  };
  const r = compilePage(input(bp));
  const links = ordered(r.doc, "button").map((b) => b.content.link as Record<string, unknown>);
  assert.equal(links.length, 3);
  assert.deepEqual(links[0], { pageId: "cm4contact001" });
  assert.deepEqual(links[1], { url: "tel:021234567" });
  assert.deepEqual(links[2], { url: "https://example.com/shop", newTab: true });
  assert.equal(r.dropped.filter((d) => d.includes("dropped")).length, 2);
  // the three consecutive buttons share one holder
  assert.equal(ofType(r.doc, "container").length, 2);
});

test("missing image: needsImage line and the empty column is removed", () => {
  const bp: PageBlueprint = { sections: [{ role: "hero", variant: "split-left", width: "boxed", bg: null, columns: [{ blocks: [H("Big title", 1)] }, { blocks: [{ t: "image", assetId: "missing", alt: "x", aspect: "auto" }] }] }] };
  const r = compilePage(input(bp));
  assert.deepEqual(r.needsImage, ['section 1: image for "Big title"']);
  const row = r.doc.nodes[root(r.doc, 0).children[0] as string] as WbNode;
  assert.equal(row.children.length, 1);
  const lone = compilePage(input({ sections: [section([H("Kept")]), section([{ t: "image", assetId: "missing", alt: "x", aspect: "auto" }], { role: "gallery" })] }, { used: new Set() }));
  assert.equal(lone.doc.roots.length, 1);
  assert.deepEqual(lone.needsImage, ['section 2: image for "gallery"']);
});

test("40 children per container are never exceeded", () => {
  const blocks: Block[] = Array.from({ length: 45 }, (_, i) => H(`H${i}`, 3));
  const r = compilePage(input({ sections: [section(blocks)] }));
  assert.equal(root(r.doc, 0).children.length, 40);
  assert.ok(r.dropped.some((d) => d.includes("more than 40")));
});

test("1200 nodes per page are never exceeded", () => {
  const rows = Array.from({ length: 20 }, (_, i) => [`a${i}`, "b", "c", "d", "e"]);
  const big = section([{ t: "table", header: ["1", "2", "3", "4", "5"], rows }]);
  const r = compilePage(input({ sections: Array.from({ length: 8 }, () => big) }));
  assert.ok(Object.keys(r.doc.nodes).length <= 1200);
  assert.ok(r.dropped.some((d) => d.includes("1200")));
});

const widget = (type: string, content: Record<string, unknown>): RefNode => ({
  type, content: content as never, assets: {}, tokens: { "style.color": "color.text", "style.typography": type === "heading" ? "type.h2" : "type.body" },
});

test("refs: placed where asked, unplaced ones appended in order", () => {
  const refs = new Map<string, RefNode>([
    ["c1", widget("heading", { text: "Old title", tag: "h1" })],
    ["c2", widget("text", { html: "<p>Old body</p>" })],
    ["c3", widget("text", { html: "<p>Old tail</p>" })],
  ]);
  const r = compilePage(input({ sections: [section([{ t: "ref", ref: "c2" }, { t: "ref", ref: "nope" }])] }, { refs }));
  assert.equal(r.doc.roots.length, 2);
  const tail = root(r.doc, 1).children.map((id) => (r.doc.nodes[id] as WbNode).content);
  assert.deepEqual(tail, [{ text: "Old title", tag: "h1" }, { html: "<p>Old tail</p>" }]);
  assert.ok(r.dropped.some((d) => d.includes("unknown ref")));
});

test("retry: a section that does not validate is dropped and the page still compiles", () => {
  const refs = new Map<string, RefNode>([["c1", widget("heading", {})]]); // heading without text fails validation
  const bp: PageBlueprint = { sections: [section([H("Good one")]), section([{ t: "ref", ref: "c1" }]), section([H("Good two")])] };
  const used = new Set<string>();
  const r = compilePage(input(bp, { refs, used }));
  assert.equal(r.doc.roots.length, 2);
  assert.ok(r.dropped.some((d) => d.startsWith("section 2: dropped")));
  // ids of the failed attempt were released, the surviving ones stay reserved
  for (const id of Object.keys(r.doc.nodes)) assert.ok(used.has(id));
});

test("retry gives up with an error when nothing can be dropped", () => {
  const refs = new Map<string, RefNode>([["c1", widget("heading", {})]]);
  assert.throws(() => compilePage(input({ sections: [section([{ t: "ref", ref: "c1" }])] }, { refs })));
});

test("text is cleaned of em dashes, emoji and script tags even when the blueprint was not validated", () => {
  const dirty = "Fast — sure ✅ <script>x</script>";
  const r = compilePage(input({ sections: [section([H(dirty), { t: "text", paras: [dirty], bullets: [dirty] }, { t: "cards", columns: 1, items: [{ title: dirty, body: dirty }] }])] }));
  assertClean(r.doc);
});

test("video block compiles to a video node", () => {
  const r = compilePage(input({ sections: [section([H("Watch"), { t: "video", url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" }])] }));
  const v = ofType(r.doc, "video");
  assert.equal(v.length, 1, "expected until the video widget lands");
  assert.deepEqual(v[0]?.content, { youtubeUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", aspect: "16:9" });
});
