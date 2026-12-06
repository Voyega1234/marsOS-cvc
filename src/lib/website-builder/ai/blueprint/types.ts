/**
 * Page blueprint: what the model returns for one page, and the site plan that comes before it.
 * Plain JSON, plain text only. No HTML, no node ids, no colours. The compiler turns a blueprint into a document.
 */
import type { Bg } from "../../generate/layout";
import type { ChannelKind } from "../../sources/types";

export type { Bg };

export const SECTION_ROLES = ["header", "hero", "features", "products", "table", "steps", "faq", "gallery", "video", "contact", "cta", "text", "footer"] as const;
export type SectionRole = (typeof SECTION_ROLES)[number];

export const SECTION_VARIANTS = ["centered", "split-left", "split-right", "grid", "alternating", "stacked"] as const;
export type SectionVariant = (typeof SECTION_VARIANTS)[number];

export const BG_VALUES: readonly Bg[] = ["color.background", "color.surface", "color.primary", "color.text"];

export const IMAGE_ASPECTS = ["auto", "1:1", "4:3", "16:9"] as const;
export type ImageAspect = (typeof IMAGE_ASPECTS)[number];

export const SPACER_SIZES = ["space.block", "space.section"] as const;
export type SpacerSize = (typeof SPACER_SIZES)[number];

export const BLUEPRINT_LIMITS = {
  sections: 16,
  columns: 4,
  blocks: 12,
  headingChars: 200,
  paras: 10,
  paraChars: 1500,
  bullets: 20,
  bulletChars: 300,
  altChars: 150,
  labelChars: 40,
  cardItems: 12,
  cardTitleChars: 120,
  cardBodyChars: 400,
  priceChars: 40,
  iconChars: 40,
  faqItems: 20,
  faqQChars: 200,
  faqAChars: 1500,
  tableCols: 5,
  tableRows: 20,
  cellChars: 200,
  stepItems: 8,
  stepTitleChars: 120,
  stepBodyChars: 400,
} as const;

export interface CardItem {
  title: string;
  body: string;
  price?: string;
  assetId?: string;
  icon?: string;
  to?: string;
}

export type Block =
  | { t: "heading"; text: string; level: 1 | 2 | 3 | 4 }
  | { t: "text"; paras: string[]; bullets?: string[]; ordered?: boolean }
  | { t: "image"; assetId: string; alt: string; aspect: ImageAspect }
  | { t: "button"; label: string; to: string; style: "primary" | "secondary" }
  | { t: "cards"; columns: 1 | 2 | 3 | 4; items: CardItem[] }
  | { t: "faq"; items: Array<{ q: string; a: string }> }
  | { t: "table"; header?: string[]; rows: string[][] }
  | { t: "steps"; items: Array<{ title: string; body: string }> }
  | { t: "video"; url: string }
  | { t: "channels"; kinds: ChannelKind[] }
  | { t: "spacer"; size: SpacerSize }
  | { t: "ref"; ref: string };

export interface Column {
  blocks: Block[];
}

export interface Section {
  role: SectionRole;
  variant: SectionVariant;
  width: "boxed" | "full";
  bg: Bg | null;
  bgAssetId?: string;
  columns: Column[];
}

export interface PageBlueprint {
  sections: Section[];
}

/* ---------- site plan (a later task uses it) ---------- */

export const PLAN_LIMITS = { pages: 8, sections: 14, titleChars: 80, slugChars: 60, purposeChars: 300, briefChars: 400, sourceRefs: 10, assetIds: 6, styleNotesChars: 600 } as const;

export interface PlanSection {
  role: SectionRole;
  brief: string;
  sourceRefs: string[];
  assetIds: string[];
}

export interface PlanPage {
  key: string;
  title: string;
  slug: string;
  purpose: string;
  sections: PlanSection[];
}

export interface SitePlan {
  pages: PlanPage[];
  nav: string[];
  styleNotes: string;
}
