import test from "node:test";
import assert from "node:assert/strict";
import { buildPageBuildPrompt, buildSitePlanPrompt } from "./build-prompts";
import type { PageBuildPromptInput, SitePlanPromptInput } from "./build-prompts";
import type { ProfileLite } from "./prompts";

const profile = {
  businessSummary: "A noodle shop",
  services: [],
  targetAudience: "",
  toneOfVoice: "",
  sellingPoints: [],
  brandColors: [],
  brandFonts: [],
} as unknown as ProfileLite;

const planInput: SitePlanPromptInput = {
  language: "en",
  projectName: "Noodles",
  siteType: "restaurant",
  brief: "A noodle shop",
  profile,
  sourcesText: "## [S1] Menu\nSoup",
  sourcesTruncated: false,
  figma: "",
  note: "",
  assets: [],
  channelKinds: [],
  videoCount: 0,
  contact: "",
  imageLabels: [],
};

const pageInput: PageBuildPromptInput = {
  language: "en",
  projectName: "Noodles",
  profile,
  page: { key: "home", title: "Home", slug: "", purpose: "Landing", sections: [{ role: "hero", brief: "Hero", sourceRefs: ["S1"], assetIds: [] }] },
  pages: [{ key: "home", title: "Home" }],
  nav: ["home"],
  styleNotes: "",
  sourcesText: "## [S1] Menu\nSoup",
  figma: "",
  note: "",
  assets: [],
  channelKinds: [],
  videos: [],
  contact: "",
  imageLabels: [],
};

const CROP = /page-design-part<N>-photo<M>/;
const MENU_RULE = /one page for each item of the design menu/;

for (const [label, extra] of [["no pageMode", {}], ["single", { pageMode: "single" as const }]] as const) {
  test(`site plan, ${label}: single-page screenshot rules, no menu wording`, () => {
    const p = buildSitePlanPrompt({ ...planInput, ...extra, menu: ["Home", "Products"] });
    assert.match(p.system, /they are the design to rebuild/);
    assert.match(p.system, /keep one long design on one page/);
    assert.match(p.system, /nav lists the page keys of the main menu, in order/);
    assert.doesNotMatch(p.system, MENU_RULE);
    assert.doesNotMatch(p.system, /the design of the home page/);
    assert.doesNotMatch(p.system, /in the order of the design menu/);
    assert.match(p.system, CROP);
    // The menu data block is only sent in menu mode, even when a menu is given.
    assert.doesNotMatch(p.user, /design-menu/);
  });
}

test("site plan, menu mode: menu rules and the design-menu data block", () => {
  const p = buildSitePlanPrompt({ ...planInput, pageMode: "menu", menu: ["Home", "Products", "Contact"] });
  assert.match(p.system, MENU_RULE);
  assert.match(p.system, /The home page is the first page/);
  assert.match(p.system, /nav lists every page key, in the order of the design menu/);
  assert.match(p.system, /Plan the other pages from the source material, in the same visual style/);
  assert.doesNotMatch(p.system, /keep one long design on one page/);
  assert.match(p.system, CROP);
  assert.match(p.user, /design-menu/);
  assert.match(p.user, /Home\s+Products\s+Contact/);
});

for (const role of [undefined, "rebuild"] as const) {
  test(`page build, designRole ${String(role)}: rebuild lines`, () => {
    const p = buildPageBuildPrompt({ ...pageInput, designRole: role });
    assert.match(p.system, /they are the design this page rebuilds/);
    assert.match(p.system, /set bg from the band/);
    assert.match(p.system, /headlines, body copy, prices, numbers and button labels may be used as shown/);
    assert.doesNotMatch(p.system, /Use them only for the look/);
    assert.match(p.system, CROP);
  });
}

test("page build, designRole style: look-only lines, no rebuild lines", () => {
  const p = buildPageBuildPrompt({ ...pageInput, designRole: "style" });
  assert.match(p.system, /Use them only for the look/);
  assert.match(p.system, /Do not copy their sections, their order or their text/);
  assert.doesNotMatch(p.system, /they are the design this page rebuilds/);
  assert.doesNotMatch(p.system, /set bg from the band/);
  assert.match(p.system, CROP);
});
