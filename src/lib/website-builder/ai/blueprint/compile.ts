/**
 * Compiles a validated page blueprint into a document through DocBuilder. Deterministic, no model, no network.
 * Tokens only (no raw colours). Node shapes follow generate/nodes.ts so an AI page looks like the module's own.
 * When the finished tree does not validate, the sections that own the failing nodes are dropped and the page is
 * compiled again (at most 3 attempts).
 */
import { DocBuilder } from "../../generate/builder";
import type { NodeSpec } from "../../generate/builder";
import { esc, plain } from "../../generate/text-utils";
import { cardBgFor, toneFor } from "../../generate/layout";
import type { Tone } from "../../generate/layout";
import { stripAiDecoration } from "../../humanizer";
import type { ChannelKind, ChannelLinks } from "../../sources/types";
import { isBundledIcon } from "../../tree/icons-fa5";
import { isAllowedUrl } from "../../tree/text";
import { TREE_LIMITS } from "../../tree/types";
import type { AssetRef, JsonObject, WbDocument } from "../../tree/types";
import type { Bg, Block, CardItem, Column, ImageAspect, PageBlueprint, Section } from "./types";
import { youtubeId } from "./validate";

export interface BlueprintAsset {
  id: string;
  alt?: string;
  width?: number;
  height?: number;
}

export interface RefNode {
  type: string;
  content: JsonObject;
  assets: Record<string, AssetRef>;
  tokens: Record<string, string>;
}

export interface CompileInput {
  seed: string;
  pageKey: string;
  used: Set<string>;
  page: { pageId: string; title: string; slug: string };
  blueprint: PageBlueprint;
  assets: ReadonlyMap<string, BlueprintAsset>;
  /** Page key -> page id, for "page:<key>" links. */
  pages: ReadonlyMap<string, string>;
  channels: ChannelLinks | null;
  /** Re-design: existing widgets by ref. */
  refs?: ReadonlyMap<string, RefNode>;
}

export interface CompileResult {
  doc: WbDocument;
  dropped: string[];
  needsImage: string[];
}

const MAX_ATTEMPTS = 3;
const FALLBACK_ICON = "fas fa-check-circle";
const ICON_LIBRARY: Readonly<Record<string, string>> = { fas: "fa-solid", far: "fa-regular", fab: "fa-brands" };
const TYPO: Record<number, string> = { 1: "type.h1", 2: "type.h2", 3: "type.h3", 4: "type.body" };
const IMAGE_HEIGHT: Record<string, number> = { "1:1": 420, "4:3": 360, "16:9": 300 };
const SPACER_PX: Record<string, number> = { "space.block": 24, "space.section": 64 };
const CHANNEL_NAMES: Record<ChannelKind, string> = { facebook: "Facebook", instagram: "Instagram", tiktok: "TikTok", line: "LINE", youtube: "YouTube", phone: "Phone", email: "Email", map: "Map" };
const CHANNEL_ICONS: Record<ChannelKind, string> = {
  facebook: "fab fa-facebook", instagram: "fab fa-instagram", tiktok: "fab fa-tiktok", line: "fab fa-line", youtube: "fab fa-youtube",
  phone: "fas fa-phone-alt", email: "fas fa-envelope", map: "fas fa-map-marker-alt",
};

/** One line of plain text with no decoration and no markup characters. */
const t = (v: unknown, max: number): string => plain(stripAiDecoration(typeof v === "string" ? v : ""), max);

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

function iconFor(name: string | undefined): { value: string; library: string } {
  const raw = (name ?? "").trim().toLowerCase();
  const candidates: string[] = [];
  const full = /^(fas|far|fab)\s+fa-(.+)$/.exec(raw);
  if (full) candidates.push(`${full[1]} fa-${full[2]}`);
  const bare = raw.replace(/^(fas|far|fab)\s+/, "").replace(/^fa-/, "");
  if (/^[a-z0-9-]+$/.test(bare)) candidates.push(`fas fa-${bare}`, `far fa-${bare}`, `fab fa-${bare}`);
  const value = candidates.find((c) => isBundledIcon(c)) ?? FALLBACK_ICON;
  return { value, library: ICON_LIBRARY[value.slice(0, 3)] ?? "fa-solid" };
}

interface Resolved {
  url: string | null;
  text: string;
}

/** A web channel opens in a new tab like any other outside link; tel: and mailto: stay in place. */
function outsideLink(url: string): { url: string; newTab?: true } {
  return /^https?:\/\//i.test(url) ? { url, newTab: true } : { url };
}

