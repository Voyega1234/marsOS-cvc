/** Services (or products) as a list of cards. Names come from the profile; descriptions are placeholders. */
import type { Ctx } from "../context";
import { iconAt } from "../context";
import type { Bg } from "../layout";
import { toneFor } from "../layout";
import { cardRows, heading, section } from "../nodes";

export function services(c: Ctx, bg: Bg, kind: "services" | "products", limit?: number): void {
  const root = section(c, bg);
  heading(c, root, kind === "services" ? c.copy.servicesHeading : c.copy.productsHeading, { color: toneFor(bg).heading });
  const names = c.profile.services;
  const desc = kind === "services" ? c.copy.serviceDescPh : c.copy.productDescPh;
  let items =
    names.length > 0
      ? names.map((n, i) => ({ title: n, description: desc, icon: iconAt(i + 3) }))
      : [1, 2, 3].map((n, i) => ({
          title: kind === "services" ? c.copy.servicePh(n) : c.copy.productPh(n),
          description: desc,
          icon: iconAt(i + 3),
        }));
  if (limit) items = items.slice(0, limit);
  cardRows(c, root, bg, items, 3);
}
