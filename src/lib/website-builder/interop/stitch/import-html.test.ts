/** Run: npx tsx src/lib/website-builder/interop/stitch/import-html.test.ts */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { EXAMPLE_DESIGN_SYSTEM } from "../../elementor/fixtures";
import { EXAMPLE_TREE } from "../../tree/fixtures/example-tree";
import { applyPatch } from "../../tree/patch";
import { collectDocumentIds } from "../../tree/ids";
import { validateDocument } from "../../tree/validate-tree";
import { buildStitchPatch, importStitchHtml, stitchIdGenerator } from "./import-html";
import type { StitchNewNode } from "./types";

const HTML = readFileSync(join(__dirname, "fixtures", "stitch-landing.html"), "utf8");
const existing = collectDocumentIds(EXAMPLE_TREE.nodes);
const ctx = { tokens: EXAMPLE_DESIGN_SYSTEM, existingIds: existing, idSeed: "seed-1" };

function flat(n: StitchNewNode, out: StitchNewNode[] = []): StitchNewNode[] {
  out.push(n);
  n.children.forEach((c) => flat(c, out));
  return out;
}

const result = importStitchHtml(HTML, ctx);
const all = flat(result.nodes[0] as StitchNewNode);

test("one top-level container, only catalogue node types", () => {
  assert.equal(result.nodes.length, 1);
  assert.equal(result.nodes[0]?.node.type, "container");
  for (const n of all) assert.ok(["container", "heading", "text", "button", "image"].includes(n.node.type), n.node.type);
  assert.equal(result.stats.nodesCreated, all.length);
});

test("script, onclick and javascript: never appear in the result", () => {
  const dump = JSON.stringify({ nodes: result.nodes, issues: result.issues });
  assert.ok(!/<script/i.test(dump));
  assert.ok(!/onclick/i.test(dump));
  assert.ok(!/javascript:/i.test(dump));
  assert.ok(!/evil\.test/.test(dump));
  assert.ok(!/<svg/i.test(JSON.stringify(result.nodes)));
  const codes = result.issues.map((i) => i.code);
  assert.ok(codes.includes("CODE_BLOCK_DROPPED"));
  assert.ok(codes.includes("EVENT_HANDLER_DROPPED"));
  assert.ok(codes.includes("UNSAFE_URL_SCHEME"));
  assert.ok(codes.includes("SKIPPED_SVG"));
});

test("absolute and grid are reported as issues", () => {
  const codes = result.issues.map((i) => i.code);
  assert.ok(codes.includes("ABSOLUTE_POSITION"));
  assert.ok(codes.includes("GRID_LAYOUT"));
});

test("heading levels and text order are kept", () => {
  const seq = all.filter((n) => n.node.type === "heading" || n.node.type === "text").map((n) => {
    const c = n.node.content as { tag?: string; text?: string; html?: string };
    return n.node.type === "heading" ? `${c.tag}:${c.text}` : `p:${(c.html ?? "").replace(/<[^>]*>/g, "")}`;
  });
  const idx = (s: string): number => seq.findIndex((x) => x.includes(s));
  assert.equal(seq[idx("Build pages")]?.slice(0, 3), "h1:");
  assert.equal(seq[idx("Why teams")]?.slice(0, 3), "h2:");
  assert.equal(seq[idx("Fast")]?.slice(0, 3), "h3:");
  assert.ok(idx("Build pages") < idx("Design once") && idx("Design once") < idx("Why teams") && idx("Why teams") < idx("Fast") && idx("Fast") < idx("Editable") && idx("Editable") < idx("Safe"));
  assert.ok(idx("Grid cell one") < idx("2026 Acme"));
  assert.ok(seq[idx("Design once")]?.includes("Design once, ship to WordPress, and keep every word editable"));
});

test("buttons keep labels and safe links; unsafe link becomes a button without link", () => {
  const buttons = all.filter((n) => n.node.type === "button").map((n) => n.node.content as { text: string; link?: { url: string } });
  const start = buttons.find((b) => b.text === "Start free");
  assert.equal(start?.link?.url, "https://example.test/start?plan=pro&ref=hero");
  assert.equal(buttons.find((b) => b.text === "See pricing")?.link?.url, "/pricing");
  const unsafe = buttons.find((b) => b.text === "Unsafe link");
  assert.ok(unsafe);
  assert.equal(unsafe?.link, undefined);
});