export function channelValue(ch: ChannelLinks | null, kind: ChannelKind): Resolved | null {
  if (!ch) return null;
  const ok = (u: string): string | null => (u && isAllowedUrl(u) ? u : null);
  switch (kind) {
    case "facebook":
    case "instagram":
    case "tiktok":
    case "line": {
      const u = ok(ch[kind]);
      return u ? { url: u, text: CHANNEL_NAMES[kind] } : null;
    }
    case "youtube": {
      // A contact button goes to the brand's channel page; the first embedded video is the fallback.
      const u = ok(ch.youtubeChannel) ?? ok(ch.youtube[0] ?? "");
      return u ? { url: u, text: CHANNEL_NAMES.youtube } : null;
    }
    case "phone": {
      const p = (ch.phones[0] ?? "").trim();
      const digits = p.replace(/[^\d+]/g, "");
      return p && /\d/.test(digits) ? { url: `tel:${digits}`, text: t(p, 60) } : null;
    }
    case "email": {
      const e = (ch.emails[0] ?? "").trim();
      const u = ok(`mailto:${e}`);
      return e && u ? { url: u, text: t(e, 100) } : null;
    }
    case "map": {
      const address = t(ch.address, 300);
      const u = ok(ch.mapUrl);
      if (!u && !address) return null;
      return { url: u, text: address || CHANNEL_NAMES.map };
    }
  }
}

interface Ctx {
  si: number;
  bg: Bg;
  tone: Tone;
  align: "start" | "center";
  split: boolean;
  lastHeading: string;
  firstHeading: string;
  role: string;
}

class Attempt {
  readonly b: DocBuilder;
  readonly nodeSection = new Map<string, number>();
  readonly created: string[] = [];
  readonly dropped: string[] = [];
  readonly needsImage: string[] = [];
  readonly placed = new Set<string>();
  readonly sectionRefs = new Map<number, string[]>();
  private count = 0;
  private lastBg: Bg = "color.surface";
  private noted = new Set<string>();

  constructor(private readonly input: CompileInput, private readonly skip: ReadonlySet<number>, private readonly consumed: ReadonlySet<string>) {
    this.b = new DocBuilder(input.seed, input.pageKey, input.used);
  }

  private note(key: string, line: string): void {
    if (this.noted.has(key)) return;
    this.noted.add(key);
    this.dropped.push(line);
  }

  private add(type: string, parent: string | null, spec: NodeSpec, si: number): string | null {
    if (this.count >= TREE_LIMITS.maxNodes) {
      this.note("nodes", `page limit of ${TREE_LIMITS.maxNodes} nodes reached from section ${si + 1}, the rest was cut`);
      return null;
    }
    if (parent !== null && (this.b.nodes[parent]?.children.length ?? 0) >= TREE_LIMITS.maxChildren) {
      this.note(`kids${si}`, `section ${si + 1}: a container holds more than ${TREE_LIMITS.maxChildren} items, the rest was cut`);
      return null;
    }
    const id = this.b.add(type, parent, spec);
    this.count++;
    this.created.push(id);
    this.nodeSection.set(id, si);
    return id;
  }

  private alt(): Bg {
    this.lastBg = this.lastBg === "color.background" ? "color.surface" : "color.background";
    return this.lastBg;
  }

  run(): { doc: WbDocument | null; error: Error | null } {
    const secs = this.input.blueprint.sections;
    secs.forEach((s, i) => {
      if (!this.skip.has(i)) this.section(s, i);
    });
    this.appendUnplaced(secs.length);
    try {
      return { doc: this.b.finish(this.input.page), error: null };
    } catch (e) {
      return { doc: null, error: e instanceof Error ? e : new Error(String(e)) };
    }
  }

  /* ----- sections ----- */

