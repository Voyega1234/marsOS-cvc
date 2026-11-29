/** Node helpers. Every colour, font and spacing value is a token id; only sizes (icon, minHeight) are literals. */
import type { Ctx } from "./context";
import type { Bg, Tone } from "./layout";
import { cardBgFor, toneFor } from "./layout";
import { esc, paragraphs, plain } from "./text-utils";
import type { GenerateImage } from "./types";

export type Align = "start" | "center";

const TYPO: Record<string, string> = { h1: "type.h1", h2: "type.h2", h3: "type.h3", h4: "type.body", p: "type.body", div: "type.body" };

/** A top-level section: full-bleed background, boxed content, space tokens for padding and gap. */
export function section(c: Ctx, bg: Bg, o: { minHeight?: number; tag?: "section" | "footer" | "header"; padding?: "space.section" | "space.block" } = {}): string {
  c.setLastBg(bg);
  const style: Record<string, unknown> = { contentWidth: "boxed", direction: "column", alignItems: "stretch", justify: "center" };
  if (o.minHeight) style.minHeight = { value: o.minHeight, unit: "vh" };
  return c.b.add("container", null, {
    content: { htmlTag: o.tag ?? "section" },
    style: style as never,
    tokens: {
      "style.background": bg,
      "style.gap": "space.gap",
      "style.padding": o.padding ?? "space.section",
      "responsive.mobile.style.padding": "space.block",
    },
  });
}

/** A row of columns; it stacks on mobile. */
export function row(c: Ctx, parent: string, o: { align?: "stretch" | "center" } = {}): string {
  return c.b.add("container", parent, {
    content: {},
    style: { contentWidth: "full", direction: "row", alignItems: o.align ?? "stretch" },
    responsive: { mobile: { style: { direction: "column" } } },
    tokens: { "style.gap": "space.gap" },
  });
}

/** A column; with `card` it gets a background colour, padding and rounded corners. */
export function col(c: Ctx, parent: string, o: { bg?: Bg } = {}): string {
  const tokens: Record<string, string> = { "style.gap": "space.gap" };
  if (o.bg) {
    tokens["style.background"] = o.bg;
    tokens["style.padding"] = "space.block";
    tokens["style.radius"] = "space.radius";
  }
  return c.b.add("container", parent, {
    content: {},
    style: { contentWidth: "full", direction: "column", alignItems: "stretch" },
    tokens,
  });
}

export function heading(c: Ctx, parent: string, text: string, o: { tag?: "h1" | "h2" | "h3" | "h4"; color: string; align?: Align; link?: { pageId: string } | null; typo?: string }): string {
  const tag = o.tag ?? "h2";
  const content: Record<string, unknown> = { text: esc(plain(text, 300)), tag };
  if (o.link) content.link = o.link;
  return c.b.add("heading", parent, {
    content: content as never,
    style: { align: o.align ?? c.look.align },
    tokens: { "style.color": o.color, "style.typography": o.typo ?? TYPO[tag] },
  });
}

/** A line of link text in the footer (a heading widget with a page link, body typography). */
export function linkText(c: Ctx, parent: string, text: string, link: { pageId: string } | null, color: string, typo?: string): string {
  const content: Record<string, unknown> = { text: esc(plain(text, 120)), tag: "p" };
  if (link) content.link = link;
  return c.b.add("heading", parent, {
    content: content as never,
    style: { align: "start" },
    tokens: { "style.color": color, "style.typography": typo ?? "type.body" },
  });
}

export function body(c: Ctx, parent: string, text: string, o: { color: string; align?: Align; typo?: string }): string | null {
  const ps = paragraphs(text);
  if (ps.length === 0) return null;
  return c.b.add("text", parent, {
    content: { html: ps.map((p) => `<p>${esc(plain(p, 2000))}</p>`).join("") },
    style: { align: o.align ?? c.look.align },
    tokens: { "style.color": o.color, "style.typography": o.typo ?? "type.body" },
  });
}

/** A row of buttons (stacks on mobile). The first is the main one. */
export function buttons(c: Ctx, parent: string, bg: Bg, items: Array<{ label: string; link: { pageId: string } | null }>): void {
  const list = items.filter((i) => i.label.length > 0);
  if (list.length === 0) return;
  const tone = toneFor(bg);
  const holder = c.b.add("container", parent, {
    content: {},
    style: { contentWidth: "full", direction: "row", alignItems: "center", justify: c.look.align === "center" ? "center" : "start" },
    responsive: { mobile: { style: { direction: "column", alignItems: "stretch" } } },
    tokens: { "style.gap": "space.gap" },
  });
  list.forEach((item, i) => {
    const secondary = bg === "color.surface" ? "color.background" : "color.surface";
    const content: Record<string, unknown> = { text: plain(item.label, 80) };
    if (item.link) content.link = item.link;
    c.b.add("button", holder, {
      content: content as never,
      style: { size: "md", align: "center" },
      tokens: {
        "style.background": i === 0 ? tone.buttonBg : secondary,
        "style.textColor": i === 0 ? tone.buttonText : "color.text",
        "style.typography": "type.button",
        "style.radius": "space.radius",
      },
    });
  });
}

export function iconBox(c: Ctx, parent: string, o: { icon: string; title: string; description?: string; tone: Tone; align?: Align }): string {
  const content: Record<string, unknown> = {
    icon: { value: o.icon, library: "fa-solid" },
    title: esc(plain(o.title, 200)),
    titleTag: "h3",
  };
  if (o.description && o.description.length > 0) content.description = esc(plain(o.description, 400));
  return c.b.add("icon-box", parent, {
    content: content as never,
    style: { position: "block-start", textAlign: o.align ?? c.look.align, iconSize: { value: 40, unit: "px" } },
    tokens: {
      "style.iconColor": o.tone.icon,
      "style.titleColor": o.tone.heading,
      "style.titleTypography": "type.h3",
      "style.descriptionColor": o.tone.body,
      "style.descriptionTypography": "type.body",
    },
  });
}

/** An image node. Only called with a real asset id. */
export function image(c: Ctx, parent: string, img: GenerateImage): string {
  return c.b.add("image", parent, {
    content: { size: "large" },
    style: { align: "center", width: { value: 100, unit: "%" } },
    tokens: { "style.radius": "space.radius" },
    assets: { "content.image": { assetId: img.assetId, alt: plain(img.alt, 200) || c.name } },
  });
}

/** Cards of icon boxes, `perRow` to a row. */
export function cardRows(
  c: Ctx,
  parent: string,
  bg: Bg,
  items: Array<{ title: string; description?: string; icon: string }>,
  perRow: number,
): void {
  const cardBg = cardBgFor(bg);
  const tone = toneFor(cardBg);
  for (let i = 0; i < items.length; i += perRow) {
    const r = row(c, parent);
    items.slice(i, i + perRow).forEach((it) => {
      const card = col(c, r, { bg: cardBg });
      iconBox(c, card, { icon: it.icon, title: it.title, description: it.description, tone });
    });
  }
}
