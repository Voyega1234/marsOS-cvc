/** Run: npx tsx src/lib/website-builder/render/render.test.ts */
import assert from "node:assert/strict";
import test from "node:test";
import { EXAMPLE_ASSETS, EXAMPLE_DESIGN_SYSTEM, EXAMPLE_LINKS } from "../elementor/fixtures";
import type { ResolvedDesignSystem } from "../elementor/types";
import { EXAMPLE_TREE } from "../tree/fixtures/example-tree";
import type { WbDocument, WbNode } from "../tree/types";
import { createHash } from "node:crypto";
import { BASE_CSS, EDIT_BRIDGE_SCRIPT, HELLO_RESET_CSS, buildHeadLinks, renderDocument, renderDocumentDetail, renderPageHtml } from "./index";
import type { RenderContext } from "./index";

function ctxFor(mode: "view" | "edit", ds: ResolvedDesignSystem = EXAMPLE_DESIGN_SYSTEM): RenderContext {
  return {
    ds,
    mode,
    assetUrl: (id) => {
      if (id === "evilurl") return { url: "javascript:alert(8)" };
      const a = Object.prototype.hasOwnProperty.call(EXAMPLE_ASSETS, id) ? EXAMPLE_ASSETS[id] : undefined;
      return a ? { url: a.url, alt: a.alt, width: 1200, height: 800 } : undefined;
    },
    linkUrl: (pageId) => (Object.prototype.hasOwnProperty.call(EXAMPLE_LINKS, pageId) ? EXAMPLE_LINKS[pageId] : undefined),
  };
}

function node(p: Partial<WbNode> & { id: string; type: string }): WbNode {
  return {
    parentId: null,
    children: [],
    content: {},
    style: {},
    advanced: {},
    responsive: {},
    tokens: {},
    assets: {},
    el: { elType: p.type === "container" ? "container" : "widget" },
    compat: { requires: [], minElementor: "3.25.0" },
    validation: { status: "ok", issues: [] },
    h: "",
    ...p,
  };
}

function docOf(roots: string[], nodes: WbNode[]): WbDocument {
  const map: Record<string, WbNode> = {};
  nodes.forEach((n) => {
    map[n.id] = n;
  });
  return {
    schemaVersion: 1,
    pageId: "page1",
    kind: "page",
    revision: 1,
    roots,
    nodes: map,
    settings: { title: "T", slug: "t", template: "elementor_header_footer", hideTitle: true },
    treeHash: "sha256:" + "0".repeat(64),
  };
}

function count(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

/** Body of the last `header{...}` block in a stylesheet (the generated rules come after BASE_CSS). */
function mediaBody(css: string, header: string): string {
  const start = css.lastIndexOf(header + "{");
  if (start === -1) return "";
  let depth = 0;
  for (let i = start + header.length; i < css.length; i++) {
    const ch = css.charAt(i);
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return css.slice(start + header.length + 1, i);
    }
  }
  return "";
}

const TABLET = "@media (max-width:1024px)";
const MOBILE = "@media (max-width:767px)";
const MIN_TABLET = "@media (min-width:768px)";
const TABLET_ONLY = "@media (max-width:1024px) and (min-width:768px)";

/** The rule block of one node: `.wb-doc .elementor-element[data-wb-id="id"]{...}` inside a stylesheet part. */
function ruleOf(css: string, id: string, suffix = ""): string {
  const head = '.wb-doc .elementor-element[data-wb-id="' + id + '"]' + suffix + "{";
  const at = css.indexOf(head);
  if (at === -1) return "";
  return css.slice(at + head.length, css.indexOf("}", at));
}

const view = ctxFor("view");

test("example tree: ids once, texts present, token colours resolved", () => {
  const r = renderDocument(EXAMPLE_TREE, view);
  const ids = Object.keys(EXAMPLE_TREE.nodes);
  assert.equal(ids.length, 11);
  ids.forEach((id) => assert.equal(count(r.html, 'data-wb-id="' + id + '"'), 1, id));
  assert.ok(r.html.indexOf("เว็บไซต์ที่ลูกค้าแก้เองได้") !== -1);
  assert.ok(r.html.indexOf("ติดต่อเรา") !== -1);
  assert.ok(r.html.indexOf('href="https://example.test/contact/"') !== -1);
  assert.ok(r.html.indexOf("elementor-element e-con-boxed e-flex e-con e-parent") !== -1, "Elementor container classes");
  assert.ok(r.css.indexOf("#1B2B3A") !== -1, "color.primary");
  assert.ok(r.css.indexOf("#E4572E") !== -1, "color.accent");
  assert.ok(r.css.indexOf("#F6F4EF") !== -1, "color.surface");
  assert.deepEqual(r.fontFamilies, ["Kanit", "Sarabun"]);
});

