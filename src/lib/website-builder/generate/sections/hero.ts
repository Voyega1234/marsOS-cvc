/** Hero of the home page and the plain header of every other page. */
import type { Ctx } from "../context";
import { toneFor } from "../layout";
import { body, buttons, col, heading, image, row, section } from "../nodes";
import { snippet } from "../text-utils";
import type { PageKey } from "../types";

export function hero(c: Ctx): void {
  const bg = c.look.heroBg;
  const tone = toneFor(bg);
  const root = section(c, bg, { minHeight: 70 });
  const img = c.nextImage();
  const host = c.look.heroSplit && img ? row(c, root, { align: "center" }) : root;
  const text = host === root ? root : col(c, host);
  heading(c, text, c.name, { tag: "h1", color: tone.heading });
  body(c, text, c.profile.summary ? snippet(c.profile.summary, 240) : c.copy.heroSummary, { color: tone.body });
  const second: PageKey | null = c.linkFor("services") ? "services" : c.linkFor("products") ? "products" : null;
  buttons(c, text, bg, [
    { label: c.copy.contactBtn, link: c.linkFor("contact") },
    ...(second ? [{ label: second === "services" ? c.copy.servicesBtn : c.copy.productsBtn, link: c.linkFor(second) }] : []),
  ]);
  if (img) {
    if (host === root) image(c, root, img);
    else image(c, col(c, host), img);
  }
}

export function pageHeader(c: Ctx, key: PageKey): void {
  const bg = c.look.pageHeaderBg;
  const tone = toneFor(bg);
  const root = section(c, bg);
  heading(c, root, c.copy.pageTitles[key], { tag: "h1", color: tone.heading });
  body(c, root, c.copy.pageSubtitles[key], { color: tone.body });
}
