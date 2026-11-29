/** Run: npx tsx src/lib/website-builder/generate/generate.test.ts */
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { compileSite } from "../elementor/site";
import type { SiteInput } from "../elementor/site-types";
import { EXAMPLE_CAPS } from "../elementor/fixtures";
import type { AssetMap, LinkMap } from "../elementor/types";
import { resolveDesignSystem } from "../design-system-resolve";
import type { DesignTokens } from "../design-library-types";
import { validateDocument } from "../tree/validate-tree";
import { PROJECT_LANGUAGES, SITE_TYPES } from "../types";
import type { CompanyProfileDto } from "../types";
import { generateSite, pagesFor, pickLayout } from "./index";
import type { GenerateInput, GenerateResult } from "./index";

const EMPTY: DesignTokens = {
  title: "", tagline: "", theme: null, overview: "", colors: [], fonts: [], typeScale: [], spacing: [], radius: [],
  density: "", sectionGap: "", elementGap: "", sections: [],
};
const DARK: DesignTokens = {
  ...EMPTY, theme: "dark", density: "compact",
  colors: [{ name: "Brand", value: "hsl(200 70% 40%)", token: "", role: "Accent" }],
};

const PROFILE: CompanyProfileDto = {
  customerId: "c1",
  businessSummary: "We build handmade ceramic tableware in small batches.",
  services: ["Custom mugs", "Dinner sets", "Glaze workshops"],
  targetAudience: "Cafes and restaurants",
  toneOfVoice: "warm",
  sellingPoints: ["Food safe glazes", "Made to order", "Free sample"],
  brandColors: [], brandFonts: [], logoAssetId: null, sourceNotes: "", sourceUrls: [], analyzedAt: null, updatedAt: null,
};

const pageIdFor = (k: string) => `cm4${k}001`;
const sha = (s: string) => `sha256:${createHash("sha256").update(s).digest("hex")}`;

function base(over: Partial<GenerateInput> = {}): GenerateInput {
  return {
    projectName: "Clay Studio", siteType: "company", language: "en", profile: PROFILE,
    ds: resolveDesignSystem(EMPTY, {}), tokens: EMPTY, idSeed: "seed-1", pageIdFor, ...over,
  };
}

function compile(r: GenerateResult, input: GenerateInput, images: string[] = []) {
  const links: Record<string, string> = {};
  const seo: Record<string, never> = {} as never;
  for (const p of r.pages) {
    links[p.doc.pageId] = `https://example.test/${p.slug}/`;
    (seo as Record<string, unknown>)[p.doc.pageId] = p.seo;
  }
  const assets: Record<string, { attachmentId: number; url: string; alt?: string }> = {};
  images.forEach((id, i) => { assets[id] = { attachmentId: 10 + i, url: `https://example.test/${id}.jpg` }; });
  const site: SiteInput = {
    projectId: "proj0001", packageId: "pkg0001", deploymentId: "dep0001", compilerVersion: "0.1.0",
    target: { siteUrl: "https://example.test", mode: "final" },
    pages: r.pages.map((p) => ({ doc: p.doc })),
    designSystem: input.ds,
    assets: assets as AssetMap,
    assetFiles: images.map((id) => ({ assetId: id, sha256: sha(id) as never, decorative: false })),
    links: links as LinkMap,
    caps: EXAMPLE_CAPS,
    designMd: "# Design\n",
    frontPage: pageIdFor("home"),
    seo: seo as never,
    navigation: r.navigation,
  };
  return compileSite(site);
}

test("every site type and language: 0 validation errors and compileSite ok", () => {
  for (const t of SITE_TYPES) {
    for (const language of PROJECT_LANGUAGES) {
      const input = base({ siteType: t.value, language });
      const r = generateSite(input);
      assert.deepEqual(r.pages.map((p) => p.key), pagesFor(t.value), `${t.value}/${language} pages`);
      for (const p of r.pages) {
        const v = validateDocument(p.doc as never);
        assert.equal(v.errorCount, 0, `${t.value}/${language}/${p.key}: ${JSON.stringify(v.issues.filter((i) => i.severity === "error"))}`);
        assert.equal(p.doc.pageId, pageIdFor(p.key));
      }
      const pkg = compile(r, input);
      assert.equal(pkg.ok, true, `${t.value}/${language}: ${JSON.stringify(pkg.issues.slice(0, 5))}`);
    }
  }
});

test("pages: home, about, contact always; services or products; slugs are Latin", () => {
  for (const t of SITE_TYPES) {
    const keys = pagesFor(t.value);
    for (const k of ["home", "about", "contact"]) assert.ok(keys.indexOf(k as never) >= 0, `${t.value} ${k}`);
    assert.ok(keys.indexOf("services") >= 0 || keys.indexOf("products") >= 0);
  }
  const r = generateSite(base({ siteType: "ecommerce", language: "both" }));
  for (const p of r.pages) assert.match(p.slug, /^[a-z0-9-]{1,80}$/);
  assert.equal(r.pages.filter((p) => p.isHome).length, 1);
  assert.equal(r.pages[0].isHome, true);
});

