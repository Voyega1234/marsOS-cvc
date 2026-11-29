/** Yoast fields per page. Missing data becomes a bracketed placeholder; every text is clean and within its limit. */
import type { SeoInput } from "../elementor/site-types";
import type { Ctx } from "./context";
import { seoText, snippet } from "./text-utils";
import type { PageKey } from "./types";

export const SEO_TITLE_MAX = 60;
export const SEO_DESC_MAX = 155;

export function seoFor(c: Ctx, key: PageKey): SeoInput {
  const t = c.copy.pageTitlesOne[key];
  const services = c.profile.services;
  const title = seoText(key === "home" ? c.name : `${t} | ${c.name}`, SEO_TITLE_MAX);
  let desc = "";
  if (key === "home" && c.profile.summary) desc = snippet(c.profile.summary, SEO_DESC_MAX);
  else if ((key === "services" || key === "products") && services.length > 0) desc = `${t}: ${services.join(", ")}`;
  const metadesc = seoText(desc || c.copy.seoMissingDesc, SEO_DESC_MAX);
  let kw = "";
  if (key === "home") kw = services[0] ?? "";
  else if (key === "services" || key === "products") kw = services[0] ?? "";
  const focuskw = seoText(kw || c.copy.seoMissingKeyword, 100);
  return { title, metadesc, focuskw };
}