test("responsive overrides and boxed wrapper", () => {
  const r = renderDocument(EXAMPLE_TREE, view);
  assert.ok(r.css.indexOf(TABLET + "{") !== -1, "tablet media");
  assert.ok(r.css.indexOf(MOBILE + "{") !== -1, "mobile media");
  assert.ok(r.html.indexOf('<div class="e-con-inner">') !== -1);
  assert.ok(r.css.indexOf(".e-con{--container-max-width:1200px}") !== -1, "content width 1200 from the kit");
  const mobile = mediaBody(r.css, MOBILE);
  assert.ok(
    ruleOf(mobile, "a1c3e50").indexOf("--padding-top:64px;--padding-bottom:64px;--padding-left:16px;--padding-right:16px") !== -1,
    "mobile padding of the hero",
  );
  assert.ok(mobile.indexOf(".wb-doc{--wb-t-type-h1-font-size:34px") !== -1, "mobile h1 size from the token variable");
  const tablet = mediaBody(r.css, TABLET);
  assert.ok(tablet.indexOf(".wb-doc{--wb-t-type-h1-font-size:44px") !== -1, "tablet h1 size from the token variable");
  assert.ok(mobile.indexOf(".e-con{--container-max-width:767px}") !== -1);
  assert.ok(tablet.indexOf(".e-con{--container-max-width:1024px}") !== -1);
});

test("full container keeps padding and gap on itself; rows wrap on mobile; widget width", () => {
  const doc = docOf(["c1"], [
    node({ id: "c1", type: "container", children: ["w1", "w2"], style: { contentWidth: "full", direction: "row", padding: { top: 10, right: 20, bottom: 10, left: 20 }, gap: { row: 12, column: 12 } } }),
    node({ id: "w1", type: "spacer", parentId: "c1", style: { height: { value: 30, unit: "px" } }, advanced: { width: { value: 50, unit: "%" } } }),
    node({ id: "w2", type: "spacer", parentId: "c1" }),
  ]);
  const r = renderDocument(doc, view);
  assert.ok(r.html.indexOf("e-con-inner") === -1, "full container has no inner wrapper");
  const c1 = ruleOf(r.css, "c1");
  assert.ok(c1.indexOf("--padding-top:10px;--padding-bottom:10px;--padding-left:20px;--padding-right:20px") !== -1, "padding on the element");
  assert.ok(c1.indexOf("--gap:12px 12px;--row-gap:12px;--column-gap:12px") !== -1, "gap on the element");
  assert.ok(c1.indexOf("--flex-direction:row") !== -1, "row direction");
  assert.ok(c1.indexOf("--flex-wrap-mobile:wrap") !== -1, "a row is allowed to wrap on mobile");
  assert.ok(
    BASE_CSS.indexOf(MOBILE + "{.e-con.e-flex{--width:100%;--flex-wrap:var(--flex-wrap-mobile)}}") !== -1,
    "the base sheet turns the wrap on below 768px",
  );
  const w1 = ruleOf(r.css, "w1");
  assert.ok(w1.indexOf("width:var( --container-widget-width, 50% );max-width:50%;--container-widget-width:50%") !== -1, "advanced width");
  assert.ok(w1.indexOf("--spacer-size:30px") !== -1, "spacer height");
  assert.ok(r.html.indexOf("elementor-widget__width-initial elementor-widget elementor-widget-spacer") !== -1, "sized widget class");
  assert.ok(ruleOf(r.css, "w2").indexOf("width:") === -1, "a widget without advanced.width gets no width");
});

