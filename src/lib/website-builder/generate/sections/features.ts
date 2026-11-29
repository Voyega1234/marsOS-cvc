/** Feature grid: icon boxes from the selling points (or placeholders). */
import type { Ctx } from "../context";
import { iconAt } from "../context";
import type { Bg } from "../layout";
import { toneFor } from "../layout";
import { cardRows, heading, section } from "../nodes";

export function features(c: Ctx, bg: Bg): void {
  const root = section(c, bg);
  heading(c, root, c.copy.featuresHeading, { color: toneFor(bg).heading });
  const points = c.profile.points;
  const items =
    points.length > 0
      ? points.map((p, i) => ({ title: p, icon: iconAt(i) }))
      : [1, 2, 3].map((n, i) => ({ title: c.copy.pointPh(n), description: c.copy.pointDescPh, icon: iconAt(i) }));
  cardRows(c, root, bg, items, 3);
}
