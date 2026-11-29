/**
 * Header at the top of every page. The pages use the Elementor Canvas template (no theme header or footer), so the
 * page carries its own: the business name (or logo) linking home on the left, the page links on the right, and a
 * contact button when the site has a contact page. No hamburger menu: the links wrap, and stack on mobile.
 */
import type { Ctx } from "../context";
import { toneFor } from "../layout";
import { buttons, linkText, section } from "../nodes";

export function header(c: Ctx): void {
  const bg = "color.background" as const;
  const tone = toneFor(bg);
  const root = section(c, bg, { tag: "header", padding: "space.block" });
  const r = c.b.add("container", root, {
    content: {},
    style: { contentWidth: "full", direction: "row", alignItems: "center", justify: "space-between", wrap: "wrap" },
    responsive: { mobile: { style: { direction: "column", alignItems: "stretch" } } },
    tokens: { "style.gap": "space.gap" },
  });
  const home = c.linkFor("home");
  if (c.logoAssetId) {
    c.b.add("image", r, {
      content: { size: "large", ...(home ? { link: home } : {}) } as never,
      style: { align: "start", width: { value: 160, unit: "px" } },
      assets: { "content.image": { assetId: c.logoAssetId, alt: c.name } },
    });
  } else {
    linkText(c, r, c.name, home, tone.heading, "type.h3");
  }
  const menu = c.b.add("container", r, {
    content: {},
    style: { contentWidth: "full", direction: "row", alignItems: "center", justify: "end", wrap: "wrap" },
    responsive: { mobile: { style: { direction: "column", alignItems: "stretch" } } },
    tokens: { "style.gap": "space.gap" },
  });
  for (const key of c.keys) linkText(c, menu, c.copy.pageTitles[key], c.linkFor(key), tone.body);
  const contact = c.linkFor("contact");
  if (contact) buttons(c, menu, bg, [{ label: c.copy.contactBtn, link: contact }]);
}