test("hidden devices produce elementor-hidden-* classes", () => {
  const doc = docOf(["c1", "c2", "c3", "c4"], [
    node({ id: "c1", type: "container", responsive: { hidden: { mobile: true } } }),
    node({ id: "c2", type: "container", responsive: { hidden: { tablet: true } } }),
    node({ id: "c3", type: "container", responsive: { hidden: { desktop: true, mobile: true } } }),
    node({ id: "c4", type: "container" }),
  ]);
  const r = renderDocument(doc, view);
  const classOf = (id: string): string => {
    const m = new RegExp('<div class="([^"]*)" data-wb-id="' + id + '"').exec(r.html);
    assert.ok(m, id);
    return m[1] as string;
  };
  assert.ok(classOf("c1").indexOf("elementor-hidden-mobile") !== -1);
  assert.ok(classOf("c1").indexOf("elementor-hidden-tablet") === -1);
  assert.ok(classOf("c2").indexOf("elementor-hidden-tablet") !== -1);
  assert.ok(classOf("c3").indexOf("elementor-hidden-desktop") !== -1 && classOf("c3").indexOf("elementor-hidden-mobile") !== -1);
  assert.ok(classOf("c4").indexOf("elementor-hidden") === -1);
  assert.ok(r.css.indexOf("@media (max-width:767px){.elementor .elementor-hidden-mobile{display:none}}") !== -1, "base rule for mobile");
  assert.ok(r.css.indexOf(".elementor .elementor-hidden-tablet{display:none}") !== -1, "base rule for tablet");
  assert.ok(r.css.indexOf(".elementor .elementor-hidden-desktop{display:none}") !== -1, "base rule for desktop");
});

const HOSTILE_DS: ResolvedDesignSystem = {
  ...EXAMPLE_DESIGN_SYSTEM,
  typography: {
    ...EXAMPLE_DESIGN_SYSTEM.typography,
    "type.evil": { fontFamily: 'Evil" } body{display:none} x{', fontWeight: 400, fontSize: { value: 16, unit: "px" } },
  },
};

function hostileDoc(): WbDocument {
  return docOf(["r1"], [
    node({ id: "r1", type: "container", children: ["h1", "t1", "b1", "i1", "i2"], style: { background: "red; background:url(x)" } }),
    node({
      id: "h1", type: "heading", parentId: "r1",
      content: { text: 'Hi <script>alert(1)</script><img src=x onerror=alert(2)><b onclick="evil()">bold</b>', link: { url: "javascript:alert(1)" } },
      style: { color: "red; background:url(x)" }, tokens: { "style.typography": "type.evil" },
    }),
    node({
      id: "t1", type: "text", parentId: "r1",
      content: { html: '<p onclick="x()">a</p><script>alert(3)</script><a href="javascript:alert(4)">l</a>' },
      style: { color: "red;}body{display:none" },
    }),
    node({ id: "b1", type: "button", parentId: "r1", content: { text: "<script>alert(5)</script>", link: { url: "javascript:alert(6)" } }, style: { background: "red; background:url(x)" } }),
    node({ id: "i1", type: "image", parentId: "r1", assets: { "content.image": { assetId: "nope", alt: '"><script>alert(7)</script>' } } }),
    node({ id: "i2", type: "image", parentId: "r1", assets: { "content.image": { assetId: "evilurl", alt: "evil" } } }),
  ]);
}

test("hostile input never reaches the output unescaped", () => {
  const ctx = ctxFor("view", HOSTILE_DS);
  const doc = hostileDoc();
  const r = renderDocument(doc, ctx);
  const page = renderPageHtml(doc, ctx, { title: '"><script>alert(9)</script>', lang: 'en"><script>' });
  // BASE_CSS and the theme reset are constants written here (they legitimately contain `display:none`): strip them
  // so the checks look at what the input could have injected.
  const stripped = (v: string): string => v.split(BASE_CSS).join("").split(HELLO_RESET_CSS).join("");
  [stripped(r.html + r.css), stripped(page)].forEach((out) => {
    assert.ok(!/<script/i.test(out), "no <script");
    assert.ok(!/onclick|onerror/i.test(out), "no event handlers");
    assert.ok(!/javascript:/i.test(out), "no javascript: URL");
    assert.ok(out.indexOf("url(x)") === -1, "no injected url()");
    assert.ok(out.indexOf("display:none") === -1, "no injected declaration");
    assert.ok(out.indexOf("body{display") === -1);
    assert.ok(out.indexOf('"}') === -1, "no quote-brace sequence");
    assert.ok(out.indexOf("{display:none") === -1);
  });
  assert.ok(r.html.indexOf("&lt;script&gt;alert(5)&lt;/script&gt;") !== -1, "button text escaped");
  assert.ok(r.html.indexOf("href=") === -1, "unsafe links are dropped");
  r.fontFamilies.forEach((f) => assert.match(f, /^[A-Za-z0-9 -]+$/));
  assert.ok(r.fontFamilies.length >= 1);
  assert.ok(page.indexOf('lang="en"') !== -1, "bad lang falls back");
});

