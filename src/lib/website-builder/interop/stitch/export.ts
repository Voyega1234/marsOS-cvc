/**
 * MarsOS page + design tokens -> Google Stitch hand-off (prompt + DESIGN.md + outline). Pure and deterministic:
 * same input, same output, byte for byte. No network, no database, no AI, no clock, no randomness.
 *
 * The DESIGN.md uses the dialect of design-md.ts (parseDesignMd), so the file can be read back by MarsOS.
 * The prompt carries copy and structure only: no node ids (the outline has them), no secrets, no URLs.
 */
import type { ResolvedLength, ResolvedTypography } from "../../elementor/types";
import type { JsonObject, NodeId, WbDocument, WbNode } from "../../tree/types";
import type { StitchExportOptions, StitchHandoff, StitchOutlineItem, StitchTokens } from "./types";

const MAX_TEXT = 400;
const MAX_OUTLINE_TEXT = 200;
const MAX_NODES = 1200;

// ───────────────────────────── helpers ─────────────────────────────

function stripTags(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<\/(p|li|h[1-6]|div)>/gi, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const oneLine = (s: string): string => s.replace(/[\r\n|`]+/g, " ").replace(/\s+/g, " ").trim();
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const tokenSuffix = (id: string): string => id.slice(id.indexOf(".") + 1);

/** "accentText" / "accent-text" -> "Accent Text". Display name only. */
function displayName(suffix: string): string {
  const spaced = suffix.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[-_]+/g, " ").trim();
  return spaced.replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

/** CSS custom property name for a token id: "color.accentText" -> "--color-accent-text". */
export function cssVarForToken(prefix: string, id: string): string {
  const kebab = tokenSuffix(id).replace(/([a-z0-9])([A-Z])/g, "$1-$2").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").toLowerCase();
  return `--${prefix}-${kebab}`;
}

const num = (n: number): string => String(Math.round(n * 10000) / 10000);
const lenStr = (l: ResolvedLength | undefined): string => (l ? `${num(l.value)}${l.unit}` : "");
const lhStr = (l: ResolvedLength | undefined): string => (l ? (l.unit === "em" ? num(l.value) : `${num(l.value)}${l.unit}`) : "");

function sortedIds<T>(rec: Readonly<Record<string, T>>): string[] {
  return Object.keys(rec).sort();
}

// ───────────────────────────── DESIGN.md ─────────────────────────────

const COLOR_ROLES: Readonly<Record<string, string>> = {
  primary: "Brand colour: headings and main emphasis",
  text: "Body text",
  accent: "Accent colour: buttons and links, used sparingly",
  background: "Page background",
  surface: "Card and panel surface",
  accenttext: "Text placed on the accent colour",
  border: "Hairline borders and dividers",
  muted: "Secondary text and captions",
};

function themeOf(colors: Readonly<Record<string, string>>): "light" | "dark" {
  const bg = (colors["color.background"] ?? "#FFFFFF").replace("#", "");
  const h = bg.length === 3 ? bg.split("").map((c) => c + c).join("") : bg.slice(0, 6);
  const n = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  if (n.some((x) => Number.isNaN(x))) return "light";
  return 0.299 * (n[0] ?? 0) + 0.587 * (n[1] ?? 0) + 0.114 * (n[2] ?? 0) < 110 ? "dark" : "light";
}

export function buildDesignMd(tokens: StitchTokens, opts: StitchExportOptions): string {
  const name = oneLine(opts.projectName) || "Project";
  const L: string[] = [];
  L.push(`# ${name} — Style Reference`, `> Design tokens of ${name} for ${oneLine(opts.pageTitle) || "the page"}`, "", `**Theme:** ${themeOf(tokens.colors)}`, "");
  L.push(`${name} uses the colours, type scale and spacing below. Use these values as written and do not introduce other colours or fonts.`, "");

  L.push("## Overview", "", `Use only the tokens in this file. Layouts are built from flex rows and columns that stack on mobile. Language of the copy: ${opts.language === "th" ? "Thai" : opts.language === "en" ? "English" : "Thai and English"}.`, "");

  L.push("## Tokens — Colors", "", "| Name | Value | Token | Role |", "|------|-------|-------|------|");
  for (const id of sortedIds(tokens.colors)) {
    const suffix = tokenSuffix(id);
    const role = COLOR_ROLES[suffix.toLowerCase()] ?? `Project colour ${displayName(suffix)}`;
    L.push(`| ${oneLine(displayName(suffix))} | \`${tokens.colors[id]}\` | \`${cssVarForToken("color", id)}\` | ${role} |`);
  }
  L.push("");

  L.push("## Tokens — Typography", "");
  const typo = tokens.typography;
  const families: string[] = [];
  for (const id of sortedIds(typo)) {
    const f = typo[id]?.fontFamily;
    if (f && !families.includes(f)) families.push(f);
  }
  for (const family of families) {
    const weights = Array.from(new Set(sortedIds(typo).map((id) => typo[id] as ResolvedTypography).filter((t) => t.fontFamily === family && t.fontWeight !== undefined).map((t) => t.fontWeight as number))).sort((a, b) => a - b);
    L.push(`### ${oneLine(family)} — Project font · \`${cssVarForToken("font", `font.${family}`)}\``, `- **Weights:** ${weights.join(", ") || "400"}`, "- **Role:** Project typeface", "");
  }
  L.push("### Type Scale", "", "| Role | Family | Weight | Size | Line Height | Letter Spacing | Token |", "|------|--------|--------|------|-------------|----------------|-------|");
  for (const id of sortedIds(typo)) {
    const t = typo[id] as ResolvedTypography;
    L.push(`| ${tokenSuffix(id)} | ${oneLine(t.fontFamily ?? "") || "—"} | ${t.fontWeight ?? "—"} | ${lenStr(t.fontSize) || "—"} | ${lhStr(t.lineHeight) || "—"} | ${lenStr(t.letterSpacing) || "—"} | \`${cssVarForToken("text", id)}\` |`);
  }
  L.push("");

  L.push("## Tokens — Spacing & Shapes", "", "**Density:** comfortable", "");
  const sp = tokens.spacing;
  if (sortedIds(sp).length > 0) {
    L.push("### Spacing Scale", "", "| Name | Value | Token |", "|------|-------|-------|");
    for (const id of sortedIds(sp)) {
      const s = sp[id];
      if (s) L.push(`| ${tokenSuffix(id)} | ${num(s.value)}${s.unit ?? "px"} | \`${cssVarForToken("space", id)}\` |`);
    }
    L.push("");
  }
  const section = sp["space.section"];
  if (section || tokens.defaultGap !== undefined) {
    L.push("### Layout", "");
    if (section) L.push(`- **Section gap:** ${num(section.value)}${section.unit ?? "px"}`);
    if (tokens.defaultGap !== undefined) L.push(`- **Element gap:** ${num(tokens.defaultGap)}px`);
    if (tokens.contentWidth !== undefined) L.push(`- **Content width:** ${num(tokens.contentWidth)}px`);
    L.push("");
  }

  L.push("## Components", "", "### Button", "- Filled with the accent colour, text in the accent text colour, label set in the button type style.", "", "### Card", "- Surface colour fill, one hairline border, even padding on all sides.", "", "### Section", "- Full-width band with a flex column inside; content is centred and no wider than the content width.", "");

  L.push("## Do / Don't", "", "- Do use the colour, type and spacing values above exactly.", "- Do build every layout from flex rows and columns that stack on mobile.", "- Do give every image alt text.", "- Don't use absolute positioning, grids, transforms or overlapping layers.", "- Don't add scripts, inline event handlers or forms.", "- Don't introduce colours or fonts that are not listed.", "");
  return L.join("\n");
}

// ───────────────────────────── outline + prompt ─────────────────────────────

function nodeText(n: WbNode): string {
  const c = n.content as JsonObject;
  if (n.type === "heading") return stripTags(str(c.text));
  if (n.type === "text") return stripTags(str(c.html));
  if (n.type === "button") return stripTags(str(c.text));
  if (n.type === "image") return oneLine(str((n.assets["content.image"] as { alt?: string } | undefined)?.alt));
  if (n.type === "icon-box") {
    return [str(c.title), stripTags(str(c.description)), stripTags(str(c.text))].map(oneLine).filter(Boolean).join(" — ");
  }
  return "";
}

function walk(doc: WbDocument, visit: (n: WbNode, depth: number) => void): void {
  let count = 0;
  const go = (id: NodeId, depth: number): void => {
    const n = doc.nodes[id];
    if (!n || count >= MAX_NODES) return;
    count++;
    visit(n, depth);
    for (const c of n.children) go(c, depth + 1);
  };
  for (const r of doc.roots) go(r, 0);
}

export function buildOutline(doc: WbDocument): StitchOutlineItem[] {
  const out: StitchOutlineItem[] = [];
  walk(doc, (n) => {
    const text = clip(nodeText(n), MAX_OUTLINE_TEXT);
    out.push(text ? { id: n.id, type: n.type, text } : { id: n.id, type: n.type });
  });
  return out;
}

function describe(n: WbNode, indent: string): string[] {
  const t = clip(nodeText(n), MAX_TEXT);
  switch (n.type) {
    case "heading": return [`${indent}- Heading (${str((n.content as JsonObject).tag).toUpperCase() || "H2"}): "${t}"`];
    case "text": return [`${indent}- Paragraph: "${t}"`];
    case "button": return [`${indent}- Button labelled "${t}"`];
    case "image": return [`${indent}- Image${t ? `, alt text: "${t}"` : ", decorative"}`];
    case "icon-box": return [`${indent}- Icon box: "${t}"`];
    case "spacer": return [`${indent}- Vertical space`];
    case "container": {
      const dir = str((n.style as JsonObject).direction) || "column";
      const row = dir.startsWith("row");
      return [`${indent}- Group, ${row ? "children side by side on desktop, stacked on mobile" : "children stacked vertically"}`];
    }
    default: return [`${indent}- ${n.type}`];
  }
}

export function buildPrompt(doc: WbDocument, opts: StitchExportOptions): string {
  const lang = opts.language === "th" ? "Thai" : opts.language === "en" ? "English" : "Thai and English";
  const L: string[] = [];
  L.push(
    `Design one responsive web page: "${oneLine(opts.pageTitle) || "Page"}" for ${oneLine(opts.projectName) || "the project"}.`,
    "",
    "Follow the attached DESIGN.md for every colour, font and spacing value.",
    `Write all copy in ${lang}, using exactly the texts given below, in the same order.`,
    "",
    "Layout rules:",
    "- Use a flex-only layout: flex rows and flex columns, no CSS grid.",
    "- No absolute, fixed or sticky positioning, no transforms and no overlapping elements.",
    "- Rows stack into one column on mobile.",
    "- Use Tailwind utility classes and plain semantic HTML. No scripts, no inline event handlers, no forms, no SVG icons.",
    "- Give every image alt text.",
    "",
    "Page content, section by section:",
  );
  let section = 0;
  walk(doc, (n, depth) => {
    if (depth === 0) {
      section++;
      L.push("", `Section ${section}`);
      if (n.type !== "container") L.push(...describe(n, "  "));
      else L.push(...describe(n, "  "));
      return;
    }
    L.push(...describe(n, "  ".repeat(depth + 1)));
  });
  L.push("");
  return L.join("\n");
}

/** Deterministic hand-off. Same document + tokens + options gives the same bytes. */
export function exportToStitch(doc: WbDocument, tokens: StitchTokens, opts: StitchExportOptions): StitchHandoff {
  return {
    format: "marsos.stitch-handoff",
    version: 1,
    prompt: buildPrompt(doc, opts),
    designMd: buildDesignMd(tokens, opts),
    outline: buildOutline(doc),
  };
}