test("deterministic", () => {
  const a = JSON.stringify(generateSite(base({ tokens: DARK })));
  const b = JSON.stringify(generateSite(base({ tokens: DARK })));
  assert.equal(a, b);
  assert.notEqual(a, JSON.stringify(generateSite(base({ tokens: DARK, idSeed: "seed-2" }))));
});

test("layout family from tokens, explicit layout wins", () => {
  assert.equal(pickLayout(EMPTY), "centred");
  assert.equal(pickLayout(DARK), "bold");
  assert.equal(pickLayout({ ...EMPTY, theme: "light", density: "compact" }), "split");
  assert.equal(pickLayout(undefined), "centred");
  assert.equal(generateSite(base({ tokens: DARK })).layout, "bold");
  assert.equal(generateSite(base({ tokens: DARK, layout: "split" })).layout, "split");
  for (const layout of ["centred", "split", "bold"] as const) {
    const input = base({ layout, siteType: "portfolio" });
    assert.equal(compile(generateSite(input), input).ok, true, layout);
  }
});

test("no image node without an asset; images appear when supplied", () => {
  const none = generateSite(base({ siteType: "portfolio" }));
  for (const p of none.pages) for (const id of Object.keys(p.doc.nodes)) assert.notEqual(p.doc.nodes[id].type, "image");
  const input = base({ siteType: "portfolio", layout: "split", images: [{ assetId: "asset0001", alt: "Studio" }], logoAssetId: "logo0001" });
  const r = generateSite(input);
  const imgs = r.pages.flatMap((p) => Object.keys(p.doc.nodes).map((id) => p.doc.nodes[id])).filter((n) => n.type === "image");
  assert.ok(imgs.length > 0);
  for (const n of imgs) assert.ok(n.assets["content.image"].assetId);
  assert.equal(compile(r, input, ["asset0001", "logo0001"]).ok, true);
});

test("node ids: 7 lowercase hex, unique across the whole site", () => {
  const r = generateSite(base({ siteType: "ecommerce", language: "both" }));
  const seen = new Set<string>();
  for (const p of r.pages) {
    for (const id of Object.keys(p.doc.nodes)) {
      assert.match(id, /^[0-9a-f]{7}$/);
      assert.ok(!seen.has(id), `duplicate ${id}`);
      seen.add(id);
    }
  }
});

test("profile texts appear in the trees", () => {
  const r = generateSite(base());
  const all = JSON.stringify(r.pages.map((p) => p.doc.nodes));
  for (const s of ["Clay Studio", "Custom mugs", "Dinner sets", "Food safe glazes", "handmade ceramic tableware", "Cafes and restaurants"]) {
    assert.ok(all.indexOf(s) >= 0, s);
  }
});

test("empty profile gives bracketed placeholders and still compiles", () => {
  for (const language of PROJECT_LANGUAGES) {
    const input = base({ profile: null, language, projectName: "" });
    const r = generateSite(input);
    const all = JSON.stringify(r.pages.map((p) => p.doc.nodes));
    assert.ok(all.indexOf("[") >= 0);
    assert.equal(compile(r, input).ok, true, language);
    for (const p of r.pages) {
      assert.ok(p.seo.metadesc.startsWith("["), `${p.key} metadesc`);
      assert.ok(p.seo.focuskw.startsWith("["), `${p.key} focuskw`);
    }
  }
  const th = JSON.stringify(generateSite(base({ profile: null, language: "th" })).pages[0].doc.nodes);
  assert.ok(th.indexOf("[ชื่อรายการ") >= 0 || th.indexOf("[ชื่อบริการ") >= 0);
});

test("SEO limits, links and navigation", () => {
  const r = generateSite(base({ siteType: "company", language: "th", projectName: "A very long company name that goes on and on and on and on forever" }));
  for (const p of r.pages) {
    assert.ok(Array.from(p.seo.title).length <= 60, p.seo.title);
    assert.ok(Array.from(p.seo.metadesc).length <= 155);
    assert.ok(p.seo.focuskw.length > 0);
    assert.ok(p.doc.settings.title.length <= 120);
  }
  assert.deepEqual(r.navigation.map((m) => m.key), ["primary", "footer"]);
  for (const m of r.navigation) assert.equal(m.items.length, r.pages.length);
  const buttons = r.pages.flatMap((p) => Object.keys(p.doc.nodes).map((id) => p.doc.nodes[id])).filter((n) => n.type === "button");
  assert.ok(buttons.length > 0);
  for (const n of buttons) assert.ok((n.content.link as { pageId?: string }).pageId?.indexOf("cm4") === 0);
});

test("responsive: rows stack on mobile; sections shrink padding on mobile", () => {
  const r = generateSite(base());
  for (const p of r.pages) {
    for (const id of Object.keys(p.doc.nodes)) {
      const n = p.doc.nodes[id];
      if (n.type === "container" && (n.style as { direction?: string }).direction === "row") {
        assert.equal((n.responsive.mobile?.style as { direction?: string } | undefined)?.direction, "column");
      }
      if (n.parentId === null) assert.equal(n.tokens["responsive.mobile.style.padding"], "space.block");
    }
  }
});