test("edit mode embeds the bridge once, view mode never", () => {
  const edit = renderPageHtml(EXAMPLE_TREE, ctxFor("edit"), { title: "T", lang: "th" });
  assert.equal(count(edit, EDIT_BRIDGE_SCRIPT), 1);
  assert.equal(count(edit, "<script"), 1);
  assert.ok(edit.indexOf('data-wb-edit="text"') !== -1);
  assert.ok(EDIT_BRIDGE_SCRIPT.indexOf("</script") === -1);
  const v = renderPageHtml(EXAMPLE_TREE, view, { title: "T", lang: "th", noindex: true });
  assert.equal(count(v, "<script"), 0);
  assert.equal(count(v, "__wbBridge"), 0);
  assert.ok(v.indexOf('data-wb-edit') === -1);
  assert.ok(v.indexOf('<meta name="robots" content="noindex, nofollow">') !== -1);
  assert.ok(v.startsWith("<!DOCTYPE html>"));
  assert.ok(v.indexOf('<meta charset="utf-8">') !== -1 && v.indexOf('name="viewport"') !== -1);
  assert.ok(v.indexOf("https://fonts.googleapis.com/css2?family=Kanit:wght@") !== -1);
  assert.ok(v.indexOf("family=Sarabun:wght@400") !== -1);
});

test("deterministic: same input gives identical strings", () => {
  const a = renderPageHtml(EXAMPLE_TREE, view, { title: "T", lang: "th" });
  const b = renderPageHtml(JSON.parse(JSON.stringify(EXAMPLE_TREE)) as WbDocument, view, { title: "T", lang: "th" });
  assert.equal(a, b);
  const x = renderDocument(EXAMPLE_TREE, ctxFor("edit"));
  const y = renderDocument(EXAMPLE_TREE, ctxFor("edit"));
  assert.deepEqual(x, y);
});

test("missing asset renders the placeholder, present asset renders the image", () => {
  const doc = docOf(["i1", "i2"], [
    node({ id: "i1", type: "image", assets: { "content.image": { assetId: "missing", alt: "Team photo" } } }),
    node({ id: "i2", type: "image", assets: { "content.image": { assetId: "asset0001", alt: "Meeting" } } }),
  ]);
  const r = renderDocument(doc, view);
  assert.ok(r.html.indexOf('<div class="wb-placeholder" role="img" aria-label="Team photo">Team photo</div>') !== -1);
  assert.equal(count(r.html, "<img "), 1);
  assert.ok(r.html.indexOf('src="https://example.test/wp-content/uploads/hero.jpg"') !== -1);
  assert.ok(r.html.indexOf('alt="Meeting"') !== -1);
});

function unesc(v: string): string {
  return v.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
}

test("buildHeadLinks equals the stylesheet links of renderPageHtml", () => {
  const detail = renderDocumentDetail(EXAMPLE_TREE, view);
  const links = buildHeadLinks(detail);
  assert.ok(links.length >= 2);
  links.forEach((l) => assert.ok(/^https:\/\/(fonts\.googleapis\.com\/css2\?|cdnjs\.cloudflare\.com\/ajax\/libs\/font-awesome\/)/.test(l), l));
  const html = renderPageHtml(EXAMPLE_TREE, view, { title: "T", lang: "th" });
  const found: string[] = [];
  const re = /<link rel="stylesheet" data-wb-link href="([^"]*)">/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) found.push(unesc(m[1]));
  assert.deepEqual(found, links);
  assert.equal(count(html, 'rel="stylesheet"'), links.length);
  assert.deepEqual(buildHeadLinks({ fontFamilies: [], fontWeights: {}, usesIcons: false }), []);
  const icons = buildHeadLinks({ fontFamilies: ["Open Sans"], fontWeights: { "Open Sans": [700, 400] }, usesIcons: true });
  assert.deepEqual(icons, [
    "https://fonts.googleapis.com/css2?family=Open+Sans:wght@400;700&display=swap",
    "https://cdnjs.cloudflare.com/ajax/libs/font-awesome/5.15.3/css/all.min.css",
  ]);
});

