/** Call to action band on the primary colour. */
import type { Ctx } from "../context";
import { toneFor } from "../layout";
import { body, buttons, heading, section } from "../nodes";

export function cta(c: Ctx): void {
  const bg = "color.primary" as const;
  const tone = toneFor(bg);
  const root = section(c, bg);
  heading(c, root, c.copy.ctaHeading, { color: tone.heading });
  body(c, root, c.copy.ctaBody, { color: tone.body });
  buttons(c, root, bg, [{ label: c.copy.contactBtn, link: c.linkFor("contact") }]);
}
