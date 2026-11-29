/** About text block, with an image when one is supplied. */
import type { Ctx } from "../context";
import type { Bg } from "../layout";
import { toneFor } from "../layout";
import { body, col, heading, image, row, section } from "../nodes";
import { snippet } from "../text-utils";

export function about(c: Ctx, bg: Bg, full: boolean): void {
  const tone = toneFor(bg);
  const root = section(c, bg);
  const img = c.nextImage();
  const host = img && c.look.family !== "centred" ? row(c, root, { align: "center" }) : root;
  const text = host === root ? root : col(c, host);
  heading(c, text, c.copy.aboutHeading, { color: tone.heading });
  const summary = c.profile.summary;
  body(c, text, summary ? (full ? summary : snippet(summary, 320)) : c.copy.aboutPlaceholder, { color: tone.body });
  if (full && c.profile.audience) {
    heading(c, text, c.copy.audienceLabel, { tag: "h3", color: tone.heading });
    body(c, text, c.profile.audience, { color: tone.body });
  }
  if (img) image(c, host === root ? root : col(c, host), img);
}