test("style elements: wb-reset and wb-css once in both modes, wb-edit only in edit mode", () => {
  (["view", "edit"] as const).forEach((mode) => {
    const html = renderPageHtml(EXAMPLE_TREE, ctxFor(mode), { title: "T", lang: "th" });
    assert.equal(count(html, '<style id="wb-reset">'), 1, mode);
    assert.equal(count(html, '<style id="wb-css">'), 1, mode);
    assert.equal(count(html, 'id="wb-reset"'), 1, mode);
    assert.equal(count(html, 'id="wb-css"'), 1, mode);
    assert.equal(count(html, "<style"), mode === "edit" ? 3 : 2, mode);
    assert.equal(count(html, 'id="wb-edit"'), mode === "edit" ? 1 : 0, mode);
    assert.ok(html.indexOf("<body>") !== -1, "body is a plain tag");
    assert.ok(html.indexOf('<div data-elementor-type="wp-page" data-elementor-id="0" class="elementor wb-doc">') !== -1, "document wrapper");
    // the reset sits in its own sheet, so the editor can swap the document sheet alone
    const css = /<style id="wb-css">([\s\S]*?)<\/style>/.exec(html);
    assert.ok(css);
    assert.equal((css[1] as string).indexOf(HELLO_RESET_CSS), -1, "document sheet does not contain the reset");
    assert.ok((css[1] as string).indexOf(BASE_CSS) === 0, "document sheet starts with the base sheet");
    assert.ok(html.indexOf('<style id="wb-reset">' + HELLO_RESET_CSS + "</style>") !== -1);
  });
});

test("edit mode: exactly one script, byte for byte the bridge; view mode: none", () => {
  const edit = renderPageHtml(EXAMPLE_TREE, ctxFor("edit"), { title: "T", lang: "th" });
  assert.equal(count(edit, "<script"), 1);
  assert.equal(count(edit, "</script>"), 1);
  const start = edit.indexOf("<script>") + "<script>".length;
  const content = edit.slice(start, edit.indexOf("</script>"));
  assert.equal(content, EDIT_BRIDGE_SCRIPT);
  assert.equal(createHash("sha256").update(content, "utf8").digest("base64"), createHash("sha256").update(EDIT_BRIDGE_SCRIPT, "utf8").digest("base64"));
  const v = renderPageHtml(EXAMPLE_TREE, ctxFor("view"), { title: "T", lang: "th" });
  assert.equal(count(v, "<script"), 0);
});

test("bridge source: replace handler, allowed link prefixes, same-origin messaging", () => {
  assert.ok(EDIT_BRIDGE_SCRIPT.indexOf('d.type === "replace"') !== -1);
  assert.ok(EDIT_BRIDGE_SCRIPT.indexOf("https://fonts.googleapis.com/css2?") !== -1);
  assert.ok(EDIT_BRIDGE_SCRIPT.indexOf("https://cdnjs.cloudflare.com/ajax/libs/font-awesome/") !== -1);
  assert.ok(EDIT_BRIDGE_SCRIPT.indexOf("style") !== -1 && EDIT_BRIDGE_SCRIPT.indexOf("wb-css") !== -1);
  assert.ok(EDIT_BRIDGE_SCRIPT.indexOf("data-wb-link") !== -1);
  assert.ok(EDIT_BRIDGE_SCRIPT.indexOf('"*"') === -1, "no wildcard target origin");
  assert.ok(EDIT_BRIDGE_SCRIPT.indexOf("postMessage(msg, location.origin)") !== -1);
  assert.ok(EDIT_BRIDGE_SCRIPT.indexOf("e.origin !== location.origin") !== -1);
  assert.ok(EDIT_BRIDGE_SCRIPT.indexOf("e.source !== parentWin") !== -1);
  assert.doesNotThrow(() => new Function(EDIT_BRIDGE_SCRIPT), "bridge parses");
  assert.ok(EDIT_BRIDGE_SCRIPT.indexOf("`") === -1 && EDIT_BRIDGE_SCRIPT.indexOf("${") === -1);
});

