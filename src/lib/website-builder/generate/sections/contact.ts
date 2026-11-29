/** Contact details. The profile holds none, so each one is a placeholder to fill in. */
import type { Ctx } from "../context";
import type { Bg } from "../layout";
import { toneFor } from "../layout";
import { cardRows, heading, section } from "../nodes";

export function contactDetails(c: Ctx, bg: Bg): void {
  const root = section(c, bg);
  heading(c, root, c.copy.contactHeading, { color: toneFor(bg).heading });
  const k = c.copy.contactLabels;
  const p = c.copy.contactPh;
  cardRows(
    c,
    root,
    bg,
    [
      { title: k.phone, description: p.phone, icon: "fas fa-phone" },
      { title: k.email, description: p.email, icon: "fas fa-envelope" },
      { title: k.address, description: p.address, icon: "fas fa-map-marker-alt" },
      { title: k.hours, description: p.hours, icon: "fas fa-clock" },
    ],
    2,
  );
}