  private section(sec: Section, si: number): void {
    const bg = sec.bg ?? this.alt();
    this.lastBg = bg;
    const tag = sec.role === "header" ? "header" : sec.role === "footer" ? "footer" : "section";
    const tokens: Record<string, string> = {
      "style.background": bg,
      "style.gap": "space.gap",
      "style.padding": sec.role === "header" ? "space.block" : "space.section",
      "responsive.mobile.style.padding": "space.block",
    };
    const assets: Record<string, AssetRef> = {};
    if (sec.bgAssetId) {
      if (this.input.assets.has(sec.bgAssetId)) assets["style.backgroundImage"] = { assetId: sec.bgAssetId, decorative: true };
      else {
        this.dropped.push(`section ${si + 1}: background image "${sec.bgAssetId}" is not an asset, ignored`);
        this.needsImage.push(`section ${si + 1}: background image for "${sec.role}"`);
      }
    }
    const root = this.add("container", null, {
      content: { htmlTag: tag },
      style: { contentWidth: sec.width, direction: "column", alignItems: "stretch", justify: "center" },
      tokens,
      assets,
    }, si);
    if (!root) return;
    const first = sec.columns.flatMap((c) => c.blocks).find((x) => x.t === "heading");
    const ctx: Ctx = {
      si, bg, tone: toneFor(bg), align: sec.variant === "centered" ? "center" : "start", split: sec.variant === "split-left" || sec.variant === "split-right",
      lastHeading: "", firstHeading: first && first.t === "heading" ? t(first.text, 80) : "", role: sec.role,
    };
    if (sec.columns.length === 1) {
      this.column(root, sec.columns[0] as Column, ctx);
    } else {
      const reverse = sec.variant === "split-right";
      const row = this.add("container", root, {
        content: {},
        style: { contentWidth: "full", direction: reverse ? "row-reverse" : "row", alignItems: ctx.split ? "center" : "stretch" },
        responsive: { mobile: { style: { direction: "column" } } },
        tokens: { "style.gap": "space.gap" },
      }, si);
      if (row) {
        for (const c of sec.columns) {
          const col = this.add("container", row, {
            content: {},
            style: { contentWidth: "full", direction: "column", alignItems: "stretch" },
            tokens: { "style.gap": "space.gap" },
          }, si);
          if (col) this.column(col, c, ctx);
        }
      }
    }
    if (this.prune(root, null)) this.dropped.push(`section ${si + 1}: nothing left to show, section removed`);
  }

  /** Removes containers that ended up empty. True when `id` itself was removed. */
  private prune(id: string, parent: string | null): boolean {
    const node = this.b.nodes[id];
    if (!node) return true;
    for (const c of [...node.children]) this.prune(c, id);
    if (node.type !== "container" || node.children.length > 0) return false;
    delete this.b.nodes[id];
    if (parent === null) {
      const i = this.b.roots.indexOf(id);
      if (i >= 0) this.b.roots.splice(i, 1);
    } else {
      const p = this.b.nodes[parent];
      if (p) p.children = p.children.filter((x) => x !== id);
    }
    return true;
  }

  private appendUnplaced(si: number): void {
    const refs = this.input.refs;
    if (!refs) return;
    const left = Array.from(refs.keys()).filter((k) => !this.placed.has(k) && !this.consumed.has(k));
    if (left.length === 0) return;
    this.dropped.push(`${left.length} existing widget(s) were not placed by the design and were appended at the end`);
    for (let i = 0; i < left.length; i += TREE_LIMITS.maxChildren - 2) {
      const bg = this.alt();
      const root = this.add("container", null, {
        content: { htmlTag: "section" },
        style: { contentWidth: "boxed", direction: "column", alignItems: "stretch", justify: "center" },
        tokens: { "style.background": bg, "style.gap": "space.gap", "style.padding": "space.section", "responsive.mobile.style.padding": "space.block" },
      }, si);
      if (!root) return;
      for (const key of left.slice(i, i + TREE_LIMITS.maxChildren - 2)) this.placeRef(root, key, si);
    }
  }

  /* ----- blocks ----- */

  private column(parent: string, col: Column, ctx: Ctx): void {
    const blocks = col.blocks;
    for (let k = 0; k < blocks.length; k++) {
      const bl = blocks[k] as Block;
      if (bl.t === "button") {
        const run: Array<Extract<Block, { t: "button" }>> = [bl];
        while (blocks[k + 1]?.t === "button") run.push(blocks[++k] as Extract<Block, { t: "button" }>);
        this.buttons(parent, run, ctx);
      } else this.block(parent, bl, ctx);
    }
  }