test("image: alt kept, remote URL flagged for upload, placeholder asset", () => {
  const img = all.find((n) => n.node.type === "image");
  assert.equal(img?.node.assets?.["content.image"]?.alt, "The Acme team at work");
  assert.equal(result.pendingImages.length, 1);
  assert.equal(result.pendingImages[0]?.url, "https://images.example.test/team.jpg");
  assert.ok(result.issues.some((i) => i.code === "IMAGE_NEEDS_UPLOAD" && i.url === "https://images.example.test/team.jpg"));
  const mapped = importStitchHtml(HTML, { ...ctx, assetIdForUrl: () => "asset-team" });
  assert.equal(mapped.pendingImages.length, 0);
  assert.equal(flat(mapped.nodes[0] as StitchNewNode).find((n) => n.node.type === "image")?.node.assets?.["content.image"]?.assetId, "asset-team");
});

test("image mapped to a library asset takes the library alt (the compiler refuses a differing alt)", () => {
  const img = (r: ReturnType<typeof importStitchHtml>) => flat(r.nodes[0] as StitchNewNode).find((n) => n.node.type === "image")?.node.assets?.["content.image"];
  const lib = importStitchHtml(HTML, { ...ctx, assetIdForUrl: () => ({ assetId: "asset-team", alt: "Library alt" }) });
  assert.deepEqual(img(lib), { assetId: "asset-team", alt: "Library alt" });
  assert.ok(lib.issues.some((i) => i.code === "IMAGE_ALT_FROM_LIBRARY"));
  assert.equal(lib.pendingImages.length, 0);
  const deco = importStitchHtml(HTML, { ...ctx, assetIdForUrl: () => ({ assetId: "asset-team", decorative: true }) });
  assert.deepEqual(img(deco), { assetId: "asset-team", decorative: true });
  const same = importStitchHtml(HTML, { ...ctx, assetIdForUrl: () => ({ assetId: "asset-team", alt: "The Acme team at work" }) });
  assert.ok(!same.issues.some((i) => i.code === "IMAGE_ALT_FROM_LIBRARY"));
  const noAlt = importStitchHtml(HTML, { ...ctx, assetIdForUrl: () => ({ assetId: "asset-team" }) });
  assert.deepEqual(img(noAlt), { assetId: "asset-team", alt: "The Acme team at work" });
  const bad = importStitchHtml(HTML, { ...ctx, assetIdForUrl: () => ({ assetId: "bad id!", alt: "x" }) });
  assert.equal(bad.pendingImages.length, 1);
  assert.equal(img(bad)?.alt, "The Acme team at work");
});

test("percentage-width image also sets the widget width (no overflow in a wrapped mobile column)", () => {
  const img = all.find((n) => n.node.type === "image");
  assert.deepEqual((img?.node.style as { width?: unknown }).width, { value: 100, unit: "%" });
  assert.deepEqual((img?.node.advanced as { width?: unknown }).width, { value: 100, unit: "%" });
});

test("responsive classes give tablet and mobile overrides", () => {
  const h1 = all.find((n) => n.node.type === "heading" && (n.node.content as { tag: string }).tag === "h1");
  const typo = (h1?.node.style as { typography?: { fontSize?: { value: number } } }).typography;
  assert.equal(typo?.fontSize?.value, 48);
  const mobileTypo = (h1?.node.responsive?.mobile?.style as { typography?: { fontSize?: { value: number } } } | undefined)?.typography;
  assert.equal(mobileTypo?.fontSize?.value, 30);
  const row = all.find((n) => n.node.type === "container" && (n.node.style as { direction?: string }).direction === "row");
  assert.ok(row);
  assert.equal((row?.node.responsive?.mobile?.style as { direction?: string } | undefined)?.direction, "column");
});

test("colours: token match becomes a token, others stay raw hex", () => {
  const raw = result.issues.find((i) => i.code === "COLOR_NOT_IN_TOKENS");
  assert.ok(raw);
  const dump = JSON.stringify(result.nodes);
  assert.ok(dump.includes("#1B2B3A") || dump.includes("color.primary"));
});

test("deterministic for the same seed, different for another seed", () => {
  assert.deepEqual(importStitchHtml(HTML, ctx), result);
  assert.notDeepEqual(importStitchHtml(HTML, { ...ctx, idSeed: "seed-2" }).plannedIds, result.plannedIds);
});

test("no id collisions: planned ids are unique, valid and not existing", () => {
  assert.equal(new Set(result.plannedIds).size, result.plannedIds.length);
  for (const id of result.plannedIds) {
    assert.match(id, /^[0-9a-f]{7}$/);
    assert.ok(!existing.has(id));
  }
  assert.equal(result.plannedIds.length, all.length);
});

