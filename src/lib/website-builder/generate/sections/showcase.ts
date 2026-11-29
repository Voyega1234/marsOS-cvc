/** Project cards (portfolio) or article cards (blog). Titles and texts are placeholders; images only when supplied. */
import type { Ctx } from "../context";
import { chunk } from "../context";
import type { Bg } from "../layout";
import { cardBgFor, toneFor } from "../layout";
import { body, col, heading, image, row, section } from "../nodes";

export function showcase(c: Ctx, bg: Bg, kind: "portfolio" | "blog"): void {
  const root = section(c, bg);
  heading(c, root, kind === "portfolio" ? c.copy.portfolioHeading : c.copy.blogHeading, { color: toneFor(bg).heading });
  const cardBg = cardBgFor(bg);
  const tone = toneFor(cardBg);
  const items = [1, 2, 3, 4, 5, 6].map((n) => ({
    title: kind === "portfolio" ? c.copy.workPh(n) : c.copy.postPh(n),
    desc: kind === "portfolio" ? c.copy.workDescPh : c.copy.postDescPh,
  }));
  for (const group of chunk(items, 3)) {
    const r = row(c, root);
    for (const it of group) {
      const card = col(c, r, { bg: cardBg });
      const img = c.nextImage();
      if (img) image(c, card, img);
      heading(c, card, it.title, { tag: "h3", color: tone.heading, align: "start" });
      body(c, card, it.desc, { color: tone.body, align: "start" });
    }
  }
}