  private block(parent: string, bl: Block, ctx: Ctx): void {
    switch (bl.t) {
      case "heading": {
        const s = t(bl.text, 300);
        if (!s) return;
        ctx.lastHeading = s.slice(0, 80);
        this.heading(parent, s, bl.level, ctx.tone.heading, ctx, TYPO[bl.level]);
        return;
      }
      case "text":
        this.textNode(parent, bl.paras, bl.bullets, bl.ordered === true, ctx.tone.body, ctx);
        return;
      case "image": {
        const id = this.image(parent, bl.assetId, bl.alt, bl.aspect, ctx);
        if (!id && !this.input.assets.has(bl.assetId)) this.needsImage.push(`section ${ctx.si + 1}: image for "${ctx.lastHeading || ctx.firstHeading || ctx.role}"`);
        return;
      }
      case "cards":
        this.cards(parent, bl.items, bl.columns, ctx);
        return;
      case "faq":
        for (const it of bl.items) {
          this.heading(parent, t(it.q, 300), 3, ctx.tone.heading, ctx, "type.h3");
          this.textNode(parent, [it.a], undefined, false, ctx.tone.body, ctx);
        }
        return;
      case "table":
        this.table(parent, bl, ctx);
        return;
      case "steps":
        this.cards(parent, bl.items.map((s) => ({ title: s.title, body: s.body })), bl.items.length <= 4 ? Math.max(1, bl.items.length) : 3, ctx, true);
        return;
      case "video": {
        const id = youtubeId(bl.url);
        if (!id) {
          this.dropped.push(`section ${ctx.si + 1}: video url is not a YouTube link, dropped`);
          return;
        }
        this.add("video", parent, { content: { youtubeUrl: `https://www.youtube.com/watch?v=${id}`, aspect: "16:9" } }, ctx.si);
        return;
      }
      case "channels":
        for (const kind of bl.kinds) {
          const v = channelValue(this.input.channels, kind);
          if (!v) continue;
          this.iconBox(parent, { icon: CHANNEL_ICONS[kind], title: v.text, link: v.url ? outsideLink(v.url) : null }, ctx);
        }
        return;
      case "spacer":
        this.add("spacer", parent, { style: { height: { value: SPACER_PX[bl.size] ?? 24, unit: "px" } } }, ctx.si);
        return;
      case "ref":
        this.placeRef(parent, bl.ref, ctx.si);
        return;
    }
  }

  private placeRef(parent: string, key: string, si: number): void {
    const r = this.input.refs?.get(key);
    if (!r) {
      this.dropped.push(`section ${si + 1}: unknown ref "${key}", dropped`);
      return;
    }
    if (this.placed.has(key)) {
      this.dropped.push(`section ${si + 1}: ref "${key}" was already placed, dropped`);
      return;
    }
    const id = this.add(r.type, parent, { content: clone(r.content), assets: clone(r.assets), tokens: clone(r.tokens) }, si);
    if (!id) return;
    this.placed.add(key);
    const list = this.sectionRefs.get(si) ?? [];
    list.push(key);
    this.sectionRefs.set(si, list);
  }

  private heading(parent: string, text: string, level: number, color: string, ctx: Ctx, typo?: string, link?: JsonObject | null): string | null {
    const content: Record<string, unknown> = { text: esc(text), tag: `h${level}` };
    if (link) content.link = link;
    return this.add("heading", parent, {
      content: content as JsonObject,
      style: { align: ctx.align },
      tokens: { "style.color": color, "style.typography": typo ?? TYPO[level] ?? "type.body" },
    }, ctx.si);
  }

  private textNode(parent: string, paras: string[], bullets: string[] | undefined, ordered: boolean, color: string, ctx: Ctx, bold = false): string | null {
    let html = paras.map((p) => t(p, 1500)).filter((p) => p.length > 0).map((p) => `<p>${bold ? "<strong>" : ""}${esc(p)}${bold ? "</strong>" : ""}</p>`).join("");
    const items = (bullets ?? []).map((x) => t(x, 300)).filter((x) => x.length > 0);
    if (items.length > 0) {
      const tag = ordered ? "ol" : "ul";
      html += `<${tag}>${items.map((x) => `<li>${esc(x)}</li>`).join("")}</${tag}>`;
    }
    if (!html) return null;
    return this.add("text", parent, {
      content: { html },
      style: { align: ctx.align },
      tokens: { "style.color": color, "style.typography": "type.body" },
    }, ctx.si);
  }

  private image(parent: string, assetId: string, alt: string, aspect: ImageAspect, ctx: Ctx): string | null {
    const asset = this.input.assets.get(assetId);
    if (!asset) return null;
    const style: Record<string, unknown> = { align: "center", width: { value: 100, unit: "%" } };
    const responsive: Record<string, unknown> = {};
    const h = IMAGE_HEIGHT[aspect];
    if (h) {
      style.height = { value: h, unit: "px" };
      style.fit = "cover";
      responsive.mobile = { style: { height: { value: Math.round(h * 0.6), unit: "px" } } };
    }
    return this.add("image", parent, {
      content: { size: "large" },
      style: style as JsonObject,
      responsive: responsive as never,
      tokens: { "style.radius": "space.radius" },
      assets: { "content.image": { assetId, alt: t(alt, 200) || t(asset.alt, 200) || ctx.lastHeading || "Image" } },
    }, ctx.si);
  }