test("patch applies via applyPatch on EXAMPLE_TREE and the patched doc validates", () => {
  const patch = buildStitchPatch(EXAMPLE_TREE, result, { parentId: null, index: EXAMPLE_TREE.roots.length });
  assert.equal(patch.origin, "import");
  assert.ok(patch.ops.every((o) => o.op === "insert"));
  const applied = applyPatch(EXAMPLE_TREE, patch, { actor: "import", takenIds: existing, generateId: stitchIdGenerator(result.plannedIds) });
  assert.equal(applied.ok, true, JSON.stringify(applied.ok ? [] : applied.issues).slice(0, 1500));
  if (!applied.ok) return;
  assert.deepEqual(Object.values(applied.idMap).sort(), [...result.plannedIds].sort());
  const v = validateDocument(applied.doc);
  assert.equal(v.errorCount, 0, JSON.stringify(v.issues.filter((i) => i.severity === "error")).slice(0, 1500));
  const dump = JSON.stringify(applied.doc);
  assert.ok(!/<script|onclick|javascript:/i.test(dump));
});

const find = (r: ReturnType<typeof importStitchHtml>, type: string): StitchNewNode[] => flat(r.nodes[0] as StitchNewNode).filter((n) => n.node.type === type);
const small = (html: string): ReturnType<typeof importStitchHtml> => importStitchHtml(html, { ...ctx, idSeed: "small" });
type Resp = { tablet?: { style?: Record<string, unknown>; advanced?: Record<string, unknown> }; mobile?: { style?: Record<string, unknown>; advanced?: Record<string, unknown> } };

test("margin: fixture h2 mb-8 becomes advanced.margin bottom 32, no MARGIN_IGNORED", () => {
  const h2 = all.find((n) => n.node.type === "heading" && (n.node.content as { tag: string }).tag === "h2");
  assert.deepEqual(h2?.node.advanced?.margin, { top: 0, right: 0, bottom: 32, left: 0 });
  assert.equal((h2?.node.responsive as Resp).mobile?.advanced, undefined);
  assert.ok(!result.issues.some((i) => i.code === "MARGIN_IGNORED"));
});

test("margin: responsive mt-4 md:mt-8 on a widget gives a mobile advanced override", () => {
  const r = small(`<section><h2 class="mt-4 md:mt-8">Hello</h2><p class="mt-8">Body</p></section>`);
  const h = find(r, "heading")[0];
  assert.deepEqual(h?.node.advanced?.margin, { top: 32, right: 0, bottom: 0, left: 0 });
  const resp = h?.node.responsive as Resp;
  assert.deepEqual(resp.mobile?.advanced, { margin: { top: 16, right: 0, bottom: 0, left: 0 } });
  assert.equal(resp.tablet?.advanced, undefined);
  const p = find(r, "text")[0];
  assert.deepEqual(p?.node.advanced?.margin, { top: 32, right: 0, bottom: 0, left: 0 });
  assert.ok(!r.issues.some((i) => i.code === "MARGIN_IGNORED"));
});

test("margin: a container writes style.margin and a responsive style override", () => {
  const r = small(`<section><div class="mt-6 mb-[2rem] md:mb-4 flex flex-col"><p>a</p><p>b</p></div></section>`);
  const c = find(r, "container").find((n) => (n.node.style as { margin?: unknown }).margin);
  assert.deepEqual((c?.node.style as { margin?: unknown }).margin, { top: 24, right: 0, bottom: 16, left: 0 });
  assert.deepEqual((c?.node.responsive as Resp).mobile?.style?.margin, { top: 24, right: 0, bottom: 32, left: 0 });
  assert.ok(!r.issues.some((i) => i.code === "MARGIN_IGNORED"));
});

test("margin: mx-auto writes no margin; negative and auto margins write nothing and raise MARGIN_IGNORED", () => {
  const centred = small(`<section><h2 class="mx-auto">Hi</h2></section>`);
  assert.equal(find(centred, "heading")[0]?.node.advanced?.margin, undefined);
  assert.ok(!centred.issues.some((i) => i.code === "MARGIN_IGNORED"));
  for (const cls of ["-mt-4", "mt-auto", "ml-auto", "-mx-2"]) {
    const r = small(`<section><h2 class="${cls}">Hi</h2></section>`);
    assert.equal(find(r, "heading")[0]?.node.advanced?.margin, undefined, cls);
    assert.ok(r.issues.some((i) => i.code === "MARGIN_IGNORED"), cls);
  }
  const mixed = small(`<section><h2 class="mb-4 mt-auto">Hi</h2></section>`);
  assert.deepEqual(find(mixed, "heading")[0]?.node.advanced?.margin, { top: 0, right: 0, bottom: 16, left: 0 });
  assert.ok(mixed.issues.some((i) => i.code === "MARGIN_IGNORED"));
});

