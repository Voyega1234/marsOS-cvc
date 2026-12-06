/**
 * Lenient validators for the page blueprint and the site plan. A bad block, card, row, column or section is dropped
 * and described in `dropped`; the answer fails only when nothing usable is left.
 * Every text goes through stripAiDecoration and loses angle brackets, so nothing can be read as HTML.
 */
import { stripAiDecoration } from "../../humanizer";
import { CHANNEL_KINDS } from "../../sources/types";
import type { ChannelKind } from "../../sources/types";
import { capStr, isObj } from "../parse";
import type { Validated } from "../parse";
import { BG_VALUES, BLUEPRINT_LIMITS as L, IMAGE_ASPECTS, PLAN_LIMITS as P, SECTION_ROLES, SECTION_VARIANTS, SPACER_SIZES } from "./types";
import type { Bg, Block, CardItem, Column, PageBlueprint, PlanPage, PlanSection, Section, SectionRole, SitePlan } from "./types";

export interface BlueprintKnown {
  assetIds: ReadonlySet<string>;
  pageKeys: ReadonlySet<string>;
  allowedUrls: ReadonlySet<string>;
  refs?: ReadonlySet<string>;
}

export interface PlanKnown {
  assetIds: ReadonlySet<string>;
  sourceRefs: ReadonlySet<string>;
}