  private iconBox(parent: string, o: { icon: string; title: string; description?: string; link?: JsonObject | null }, ctx: Ctx, tone: Tone = ctx.tone): string | null {
    const ic = iconFor(o.icon);
    const content: Record<string, unknown> = { icon: ic, title: esc(t(o.title, 200)), titleTag: "h3" };
    if (o.description) content.description = esc(t(o.description, 400));
    if (o.link) content.link = o.link;
    return this.add("icon-box", parent, {
      content: content as JsonObject,
      style: { position: "block-start", textAlign: ctx.align, iconSize: { value: 40, unit: "px" } },
      tokens: {
        "style.iconColor": tone.icon,
        "style.titleColor": tone.heading,
        "style.titleTypography": "type.h3",
        "style.descriptionColor": tone.body,
        "style.descriptionTypography": "type.body",
      },
    }, ctx.si);
  }

  /** The link a "to" value stands for, or null with a note in `dropped`. */
  private link(to: string, what: string, si: number): JsonObject | null {
    if (to.startsWith("page:")) {
      const id = this.input.pages.get(to.slice(5));
      if (id) return { pageId: id };
      this.dropped.push(`section ${si + 1}: ${what} dropped, page "${to.slice(5)}" is unknown`);
      return null;
    }
    if (to.startsWith("channel:")) {
      const kind = to.slice(8) as ChannelKind;
      const v = channelValue(this.input.channels, kind);
      if (v?.url) return outsideLink(v.url);
      this.dropped.push(`section ${si + 1}: ${what} dropped, no stored value for channel "${kind}"`);
      return null;
    }
    if (/^https?:\/\//i.test(to) && isAllowedUrl(to)) return { url: to, newTab: true };
    this.dropped.push(`section ${si + 1}: ${what} dropped, "${to.slice(0, 40)}" is not a usable link`);
    return null;
  }

  private buttons(parent: string, run: Array<Extract<Block, { t: "button" }>>, ctx: Ctx): void {
    const items = run
      .map((b) => ({ b, link: this.link(b.to, `button "${b.label}"`, ctx.si) }))
      .filter((x): x is { b: Extract<Block, { t: "button" }>; link: JsonObject } => x.link !== null && t(x.b.label, 80).length > 0);
    if (items.length === 0) return;
    const holder = this.add("container", parent, {
      content: {},
      style: { contentWidth: "full", direction: "row", alignItems: "center", justify: ctx.align === "center" ? "center" : "start" },
      responsive: { mobile: { style: { direction: "column", alignItems: "stretch" } } },
      tokens: { "style.gap": "space.gap" },
    }, ctx.si);
    if (!holder) return;
    for (const { b, link } of items) {
      const primary = b.style !== "secondary";
      const secondary = ctx.bg === "color.surface" ? "color.background" : "color.surface";
      this.add("button", holder, {
        content: { text: t(b.label, 80), link },
        style: { size: "md", align: "center" },
        tokens: {
          "style.background": primary ? ctx.tone.buttonBg : secondary,
          "style.textColor": primary ? ctx.tone.buttonText : "color.text",
          "style.typography": "type.button",
          "style.radius": "space.radius",
        },
      }, ctx.si);
    }
  }

  private cards(parent: string, items: Array<CardItem | { title: string; body: string }>, perRow: number, ctx: Ctx, numbered = false): void {
    const cardBg = cardBgFor(ctx.bg);
    const tone = toneFor(cardBg);
    for (let i = 0; i < items.length; i += perRow) {
      const row = this.add("container", parent, {
        content: {},
        style: { contentWidth: "full", direction: "row", alignItems: "stretch" },
        responsive: { mobile: { style: { direction: "column" } } },
        tokens: { "style.gap": "space.gap" },
      }, ctx.si);
      if (!row) return;
      items.slice(i, i + perRow).forEach((raw, j) => {
        const it = raw as CardItem;
        const card = this.add("container", row, {
          content: {},
          style: { contentWidth: "full", direction: "column", alignItems: "stretch" },
          tokens: { "style.gap": "space.gap", "style.background": cardBg, "style.padding": "space.block", "style.radius": "space.radius" },
        }, ctx.si);
        if (!card) return;
        const link = it.to ? this.link(it.to, `card "${t(it.title, 40)}" link`, ctx.si) : null;
        const hasImage = !!it.assetId && this.input.assets.has(it.assetId);
        const cctx: Ctx = { ...ctx, bg: cardBg, tone };
        if (numbered) this.add("heading", card, { content: { text: String(i + j + 1), tag: "p" }, style: { align: ctx.align }, tokens: { "style.color": tone.icon, "style.typography": "type.h2" } }, ctx.si);
        if (hasImage && it.assetId) this.image(card, it.assetId, it.title, "auto", cctx);
        if (!hasImage && it.icon && !numbered) {
          this.iconBox(card, { icon: it.icon, title: it.title, description: it.body || undefined, link }, cctx, tone);
        } else {
          this.heading(card, t(it.title, 300), 3, tone.heading, cctx, "type.h3", link);
          if (it.body) this.textNode(card, [it.body], undefined, false, tone.body, cctx);
        }
        if (it.price) this.textNode(card, [it.price], undefined, false, tone.heading, cctx, true);
      });
    }
  }

  private table(parent: string, bl: Extract<Block, { t: "table" }>, ctx: Ctx): void {
    const width = Math.max(bl.header?.length ?? 0, ...bl.rows.map((r) => r.length), 1);
    const cellTone = ctx.tone;
    const addRow = (cells: string[], header: boolean): void => {
      const tokens: Record<string, string> = { "style.gap": "space.gap" };
      if (header) {
        tokens["style.background"] = "color.primary";
        tokens["style.padding"] = "space.gap";
        tokens["style.radius"] = "space.radius";
      }
      const row = this.add("container", parent, {
        content: {},
        style: { contentWidth: "full", direction: "row", alignItems: "stretch", wrap: "nowrap" },
        responsive: { mobile: { style: { direction: "column" } } },
        tokens,
      }, ctx.si);
      if (!row) return;
      const tone = header ? toneFor("color.primary") : cellTone;
      for (let c = 0; c < width; c++) {
        const cell = this.add("container", row, {
          content: {},
          style: { contentWidth: "full", direction: "column", alignItems: "stretch", width: { value: Math.floor(100 / width), unit: "%" } },
          responsive: { mobile: { style: { width: { value: 100, unit: "%" } } } },
          tokens: { "style.gap": "space.gap" },
        }, ctx.si);
        if (!cell) return;
        this.textNode(cell, [t(cells[c] ?? "", 200) || "-"], undefined, false, tone.body, { ...ctx, align: "start" }, header);
      }
    };
    if (bl.header && bl.header.length > 0) addRow(bl.header, true);
    for (const r of bl.rows) addRow(r, false);
  }
}

/** Failing node ids in a validation message ("code@nodes.<id>..., ..."). */
function failingNodes(message: string): string[] {
  const out: string[] = [];
  const re = /nodes\.([0-9a-f]{7})/g;
  for (let m = re.exec(message); m; m = re.exec(message)) if (m[1] && !out.includes(m[1])) out.push(m[1]);
  return out;
}

export function compilePage(input: CompileInput): CompileResult {
  const skip = new Set<number>();
  const consumed = new Set<string>();
  const notes: string[] = [];
  let lastError: Error | null = null;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const a = new Attempt(input, skip, consumed);
    const { doc, error } = a.run();
    if (doc && doc.roots.length === 0) {
      for (const id of a.created) input.used.delete(id);
      throw new Error(`compile: page "${input.pageKey}" has no section left after dropping ${notes.length} that did not validate`);
    }
    if (doc) return { doc, dropped: [...notes, ...a.dropped], needsImage: a.needsImage };
    for (const id of a.created) input.used.delete(id);
    lastError = error;
    if (attempt === MAX_ATTEMPTS || !error) break;
    const bad = new Set<number>();
    for (const id of failingNodes(error.message)) {
      const si = a.nodeSection.get(id);
      if (si !== undefined && !skip.has(si)) bad.add(si);
    }
    if (bad.size === 0) break;
    for (const si of Array.from(bad)) {
      skip.add(si);
      for (const r of a.sectionRefs.get(si) ?? []) consumed.add(r);
      notes.push(`section ${si + 1}: dropped, it did not validate (${error.message.replace(/^.*?: /, "").slice(0, 160)})`);
    }
  }
  throw lastError ?? new Error("compile: page did not validate");
}