test("kit variables on .wb-doc; a token-linked heading uses var() references, a device override writes literal sizes", () => {
  const doc = docOf(["h1", "h2"], [
    node({ id: "h1", type: "heading", content: { text: "Linked" }, tokens: { "style.typography": "type.h1" } }),
    node({
      id: "h2", type: "heading", content: { text: "Overridden" }, tokens: { "style.typography": "type.h1" },
      responsive: { mobile: { style: { typography: { fontSize: { value: 18, unit: "px" } } } } },
    }),
  ]);
  const r = renderDocument(doc, view);
  const root = ruleOf(r.css.replace(".wb-doc{", '.wb-doc .elementor-element[data-wb-id="root"]{'), "root");
  assert.ok(root.indexOf("--wb-c-primary:#1B2B3A") !== -1, "colour variable");
  assert.ok(root.indexOf("--wb-c-accent:#E4572E") !== -1);
  assert.ok(root.indexOf("--wb-t-type-h1-font-size:56px") !== -1, "typography variable");
  assert.ok(root.indexOf("--wb-t-type-h1-line-height:1.15em") !== -1);
  assert.ok(root.indexOf("--wb-t-type-body-font-size:16px") !== -1);
  assert.ok(mediaBody(r.css, TABLET).indexOf(".wb-doc{--wb-t-type-h1-font-size:44px}") !== -1, "tablet size lives in the variable");
  assert.ok(mediaBody(r.css, MOBILE).indexOf("--wb-t-type-h1-font-size:34px") !== -1, "mobile size lives in the variable");

  const linked = ruleOf(r.css, "h1", " .elementor-heading-title");
  assert.ok(linked.indexOf("font-size:var(--wb-t-type-h1-font-size)") !== -1, "linked heading references the variable");
  assert.ok(linked.indexOf("font-family:var(--wb-t-type-h1-font-family), Sans-serif") !== -1);
  assert.ok(!/font-size:\d/.test(linked), "no literal size on a linked heading");

  const literal = ruleOf(r.css, "h2", " .elementor-heading-title");
  assert.ok(literal.indexOf("var(--wb-t-") === -1, "overridden heading does not reference the variables");
  assert.ok(literal.indexOf("font-size:56px") !== -1, "desktop size is literal");
  assert.ok(ruleOf(mediaBody(r.css, MOBILE), "h2", " .elementor-heading-title").indexOf("font-size:18px") !== -1, "mobile size is literal");
});

test("container width and boxedWidth: desktop in min-width 768, tablet in 768-1024, mobile in max-width 767", () => {
  const px = (n: number) => ({ value: n, unit: "px" });
  const doc = docOf(["f1", "b1"], [
    node({
      id: "f1", type: "container", style: { contentWidth: "full", width: px(800) },
      responsive: { tablet: { style: { width: px(600) } }, mobile: { style: { width: px(400) } } },
    }),
    node({
      id: "b1", type: "container", style: { contentWidth: "boxed", boxedWidth: px(900) },
      responsive: { tablet: { style: { boxedWidth: px(700) } }, mobile: { style: { boxedWidth: px(500) } } },
    }),
  ]);
  const r = renderDocument(doc, view);
  const minTablet = mediaBody(r.css, MIN_TABLET);
  const tabletOnly = mediaBody(r.css, TABLET_ONLY);
  const mobile = mediaBody(r.css, MOBILE);
  assert.ok(ruleOf(minTablet, "f1").indexOf("--width:800px") !== -1, "full desktop");
  assert.ok(ruleOf(tabletOnly, "f1").indexOf("--width:600px") !== -1, "full tablet");
  assert.ok(ruleOf(mobile, "f1").indexOf("--width:400px") !== -1, "full mobile");
  assert.ok(ruleOf(minTablet, "b1").indexOf("--content-width:900px") !== -1, "boxed desktop");
  assert.ok(ruleOf(tabletOnly, "b1").indexOf("--content-width:700px") !== -1, "boxed tablet");
  assert.ok(ruleOf(mobile, "b1").indexOf("--content-width:500px") !== -1, "boxed mobile");
  // the plain desktop and tablet blocks never carry the width
  const plainDesktop = ruleOf(r.css.slice(0, r.css.indexOf("@media", r.css.indexOf(".wb-placeholder{"))), "f1");
  assert.ok(plainDesktop.indexOf("--width:") === -1, "desktop width is only inside the min-width block");
  assert.ok(ruleOf(mediaBody(r.css, TABLET), "f1").indexOf("--width:") === -1, "tablet width is only inside the 768-1024 block");
});

test("container classes: boxed has e-con-inner, full does not; root is e-parent, nested is e-child", () => {
  const doc = docOf(["b1", "f1"], [
    node({ id: "b1", type: "container", children: ["n1"], style: { contentWidth: "boxed" } }),
    node({ id: "n1", type: "container", parentId: "b1", style: { contentWidth: "full" } }),
    node({ id: "f1", type: "container", children: ["n2"], style: { contentWidth: "full" } }),
    node({ id: "n2", type: "container", parentId: "f1", style: { contentWidth: "boxed" } }),
  ]);
  const r = renderDocument(doc, view);
  const classOf = (id: string): string => {
    const m = new RegExp('<div class="([^"]*)" data-wb-id="' + id + '"').exec(r.html);
    assert.ok(m, id);
    return m[1] as string;
  };
  assert.equal(classOf("b1"), "elementor-element e-con-boxed e-flex e-con e-parent");
  assert.equal(classOf("n1"), "elementor-element e-con-full e-flex e-con e-child");
  assert.equal(classOf("f1"), "elementor-element e-con-full e-flex e-con e-parent");
  assert.equal(classOf("n2"), "elementor-element e-con-boxed e-flex e-con e-child");
  assert.equal(count(r.html, '<div class="e-con-inner">'), 2, "one inner wrapper per boxed container");
  assert.ok(r.html.indexOf('data-wb-type="container"><div class="e-con-inner"><div class="elementor-element e-con-full') !== -1, "full child sits inside the boxed inner");
  assert.ok(r.html.indexOf('data-wb-id="n1" data-wb-type="container"></div>') !== -1, "full container renders no inner wrapper");
});