const YT_RE = /^(?:https?:\/\/)?(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?(?:[^#]*&)?v=|embed\/|shorts\/|live\/)|youtube-nocookie\.com\/embed\/|youtu\.be\/)([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])/i;

/** The 11-character id of a YouTube watch, share, embed or shorts URL, or null. */
export function youtubeId(url: string): string | null {
  if (typeof url !== "string") return null;
  const m = YT_RE.exec(url.trim());
  return m?.[1] ?? null;
}

/** One cleaned string: no decoration, no angle brackets, trimmed, capped. */
function text(v: unknown, max: number): string {
  if (typeof v !== "string") return "";
  return capStr(stripAiDecoration(v).replace(/[<>]/g, ""), max);
}

/** Same, on one line. */
function line(v: unknown, max: number): string {
  return capStr(text(v, max * 3).replace(/\s+/g, " "), max);
}

function lines(v: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const x of v) {
    const s = line(x, maxLen);
    if (s) out.push(s);
    if (out.length >= maxItems) break;
  }
  return out;
}

const CHANNEL_SET: ReadonlySet<string> = new Set(CHANNEL_KINDS);
const URL_RE = /^https?:\/\/[^\s/?#]+\S*$/i;

/** True when `to` is a link the blueprint may use. */
function linkOk(to: string, known: BlueprintKnown): string | null {
  if (to.startsWith("page:")) return known.pageKeys.has(to.slice(5)) ? null : `unknown page "${to.slice(5)}"`;
  if (to.startsWith("channel:")) return CHANNEL_SET.has(to.slice(8)) ? null : `unknown channel "${to.slice(8)}"`;
  if (URL_RE.test(to) && known.allowedUrls.has(to)) return null;
  return "link target is not a page, a channel or an allowed URL";
}

function pick<T extends string>(v: unknown, values: readonly T[], fallback: T): T {
  return typeof v === "string" && (values as readonly string[]).includes(v) ? (v as T) : fallback;
}

function clampInt(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === "number" && Number.isFinite(v) ? Math.round(v) : fallback;
  return Math.min(max, Math.max(min, n));
}

function card(raw: unknown, known: BlueprintKnown, where: string, dropped: string[]): CardItem | null {
  if (!isObj(raw)) {
    dropped.push(`${where}: card is not an object`);
    return null;
  }
  const title = line(raw.title, L.cardTitleChars);
  if (!title) {
    dropped.push(`${where}: card without a title`);
    return null;
  }
  const out: CardItem = { title, body: text(raw.body, L.cardBodyChars) };
  const price = line(raw.price, L.priceChars);
  if (price) out.price = price;
  if (typeof raw.assetId === "string" && raw.assetId) {
    if (known.assetIds.has(raw.assetId)) out.assetId = raw.assetId;
    else dropped.push(`${where}: card image "${raw.assetId.slice(0, 40)}" is not an asset, image removed`);
  }
  const icon = line(raw.icon, L.iconChars);
  if (icon) out.icon = icon;
  if (typeof raw.to === "string" && raw.to) {
    const bad = linkOk(raw.to.trim(), known);
    if (bad) dropped.push(`${where}: card link removed, ${bad}`);
    else out.to = raw.to.trim();
  }
  return out;
}

function block(raw: unknown, known: BlueprintKnown, where: string, dropped: string[]): Block | null {
  if (!isObj(raw)) {
    dropped.push(`${where}: block is not an object`);
    return null;
  }
  const t = raw.t;
  switch (t) {
    case "heading": {
      const s = line(raw.text, L.headingChars);
      if (!s) {
        dropped.push(`${where}: heading without text`);
        return null;
      }
      return { t, text: s, level: clampInt(raw.level, 1, 4, 2) as 1 | 2 | 3 | 4 };
    }
    case "text": {
      const src = Array.isArray(raw.paras) ? raw.paras : typeof raw.text === "string" ? [raw.text] : [];
      const paras: string[] = [];
      for (const p of src) {
        const s = text(p, L.paraChars);
        if (s) paras.push(s);
        if (paras.length >= L.paras) break;
      }
      const bullets = lines(raw.bullets, L.bullets, L.bulletChars);
      if (paras.length === 0 && bullets.length === 0) {
        dropped.push(`${where}: text without content`);
        return null;
      }
      const out: Block = { t, paras };
      if (bullets.length > 0) {
        out.bullets = bullets;
        if (raw.ordered === true) out.ordered = true;
      }
      return out;
    }
    case "image": {
      const id = typeof raw.assetId === "string" ? raw.assetId : "";
      if (!known.assetIds.has(id)) {
        dropped.push(`${where}: unknown asset "${id.slice(0, 40)}", image dropped`);
        return null;
      }
      return { t, assetId: id, alt: line(raw.alt, L.altChars), aspect: pick(raw.aspect, IMAGE_ASPECTS, "auto") };
    }
    case "button": {
      const label = line(raw.label, L.labelChars);
      const to = typeof raw.to === "string" ? raw.to.trim() : "";
      if (!label) {
        dropped.push(`${where}: button without a label`);
        return null;
      }
      const bad = linkOk(to, known);
      if (bad) {
        dropped.push(`${where}: button "${label}" dropped, ${bad}`);
        return null;
      }
      return { t, label, to, style: raw.style === "secondary" ? "secondary" : "primary" };
    }
    case "cards": {
      const src = Array.isArray(raw.items) ? raw.items : [];
      const items: CardItem[] = [];
      src.forEach((c, i) => {
        if (items.length >= L.cardItems) {
          if (i === L.cardItems) dropped.push(`${where}: more than ${L.cardItems} cards, extra cards cut`);
          return;
        }
        const it = card(c, known, `${where} card ${i + 1}`, dropped);
        if (it) items.push(it);
      });
      if (items.length === 0) {
        dropped.push(`${where}: cards without items`);
        return null;
      }
      return { t, columns: clampInt(raw.columns, 1, 4, 3) as 1 | 2 | 3 | 4, items };
    }
    case "faq": {
      const src = Array.isArray(raw.items) ? raw.items : [];
      const items: Array<{ q: string; a: string }> = [];
      src.forEach((it, i) => {
        if (items.length >= L.faqItems) {
          if (i === L.faqItems) dropped.push(`${where}: more than ${L.faqItems} questions, extra questions cut`);
          return;
        }
        const q = isObj(it) ? line(it.q, L.faqQChars) : "";
        const a = isObj(it) ? text(it.a, L.faqAChars) : "";
        if (q && a) items.push({ q, a });
        else dropped.push(`${where} question ${i + 1}: needs both q and a`);
      });
      if (items.length === 0) return null;
      return { t, items };
    }
    case "table": {
      const header = lines(raw.header, L.tableCols, L.cellChars);
      const rows: string[][] = [];
      const src = Array.isArray(raw.rows) ? raw.rows : [];
      src.forEach((r, i) => {
        if (rows.length >= L.tableRows) {
          if (i === L.tableRows) dropped.push(`${where}: more than ${L.tableRows} rows, extra rows cut`);
          return;
        }
        if (!Array.isArray(r)) {
          dropped.push(`${where} row ${i + 1}: not a list of cells`);
          return;
        }
        const cells = r.slice(0, L.tableCols).map((c) => line(c, L.cellChars));
        if (cells.every((c) => c === "")) dropped.push(`${where} row ${i + 1}: empty row`);
        else rows.push(cells);
      });
      if (rows.length === 0) {
        dropped.push(`${where}: table without rows`);
        return null;
      }
      return header.length > 0 ? { t, header, rows } : { t, rows };
    }
    case "steps": {
      const src = Array.isArray(raw.items) ? raw.items : [];
      const items: Array<{ title: string; body: string }> = [];
      src.forEach((it, i) => {
        if (items.length >= L.stepItems) {
          if (i === L.stepItems) dropped.push(`${where}: more than ${L.stepItems} steps, extra steps cut`);
          return;
        }
        const title = isObj(it) ? line(it.title, L.stepTitleChars) : "";
        if (!title) dropped.push(`${where} step ${i + 1}: no title`);
        else items.push({ title, body: isObj(it) ? text(it.body, L.stepBodyChars) : "" });
      });
      if (items.length === 0) return null;
      return { t, items };
    }
    case "video": {
      const id = youtubeId(typeof raw.url === "string" ? raw.url : "");
      if (!id) {
        dropped.push(`${where}: video url is not a YouTube link`);
        return null;
      }
      return { t, url: `https://www.youtube.com/watch?v=${id}` };
    }
    case "channels": {
      const kinds: ChannelKind[] = [];
      for (const k of Array.isArray(raw.kinds) ? raw.kinds : []) {
        if (typeof k === "string" && CHANNEL_SET.has(k) && !kinds.includes(k as ChannelKind)) kinds.push(k as ChannelKind);
      }
      if (kinds.length === 0) {
        dropped.push(`${where}: channels without a known kind`);
        return null;
      }
      return { t, kinds };
    }
    case "spacer":
      return { t, size: pick(raw.size, SPACER_SIZES, "space.block") };
    case "ref": {
      const ref = typeof raw.ref === "string" ? raw.ref : "";
      if (!known.refs || !known.refs.has(ref)) {
        dropped.push(`${where}: unknown ref "${ref.slice(0, 20)}"`);
        return null;
      }
      return { t, ref };
    }
    default:
      dropped.push(`${where}: unknown block type "${typeof t === "string" ? t.slice(0, 30) : String(t)}"`);
      return null;
  }
}

function section(raw: unknown, index: number, known: BlueprintKnown, dropped: string[]): Section | null {
  const at = `section ${index + 1}`;
  if (!isObj(raw)) {
    dropped.push(`${at}: not an object`);
    return null;
  }
  const rawCols = Array.isArray(raw.columns) ? raw.columns : [];
  if (rawCols.length === 0) {
    dropped.push(`${at}: no columns`);
    return null;
  }
  if (rawCols.length > L.columns) dropped.push(`${at}: more than ${L.columns} columns, extra columns cut`);
  const multi = rawCols.length > 1;
  const columns: Column[] = [];
  rawCols.slice(0, L.columns).forEach((c, ci) => {
    const colAt = multi ? `${at} column ${ci + 1}` : at;
    if (!isObj(c) || !Array.isArray(c.blocks)) {
      dropped.push(`${colAt}: column without a blocks list`);
      return;
    }
    if (c.blocks.length > L.blocks) dropped.push(`${colAt}: more than ${L.blocks} blocks, extra blocks cut`);
    const blocks: Block[] = [];
    c.blocks.slice(0, L.blocks).forEach((b, bi) => {
      const out = block(b, known, `${colAt} block ${bi + 1}`, dropped);
      if (out) blocks.push(out);
    });
    if (blocks.length > 0) columns.push({ blocks });
    else dropped.push(`${colAt}: no usable blocks, column dropped`);
  });
  if (columns.length === 0) {
    dropped.push(`${at}: no usable columns, section dropped`);
    return null;
  }
  const role: SectionRole = pick(raw.role, SECTION_ROLES, "text");
  const out: Section = {
    role,
    variant: pick(raw.variant, SECTION_VARIANTS, "stacked"),
    width: raw.width === "full" ? "full" : "boxed",
    bg: pick<Bg | "">(raw.bg, [...BG_VALUES, ""], "") || null,
    columns,
  };
  if (typeof raw.bgAssetId === "string" && raw.bgAssetId) {
    if (known.assetIds.has(raw.bgAssetId)) out.bgAssetId = raw.bgAssetId;
    else dropped.push(`${at}: unknown background asset "${raw.bgAssetId.slice(0, 40)}", background image removed`);
  }
  return out;
}

export function validatePageBlueprint(data: unknown, known: BlueprintKnown): Validated<PageBlueprint> {
  if (!isObj(data)) return { ok: false, problems: ["blueprint is not an object"] };
  if (!Array.isArray(data.sections)) return { ok: false, problems: ["blueprint has no sections list"] };
  const dropped: string[] = [];
  if (data.sections.length > L.sections) dropped.push(`more than ${L.sections} sections, extra sections cut`);
  const sections: Section[] = [];
  data.sections.slice(0, L.sections).forEach((s, i) => {
    const out = section(s, i, known, dropped);
    if (out) sections.push(out);
  });
  if (sections.length === 0) return { ok: false, problems: ["no section with usable content", ...dropped] };
  return { ok: true, value: { sections }, dropped };
}

/* ---------- site plan ---------- */

const KEY_RE = /^[a-z0-9-]{1,40}$/;
const SLUG_RE = /^[a-z0-9-]*$/;
const SRC_RE = /^S\d{1,3}$/;

function planSection(raw: unknown, at: string, known: PlanKnown, dropped: string[]): PlanSection | null {
  if (!isObj(raw)) {
    dropped.push(`${at}: not an object`);
    return null;
  }
  const refs: string[] = [];
  for (const r of Array.isArray(raw.sourceRefs) ? raw.sourceRefs : []) {
    if (typeof r !== "string" || !SRC_RE.test(r) || !known.sourceRefs.has(r)) {
      dropped.push(`${at}: source ref "${String(r).slice(0, 12)}" removed`);
    } else if (!refs.includes(r) && refs.length < P.sourceRefs) refs.push(r);
  }
  const ids: string[] = [];
  for (const a of Array.isArray(raw.assetIds) ? raw.assetIds : []) {
    if (typeof a !== "string" || !known.assetIds.has(a)) {
      dropped.push(`${at}: asset "${String(a).slice(0, 40)}" removed`);
    } else if (!ids.includes(a) && ids.length < P.assetIds) ids.push(a);
  }
  return { role: pick(raw.role, SECTION_ROLES, "text"), brief: text(raw.brief, P.briefChars), sourceRefs: refs, assetIds: ids };
}

export function validateSitePlan(data: unknown, known: PlanKnown): Validated<SitePlan> {
  if (!isObj(data)) return { ok: false, problems: ["plan is not an object"] };
  if (!Array.isArray(data.pages)) return { ok: false, problems: ["plan has no pages list"] };
  const dropped: string[] = [];
  if (data.pages.length > P.pages) dropped.push(`more than ${P.pages} pages, extra pages cut`);
  const pages: PlanPage[] = [];
  const keys = new Set<string>();
  data.pages.slice(0, P.pages).forEach((raw, i) => {
    const at = `page ${i + 1}`;
    if (!isObj(raw)) {
      dropped.push(`${at}: not an object`);
      return;
    }
    const key = typeof raw.key === "string" ? raw.key : "";
    if (!KEY_RE.test(key)) {
      dropped.push(`${at}: bad key "${key.slice(0, 40)}"`);
      return;
    }
    if (keys.has(key)) {
      dropped.push(`${at}: duplicate key "${key}"`);
      return;
    }
    let slug = typeof raw.slug === "string" ? raw.slug.trim() : "";
    if (slug.length > P.slugChars || !SLUG_RE.test(slug)) {
      dropped.push(`${at}: bad slug "${slug.slice(0, 40)}", using the key`);
      slug = key;
    }
    const secs: PlanSection[] = [];
    const src = Array.isArray(raw.sections) ? raw.sections : [];
    if (src.length > P.sections) dropped.push(`${at}: more than ${P.sections} sections, extra sections cut`);
    src.slice(0, P.sections).forEach((s, si) => {
      const out = planSection(s, `${at} section ${si + 1}`, known, dropped);
      if (out) secs.push(out);
    });
    if (secs.length === 0) {
      dropped.push(`${at}: no sections, page dropped`);
      return;
    }
    keys.add(key);
    pages.push({ key, title: line(raw.title, P.titleChars) || key, slug, purpose: text(raw.purpose, P.purposeChars), sections: secs });
  });
  if (pages.length === 0) return { ok: false, problems: ["no usable page in the plan", ...dropped] };
  const nav: string[] = [];
  for (const k of Array.isArray(data.nav) ? data.nav : []) {
    if (typeof k === "string" && keys.has(k) && !nav.includes(k)) nav.push(k);
    else dropped.push(`nav: "${String(k).slice(0, 40)}" is not a page key`);
  }
  return { ok: true, value: { pages, nav: nav.length > 0 ? nav : pages.map((p) => p.key), styleNotes: text(data.styleNotes, P.styleNotesChars) }, dropped };
}
