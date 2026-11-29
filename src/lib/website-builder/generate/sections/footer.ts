/** Footer block at the end of each page: name, short text, the logo when supplied, page links, copyright. */
import type { Ctx } from "../context";
import { toneFor } from "../layout";
import { body, col, heading, image, linkText, row, section } from "../nodes";
import { snippet } from "../text-utils";

export function footer(c: Ctx): void {
  const bg = "color.text" as const;
  const tone = toneFor(bg);
  const root = section(c, bg, { tag: "footer" });
  const r = row(c, root);
  const left = col(c, r);
  if (c.logoAssetId) image(c, left, { assetId: c.logoAssetId, alt: c.name });
  heading(c, left, c.name, { tag: "h3", color: tone.heading, align: "start" });
  if (c.profile.summary) body(c, left, snippet(c.profile.summary, 160), { color: tone.body, align: "start", typo: "type.small" });
  const right = col(c, r);
  heading(c, right, c.copy.footerMenu, { tag: "h4", color: tone.heading, align: "start", typo: "type.button" });
  for (const key of c.keys) linkText(c, right, c.copy.pageTitles[key], c.linkFor(key), tone.body);
  body(c, root, c.copy.copyright(c.name), { color: tone.muted, align: "start", typo: "type.small" });
}