test("button: with a link it is elementor-button-link with an href; without one it is role=button and has no href", () => {
  const doc = docOf(["b1", "b2"], [
    node({ id: "b1", type: "button", content: { text: "Go", link: { url: "https://example.test/go/" } } }),
    node({ id: "b2", type: "button", content: { text: "Nothing" } }),
  ]);
  const r = renderDocument(doc, view);
  const anchorOf = (text: string): string => {
    const m = new RegExp('<a class="[^"]*"[^>]*><span class="elementor-button-content-wrapper"><span class="elementor-button-text">' + text).exec(r.html);
    assert.ok(m, text);
    return m[0];
  };
  const linked = anchorOf("Go");
  assert.ok(/class="[^"]*\belementor-button-link\b/.test(linked));
  assert.ok(linked.indexOf('href="https://example.test/go/"') !== -1);
  assert.ok(linked.indexOf("role=") === -1);
  const bare = anchorOf("Nothing");
  assert.ok(bare.indexOf("elementor-button-link") === -1);
  assert.ok(bare.indexOf('role="button"') !== -1);
  assert.ok(bare.indexOf("href=") === -1);
});

test("icon box: with an icon it gets view, position and mobile-position classes; without, none and no icon element; description only when set", () => {
  const withIcon = node({
    id: "i1", type: "icon-box",
    content: { icon: { value: "fas fa-bolt", library: "fa-solid" }, title: "Fast", description: "Loads quickly" },
  });
  const noIcon = node({ id: "i2", type: "icon-box", content: { title: "Plain", description: "" } });
  const tablet = node({
    id: "i3", type: "icon-box", content: { icon: { value: "fas fa-bolt", library: "fa-solid" }, title: "T" },
    style: { position: "inline-start" }, responsive: { tablet: { style: { position: "inline-end" } }, mobile: { style: { position: "inline-start" } } },
  });
  const r = renderDocument(docOf(["i1", "i2", "i3"], [withIcon, noIcon, tablet]), view);
  const classOf = (id: string): string => {
    const m = new RegExp('<div class="([^"]*)" data-wb-id="' + id + '"').exec(r.html);
    assert.ok(m, id);
    return m[1] as string;
  };
  const part = (id: string, next: string): string => {
    const a = r.html.indexOf('data-wb-id="' + id + '"');
    const b = next ? r.html.indexOf('data-wb-id="' + next + '"') : r.html.length;
    return r.html.slice(a, b);
  };
  const c1 = classOf("i1");
  assert.ok(c1.indexOf("elementor-view-default") !== -1);
  assert.ok(c1.indexOf("elementor-position-block-start") !== -1, "default position");
  assert.ok(c1.indexOf("elementor-mobile-position-block-start") !== -1, "default mobile position");
  assert.ok(c1.indexOf("elementor-tablet-position") === -1, "no tablet class without a tablet value");
  assert.ok(part("i1", "i2").indexOf('<div class="elementor-icon-box-icon"><span class="elementor-icon"><i class="fas fa-bolt"') !== -1);
  assert.ok(part("i1", "i2").indexOf('<p class="elementor-icon-box-description">Loads quickly</p>') !== -1);

  const c2 = classOf("i2");
  assert.ok(c2.indexOf("elementor-view-default") === -1);
  assert.ok(c2.indexOf("elementor-position-") === -1);
  assert.ok(c2.indexOf("elementor-mobile-position-") === -1);
  assert.ok(part("i2", "i3").indexOf("elementor-icon-box-icon") === -1, "no icon element");
  assert.ok(part("i2", "i3").indexOf("elementor-icon-box-description") === -1, "empty description renders no <p>");

  const c3 = classOf("i3");
  assert.ok(c3.indexOf("elementor-position-inline-start") !== -1);
  assert.ok(c3.indexOf("elementor-tablet-position-inline-end") !== -1);
  assert.ok(c3.indexOf("elementor-mobile-position-inline-start") !== -1);
});

