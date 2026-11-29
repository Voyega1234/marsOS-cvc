/** Layout families and the colour roles a section background implies. Everything is a design token id. */
import type { DesignTokens } from "../design-library-types";
import { LAYOUT_FAMILIES } from "./types";
import type { LayoutFamily } from "./types";

export { LAYOUT_FAMILIES };

export type Bg = "color.background" | "color.surface" | "color.primary" | "color.text";

export interface Look {
  family: LayoutFamily;
  align: "center" | "start";
  heroBg: Bg;
  pageHeaderBg: Bg;
  /** Hero is a two-column row. */
  heroSplit: boolean;
}

const COMPACT = /compact|dense|tight|condensed/i;
const SPACIOUS = /spacious|airy|generous|open|relaxed|loose|roomy/i;

/**
 * The layout family a style leans toward, from its theme and density (deterministic):
 * dark -> bold; compact or mixed -> split; spacious or light -> centred.
 */
export function pickLayout(tokens?: DesignTokens | null): LayoutFamily {
  if (!tokens) return "centred";
  if (tokens.theme === "dark") return "bold";
  const density = typeof tokens.density === "string" ? tokens.density : "";
  if (COMPACT.test(density)) return "split";
  if (SPACIOUS.test(density)) return "centred";
  if (tokens.theme === "mixed") return "split";
  return "centred";
}

export function lookFor(family: LayoutFamily): Look {
  switch (family) {
    case "split":
      return { family, align: "start", heroBg: "color.surface", pageHeaderBg: "color.surface", heroSplit: true };
    case "bold":
      return { family, align: "start", heroBg: "color.primary", pageHeaderBg: "color.primary", heroSplit: false };
    default:
      return { family: "centred", align: "center", heroBg: "color.background", pageHeaderBg: "color.surface", heroSplit: false };
  }
}

export interface Tone {
  heading: string;
  body: string;
  muted: string;
  icon: string;
  buttonBg: string;
  buttonText: string;
}

/** Text, icon and button colours that read on a section background (contrast is guaranteed by the design system). */
export function toneFor(bg: Bg): Tone {
  if (bg === "color.primary") {
    return { heading: "color.onPrimary", body: "color.onPrimary", muted: "color.onPrimary", icon: "color.onPrimary", buttonBg: "color.background", buttonText: "color.text" };
  }
  if (bg === "color.text") {
    return { heading: "color.background", body: "color.background", muted: "color.background", icon: "color.background", buttonBg: "color.background", buttonText: "color.text" };
  }
  return {
    heading: "color.text",
    body: "color.text",
    muted: bg === "color.background" ? "color.muted" : "color.text",
    icon: "color.accent",
    buttonBg: "color.primary",
    buttonText: "color.onPrimary",
  };
}

/** Background of a card that sits on a section with background `bg`. */
export function cardBgFor(bg: Bg): Bg {
  return bg === "color.background" ? "color.surface" : "color.background";
}
