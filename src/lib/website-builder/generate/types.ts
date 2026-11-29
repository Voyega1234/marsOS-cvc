/** Types of the deterministic site generator. No AI, no network, no database. */
import type { DesignTokens } from "../design-library-types";
import type { ResolvedDesignSystem } from "../elementor/types";
import type { NavMenuInput, SeoInput } from "../elementor/site-types";
import type { WbDocument } from "../tree/types";
import type { CompanyProfileDto, ProjectLanguage } from "../types";

export const LAYOUT_FAMILIES = ["centred", "split", "bold"] as const;
export type LayoutFamily = (typeof LAYOUT_FAMILIES)[number];

export type PageKey = "home" | "about" | "services" | "products" | "portfolio" | "blog" | "faq" | "contact";

export interface GenerateImage {
  assetId: string;
  alt: string;
}

export interface GenerateInput {
  projectName: string;
  siteType: string;
  language: ProjectLanguage;
  profile: CompanyProfileDto | null;
  /** Only used to check that every token the trees reference exists; the trees never contain its values. */
  ds: ResolvedDesignSystem;
  /** Design tokens of the chosen style: they pick the layout family (theme, density). */
  tokens?: DesignTokens;
  /** Explicit layout family. Wins over the one picked from `tokens`. */
  layout?: LayoutFamily;
  idSeed: string;
  pageIdFor(key: string): string;
  logoAssetId?: string;
  images?: GenerateImage[];
}

export interface GeneratedPage {
  key: string;
  title: string;
  slug: string;
  isHome: boolean;
  doc: WbDocument;
  seo: SeoInput;
}

export interface GenerateResult {
  layout: string;
  pages: GeneratedPage[];
  navigation: NavMenuInput[];
}