test("spacer: --spacer-size is 20px when no height is set, the designed height otherwise", () => {
  const doc = docOf(["s1", "s2"], [
    node({ id: "s1", type: "spacer" }),
    node({ id: "s2", type: "spacer", style: { height: { value: 64, unit: "px" } }, responsive: { mobile: { style: { height: { value: 24, unit: "px" } } } } }),
  ]);
  const r = renderDocument(doc, view);
  assert.ok(ruleOf(r.css, "s1").indexOf("--spacer-size:20px") !== -1);
  assert.ok(ruleOf(r.css, "s2").indexOf("--spacer-size:64px") !== -1);
  assert.ok(ruleOf(mediaBody(r.css, MOBILE), "s2").indexOf("--spacer-size:24px") !== -1);
  assert.ok(r.html.indexOf('<div class="elementor-spacer"><div class="elementor-spacer-inner"></div></div>') !== -1);
});

test("hidden devices on a widget add the same classes", () => {
  const doc = docOf(["s1"], [node({ id: "s1", type: "spacer", responsive: { hidden: { desktop: true, tablet: true, mobile: true } } })]);
  const r = renderDocument(doc, view);
  assert.ok(r.html.indexOf('class="elementor-element elementor-hidden-desktop elementor-hidden-tablet elementor-hidden-mobile elementor-widget elementor-widget-spacer"') !== -1);
});

test("page: wb-reset and wb-css exactly once, wb-edit only in edit mode, plain <body>", () => {
  const v = renderPageHtml(EXAMPLE_TREE, ctxFor("view"), { title: "T", lang: "th" });
  const e = renderPageHtml(EXAMPLE_TREE, ctxFor("edit"), { title: "T", lang: "th" });
  [v, e].forEach((html) => {
    assert.equal(count(html, 'id="wb-reset"'), 1);
    assert.equal(count(html, 'id="wb-css"'), 1);
    assert.equal(count(html, "<body>"), 1);
  });
  assert.equal(count(v, 'id="wb-edit"'), 0);
  assert.equal(count(e, 'id="wb-edit"'), 1);
  assert.ok(e.indexOf('<style id="wb-edit">') !== -1);
  // order: reset, then the document sheet, then the editor chrome
  assert.ok(e.indexOf('id="wb-reset"') < e.indexOf('id="wb-css"') && e.indexOf('id="wb-css"') < e.indexOf('id="wb-edit"'));
  const doc = renderDocument(EXAMPLE_TREE, view);
  assert.equal(v.indexOf(HELLO_RESET_CSS) < v.indexOf(doc.css), true);
  assert.equal(doc.css.indexOf(HELLO_RESET_CSS), -1, "document sheet does not contain the reset");
  assert.ok(v.indexOf('<style id="wb-css">' + doc.css + "</style>") !== -1, "document sheet is exactly renderDocument().css");
});

test("video renders a ratio block with the node id, escaped id text, no iframe and no external image", () => {
  const doc = docOf(["v1", "v2"], [
    node({ id: "v1", type: "video", content: { youtubeUrl: "https://youtu.be/dQw4w9WgXcQ", aspect: "4:3" } }),
    node({ id: "v2", type: "video", content: { youtubeUrl: "https://www.youtube.com/watch?v=<b>nope</b>" } }),
  ]);
  const r = renderDocument(doc, view);
  assert.ok(r.html.indexOf('data-wb-id="v1"') !== -1);
  assert.ok(r.html.indexOf('data-wb-type="video"') !== -1);
  assert.ok(r.html.indexOf("elementor-widget-video") !== -1);
  assert.ok(r.html.indexOf("youtube.com dQw4w9WgXcQ") !== -1);
  assert.ok(r.css.indexOf("aspect-ratio:4 / 3") !== -1);
  assert.equal(r.html.indexOf("<iframe"), -1);
  assert.equal(r.html.indexOf("<img"), -1);
  assert.equal(r.html.indexOf("http"), -1);
  assert.equal(r.html.indexOf("<b>"), -1);
  // the video CSS adds no raw hex colour
  const videoCss = r.css.split("}").filter((rule) => rule.indexOf(".wb-video") !== -1).join("}");
  assert.ok(videoCss.length > 0);
  assert.equal(/#[0-9a-fA-F]{3,8}\b/.test(videoCss), false);
});