test("a different design system changes nothing in the trees", () => {
  const a = generateSite(base());
  const ds2 = resolveDesignSystem(DARK, { headingFont: "Kanit", colors: { background: "#FAF7F2" } });
  const b = generateSite(base({ ds: ds2 }));
  assert.equal(JSON.stringify(a), JSON.stringify(b));
});

test("no colour, font or spacing literal in any tree", () => {
  const r = generateSite(base({ siteType: "blog", language: "both" }));
  const text = JSON.stringify(r.pages.map((p) => p.doc.nodes));
  assert.ok(!/#[0-9a-fA-F]{3,8}"/.test(text));
  assert.ok(!/"fontFamily"|"fontSize"/.test(text));
});

test("header: first root of every page of every layout, footer last, canvas template, links resolve", () => {
  for (const layout of ["centred", "split", "bold"] as const) {
    for (const t of SITE_TYPES) {
      for (const logo of [undefined, "logo0001"]) {
        const input = base({ siteType: t.value, layout, logoAssetId: logo });
        const r = generateSite(input);
        const ids = new Set(r.pages.map((p) => p.doc.pageId));
        for (const p of r.pages) {
          const where = `${layout}/${t.value}/${p.key}`;
          assert.equal(p.doc.settings.template, "elementor_canvas", where);
          const first = p.doc.nodes[p.doc.roots[0]];
          assert.equal(first.type, "container", where);
          assert.equal(first.content.htmlTag, "header", where);
          assert.equal(p.doc.nodes[p.doc.roots[p.doc.roots.length - 1]].content.htmlTag, "footer", where);
          assert.equal(p.doc.roots.filter((id) => p.doc.nodes[id].content.htmlTag === "header").length, 1, where);
          // Everything under the header: texts link to real pages of the site, the contact button is last.
          const under: string[] = [];
          const walk = (id: string) => { under.push(id); p.doc.nodes[id].children.forEach(walk); };
          walk(first.id);
          const links = under.map((id) => p.doc.nodes[id]).filter((n) => n.content.link);
          assert.ok(links.length >= r.pages.length, where);
          for (const n of links) assert.ok(ids.has((n.content.link as { pageId: string }).pageId), `${where} link`);
          const homeLinks = links.filter((n) => (n.content.link as { pageId: string }).pageId === pageIdFor("home"));
          assert.ok(homeLinks.length >= 2, `${where} brand + home item`);
          assert.equal(under.map((id) => p.doc.nodes[id]).filter((n) => n.type === "button").length, 1, where);
          assert.equal(under.map((id) => p.doc.nodes[id]).filter((n) => n.type === "image").length, logo ? 1 : 0, where);
          // The first item after the brand is the home page, then the pages in the footer's order.
          const texts = under.map((id) => p.doc.nodes[id]).filter((n) => n.type === "heading" && n.content.link);
          assert.equal(texts.length, logo ? r.pages.length : r.pages.length + 1, where);
          const v = validateDocument(p.doc as never);
          assert.equal(v.errorCount, 0, where);
        }
      }
    }
  }
});

test("header: only design tokens, wraps, stacks on mobile; header nodes are deterministic", () => {
  const r = generateSite(base());
  const doc = r.pages[1].doc;
  const root = doc.nodes[doc.roots[0]];
  assert.equal(root.tokens["style.padding"], "space.block");
  assert.equal(root.tokens["responsive.mobile.style.padding"], "space.block");
  const text = JSON.stringify(doc.roots[0] && root);
  assert.ok(!/#[0-9a-fA-F]{3,8}"/.test(text));
  const row = doc.nodes[root.children[0]];
  assert.equal((row.style as { wrap?: string }).wrap, "wrap");
  assert.equal((row.responsive.mobile?.style as { direction?: string } | undefined)?.direction, "column");
  const a = JSON.stringify(generateSite(base()).pages.map((p) => p.doc.roots.concat(Object.keys(p.doc.nodes))));
  const b = JSON.stringify(generateSite(base()).pages.map((p) => p.doc.roots.concat(Object.keys(p.doc.nodes))));
  assert.equal(a, b);
});

test("compileSite output: every page is compiled with the elementor_canvas template", () => {
  const input = base({ siteType: "company", language: "both" });
  const r = generateSite(input);
  const pkg = compile(r, input);
  assert.equal(pkg.ok, true, JSON.stringify(pkg.issues.slice(0, 5)));
  if (!pkg.ok) throw new Error("unreachable");
  const pageFiles = pkg.files.filter((f) => f.path.indexOf("pages/") === 0);
  assert.equal(pageFiles.length, r.pages.length);
  for (const f of pageFiles) assert.equal(JSON.parse(f.text).template, "elementor_canvas", f.path);
});
