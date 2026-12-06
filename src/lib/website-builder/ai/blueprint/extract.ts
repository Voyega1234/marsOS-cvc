/**
 * Reads an existing page for a re-design: every widget gets a ref ("c1", "c2", ...), and an outline lists them in
 * visual order so a model can place them with `ref` blocks. Pure, no model.
 */
import type { JsonObject, WbDocument, WbNode } from "../../tree/types";
import type { RefNode } from "./compile";

export interface ContentItem {
  ref: string;
  type: string;
  /** Plain text of the widget, at most 300 characters. */
  text: string;
  /** Index of the root container the widget sits in. */
  sectionIndex: number;
  hasImage: boolean;
}

const TEXT_MAX = 300;
const OUTLINE_TEXT_MAX = 120;

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

function stripTags(html: string): string {
  return html
    .replace(/<\/(p|li|h[1-6]|div|blockquote)>|<br\s*\/?>/gi, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/&(#\d{1,6}|#x[0-9a-f]{1,5}|[a-z]+);/gi, (m, e: string) => {
      if (e[0] === "#") {
        const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : "";
      }
      return ENTITIES[e.toLowerCase()] ?? m;
    })
    .replace(/\s+/g, " ")
    .trim();
}

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

function textOf(node: WbNode): string {
  const c = node.content as JsonObject;
  let raw = "";
  switch (node.type) {
    case "heading":
      raw = str(c.text);
      break;
    case "text":
      raw = str(c.html);
      break;
    case "button":
      raw = str(c.text);
      break;
    case "icon-box":
      raw = `${str(c.title)} ${str(c.description)}`;
      break;
    case "image":
      raw = str(node.assets["content.image"]?.alt) || str(c.caption);
      break;
    default:
      raw = Object.values(c).filter((v): v is string => typeof v === "string").join(" ");
  }
  return stripTags(raw).slice(0, TEXT_MAX);
}

function columnsOf(doc: WbDocument, root: WbNode): number {
  for (const id of root.children) {
    const n = doc.nodes[id];
    if (n && n.type === "container" && (n.style as JsonObject).direction === "row") {
      const kids = n.children.map((c) => doc.nodes[c]).filter((c): c is WbNode => c !== undefined && c.type === "container");
      // Cards sit in a row too: containers with a background are cards, not page columns.
      const cards = kids.some((k) => k.tokens["style.background"] !== undefined || (k.style as JsonObject).background !== undefined);
      return cards ? 1 : Math.max(1, kids.length);
    }
  }
  return 1;
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

export function extractContent(doc: WbDocument): { items: ContentItem[]; refs: Map<string, RefNode>; outline: string } {
  const items: ContentItem[] = [];
  const refs = new Map<string, RefNode>();
  const lines: string[] = [];

  doc.roots.forEach((rootId, si) => {
    const root = doc.nodes[rootId];
    if (!root) return;
    const cols = columnsOf(doc, root);
    lines.push(`section ${si + 1} (${cols} ${cols === 1 ? "column" : "columns"})`);
    const walk = (id: string): void => {
      const n = doc.nodes[id];
      if (!n) return;
      if (n.type === "container") {
        n.children.forEach(walk);
        return;
      }
      const ref = `c${items.length + 1}`;
      const text = textOf(n);
      const hasImage = Object.keys(n.assets).length > 0;
      items.push({ ref, type: n.type, text, sectionIndex: si, hasImage });
      refs.set(ref, { type: n.type, content: clone(n.content), assets: clone(n.assets), tokens: clone(n.tokens) });
      const tag = n.type === "heading" ? ` ${str((n.content as JsonObject).tag) || "h2"}` : "";
      lines.push(`  ${ref} ${n.type}${tag}: "${text.slice(0, OUTLINE_TEXT_MAX).replace(/"/g, "'")}"${hasImage && n.type !== "image" ? " [image]" : ""}`);
    };
    root.children.forEach(walk);
  });
  return { items, refs, outline: lines.join("\n") };
}
