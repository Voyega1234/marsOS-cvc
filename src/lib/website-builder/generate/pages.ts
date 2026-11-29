/** Which pages a site type gets, and the sections of each page. */
import type { Ctx } from "./context";
import type { PageKey } from "./types";
import { about } from "./sections/about";
import { contactDetails } from "./sections/contact";
import { cta } from "./sections/cta";
import { faq } from "./sections/faq";
import { features } from "./sections/features";
import { footer } from "./sections/footer";
import { header } from "./sections/header";
import { hero, pageHeader } from "./sections/hero";
import { services } from "./sections/services";
import { showcase } from "./sections/showcase";

export const SLUGS: Record<PageKey, string> = {
  home: "home",
  about: "about",
  services: "services",
  products: "products",
  portfolio: "portfolio",
  blog: "blog",
  faq: "faq",
  contact: "contact",
};

/** Pages per SITE_TYPES value. Home first, contact last. An unknown type is treated as "other". */
export function pagesFor(siteType: string): PageKey[] {
  switch (siteType) {
    case "landing":
      return ["home", "about", "services", "faq", "contact"];
    case "ecommerce":
      return ["home", "about", "products", "faq", "contact"];
    case "portfolio":
      return ["home", "about", "services", "portfolio", "contact"];
    case "blog":
      return ["home", "about", "services", "blog", "contact"];
    case "company":
      return ["home", "about", "services", "faq", "contact"];
    default:
      return ["home", "about", "services", "contact"];
  }
}

function isShop(c: Ctx): boolean {
  return c.keys.indexOf("products") >= 0;
}

/** Fills the page builder of `key` with its sections. */
export function composePage(c: Ctx, key: PageKey, siteType: string): void {
  const shop = isShop(c);
  const offering: "services" | "products" = shop ? "products" : "services";
  header(c);
  if (key === "home") {
    hero(c);
    if (siteType === "landing") {
      features(c, c.alt());
      about(c, c.alt(), false);
      services(c, c.alt(), offering);
      cta(c);
      faq(c, c.alt());
      contactDetails(c, c.alt());
    } else {
      features(c, c.alt());
      services(c, c.alt(), offering, 3);
      about(c, c.alt(), false);
      if (siteType === "portfolio") showcase(c, c.alt(), "portfolio");
      if (siteType === "blog") showcase(c, c.alt(), "blog");
      cta(c);
    }
  } else {
    pageHeader(c, key);
    switch (key) {
      case "about":
        about(c, c.alt(), true);
        features(c, c.alt());
        cta(c);
        break;
      case "services":
        services(c, c.alt(), "services");
        cta(c);
        break;
      case "products":
        services(c, c.alt(), "products");
        cta(c);
        break;
      case "portfolio":
        showcase(c, c.alt(), "portfolio");
        cta(c);
        break;
      case "blog":
        showcase(c, c.alt(), "blog");
        cta(c);
        break;
      case "faq":
        faq(c, c.alt(), shop ? c.copy.faqExtra.ecommerce : []);
        cta(c);
        break;
      default:
        contactDetails(c, c.alt());
        break;
    }
  }
  footer(c);
}
