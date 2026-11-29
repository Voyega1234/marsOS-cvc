/**
 * Deterministic site generator: company profile + design system -> page trees the Elementor compiler accepts.
 * No AI, no network, no database. The same input always gives the same trees.
 */
import type { NavMenuInput } from "../elementor/site-types";
import { DocBuilder } from "./builder";
import type { Ctx } from "./context";
import { iconAt, viewProfile } from "./context";
import { makeCopy } from "./copy";
import type { Bg } from "./layout";
import { lookFor, pickLayout } from "./layout";
import { composePage, pagesFor, SLUGS } from "./pages";
import { seoFor } from "./seo";
import { plain } from "./text-utils";
import type { GenerateImage, GenerateInput, GenerateResult, GeneratedPage, PageKey } from "./types";

export { pickLayout } from "./layout";
export { pagesFor } from "./pages";
export { LAYOUT_FAMILIES } from "./types";
export type { GenerateImage, GenerateInput, GeneratedPage, GenerateResult, LayoutFamily, PageKey } from "./types";

function validImages(images: GenerateInput["images"]): GenerateImage[] {
  if (!Array.isArray(images)) return [];
  return images.filter((i) => i && typeof i.assetId === "string" && i.assetId.trim().length > 0);
}

export function generateSite(input: GenerateInput): GenerateResult {
  const copy = makeCopy(input.language);
  const family = input.layout ?? pickLayout(input.tokens);
  const look = lookFor(family);
  const keys = pagesFor(input.siteType);
  const profile = viewProfile(input.profile);
  const name = plain(input.projectName, 80) || copy.companyName;
  const images = validImages(input.images);
  const used = new Set<string>();

  const linkFor = (key: PageKey): { pageId: string } | null =>
    keys.indexOf(key) >= 0 ? { pageId: input.pageIdFor(key) } : null;

  const pages: GeneratedPage[] = keys.map((key) => {
    const b = new DocBuilder(input.idSeed, key, used);
    let cursor = 0;
    let last: Bg = key === "home" ? look.heroBg : look.pageHeaderBg;
    const c: Ctx = {
      b,
      copy,
      look,
      name,
      profile,
      keys,
      linkFor,
      nextImage: () => (cursor < images.length ? images[cursor++] : null),
      logoAssetId: input.logoAssetId && input.logoAssetId.trim() ? input.logoAssetId : undefined,
      alt: () => (last === "color.surface" ? "color.background" : "color.surface"),
      setLastBg: (bg) => {
        last = bg;
      },
      icon: iconAt,
    };
    composePage(c, key, input.siteType);
    const title = copy.pageTitles[key];
    const doc = b.finish({ pageId: input.pageIdFor(key), title, slug: SLUGS[key] });
    return { key, title, slug: SLUGS[key], isHome: key === "home", doc, seo: seoFor(c, key) };
  });

  // Every token the trees use must exist in the design system they will be compiled with.
  const known: Record<string, true> = {};
  for (const id of Object.keys(input.ds.colors)) known[id] = true;
  for (const id of Object.keys(input.ds.typography)) known[id] = true;
  for (const id of Object.keys(input.ds.spacing)) known[id] = true;
  for (const page of pages) {
    for (const id of Object.keys(page.doc.nodes)) {
      const tokens = page.doc.nodes[id].tokens;
      for (const path of Object.keys(tokens)) {
        if (!known[tokens[path]]) throw new Error(`generate: token "${tokens[path]}" (page ${page.key}) is not in the design system`);
      }
    }
  }

  const items = (prefix: string) => keys.map((k) => ({ id: `${prefix}-${k}`, label: copy.pageTitles[k], pageId: input.pageIdFor(k) }));
  const navigation: NavMenuInput[] = [
    { key: "primary", name: "Primary", items: items("p") },
    { key: "footer", name: "Footer", items: items("f") },
  ];
  return { layout: family, pages, navigation };
}