test("shrink-wrap: fixture button row is centred (justify on tablet/desktop, alignItems on mobile)", () => {
  const row = all.find((n) => n.node.type === "container" && n.children.length === 2 && n.children.every((c) => c.node.type === "button"));
  assert.ok(row);
  const style = row?.node.style as { direction?: string; justify?: string; alignItems?: string };
  assert.equal(style.direction, "row");
  assert.equal(style.justify, "center");
  assert.equal(style.alignItems, undefined);
  const mobile = (row?.node.responsive as Resp).mobile?.style;
  assert.equal(mobile?.direction, "column");
  assert.equal(mobile?.alignItems, "center");
  assert.equal(mobile?.justify, undefined);
  assert.equal((row?.node.responsive as Resp).tablet, undefined); // tablet is row like desktop: justify inherited
  assert.ok(!result.issues.some((i) => i.code === "SHRINK_WRAP_APPROXIMATED"));
});

test("shrink-wrap: end alignment, explicit width and own values are left alone, widgets untouched", () => {
  const end = small(`<section class="flex flex-col items-end"><div class="flex flex-row gap-2"><p>a</p><p>b</p></div></section>`);
  const endRow = find(end, "container").find((n) => (n.node.style as { direction?: string }).direction === "row");
  assert.equal((endRow?.node.style as { justify?: string }).justify, "end");
  const wide = small(`<section class="flex flex-col items-center"><div class="flex flex-row w-full gap-2"><p>a</p><p>b</p></div><div class="flex flex-row max-w-xl gap-2"><p>c</p><p>d</p></div></section>`);
  for (const n of find(wide, "container").filter((c) => c.children.length === 2)) assert.equal((n.node.style as { justify?: string }).justify, undefined);
  const own = small(`<section class="flex flex-col items-center"><div class="flex flex-row justify-between gap-2"><p>a</p><p>b</p></div></section>`);
  assert.equal((find(own, "container").find((n) => n.children.length === 2)?.node.style as { justify?: string }).justify, "space-between");
  const plain = small(`<section class="flex flex-col"><div class="flex flex-row gap-2"><p>a</p><p>b</p></div></section>`);
  assert.equal((find(plain, "container").find((n) => n.children.length === 2)?.node.style as { justify?: string }).justify, undefined);
  const widgets = small(`<section class="flex flex-col items-center"><h2>Title</h2><p>Body</p></section>`);
  for (const n of find(widgets, "heading").concat(find(widgets, "text"))) assert.equal((n.node.style as { justify?: string }).justify, undefined);
});

test("shrink-wrap: a filled child still gets the rule and raises SHRINK_WRAP_APPROXIMATED; the doc validates", () => {
  const r = small(`<section class="flex flex-col items-center"><div class="flex flex-col gap-2 bg-slate-50 p-4"><p>a</p><p>b</p></div><div class="mt-6 flex flex-row gap-2 md:mt-10"><p>c</p><p>d</p></div></section>`);
  const filled = find(r, "container").find((n) => (n.node.style as { background?: string }).background);
  assert.equal((filled?.node.style as { alignItems?: string }).alignItems, "center");
  assert.equal(r.issues.filter((i) => i.code === "SHRINK_WRAP_APPROXIMATED").length, 1);
  const patch = buildStitchPatch(EXAMPLE_TREE, r, { parentId: null, index: EXAMPLE_TREE.roots.length });
  const applied = applyPatch(EXAMPLE_TREE, patch, { actor: "import", takenIds: existing, generateId: stitchIdGenerator(r.plannedIds) });
  assert.equal(applied.ok, true, JSON.stringify(applied.ok ? [] : applied.issues).slice(0, 1500));
  if (!applied.ok) return;
  const v = validateDocument(applied.doc);
  assert.equal(v.errorCount, 0, JSON.stringify(v.issues.filter((i) => i.severity === "error")).slice(0, 1500));
});

test("hostile and empty input never throws", () => {
  for (const h of ["", "   ", "<", "<div><div><div>", "<script>alert(1)</script>", `<p onclick="x()">hi</p>`, "<img src='data:image/png;base64,AAAA'>", "x".repeat(10)]) {
    assert.doesNotThrow(() => importStitchHtml(h, ctx));
  }
  assert.equal(importStitchHtml("", ctx).nodes.length, 0);
  assert.ok(importStitchHtml("<script>alert(1)</script>", ctx).issues.some((i) => i.code === "NO_CONTENT"));
});
