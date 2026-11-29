/**
 * Site package builder: compiled pages + kit + navigation + seo -> the deterministic package the
 * MarsOS Website Bridge imports. Spec: ENGINE §1 (`compileSite`), BRIDGE_API §4.1.
 * Pure and synchronous: no clock, no randomness, no environment, no network, no AI. Same input, same bytes.
 */
import { canonicalJson } from "../tree/canonical";
import { MIN_ELEMENTOR } from "../tree/types";
import type { WbDocument } from "../tree/types";
import { compileDocument } from "./compile";
import { compileKit } from "./kit";
import {
  buildManifest, checkPackageLimits, isValidPackageId, jsonFile, makeFile, packageHashOf,
} from "./package";
import type {
  NavItemInput, NavMenuInput, PackageFile, SeoInput, SiteAssetInput, SiteInput, SitePackage,
} from "./site-types";
import type { CompileResult, ElementorElement, ValidationIssue } from "./types";

/** Tested Elementor version written to required-dependencies.json (BRIDGE_API §4.1). */
export const TESTED_ELEMENTOR = "4.4.2";

const SHA_REF = /^sha256:[0-9a-f]{64}$/;
const ASSET_ID = /^[A-Za-z0-9_-]{1,64}$/;
const BRIDGE_SLUG = /^[a-z0-9%]+(?:-[a-z0-9%]+)*$/;
const MENU_KEY = /^[a-z0-9_-]{1,40}$/;
const NAV_ID = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_ASSETS = 500;
const MAX_MENUS = 10;
const MAX_MENU_ITEMS = 30;
const SEO_MAX = { title: 300, metadesc: 320, focuskw: 100 } as const;

const err = (code: string, path: string): ValidationIssue => ({ code, path, severity: "error" });
const warn = (code: string, path: string): ValidationIssue => ({ code, path, severity: "warning" });

const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const isPlain = (s: unknown, max: number): s is string =>
  typeof s === "string" && s.length > 0 && Array.from(s).length <= max && !/[<>\u0000]/.test(s);
const hasOwn = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);

function isSafeUrl(url: string): boolean {
  if (url.length === 0 || url.length > 2048 || /[\s\u0000-\u001f<>"]/.test(url)) return false;
  if (/^https?:\/\/[^/]/i.test(url)) return true;
  if (url.startsWith("/") && !url.startsWith("//")) return true;
  if (url.startsWith("#")) return true;
  return /^(mailto|tel):[^\s]+$/i.test(url);
}

function walkElements(list: readonly ElementorElement[], visit: (el: ElementorElement) => void): void {
  for (const el of list) {
    visit(el);
    walkElements(el.elements, visit);
  }
}

/** Elementor MEDIA values (`{id:number, url:string}`) anywhere in a settings tree. */
function collectMediaIds(value: unknown, out: Set<number>): void {
  if (Array.isArray(value)) {
    for (const v of value) collectMediaIds(v, out);
  } else if (typeof value === "object" && value !== null) {
    const rec = value as Record<string, unknown>;
    if (typeof rec.id === "number" && typeof rec.url === "string") out.add(rec.id);
    for (const key of Object.keys(rec)) collectMediaIds(rec[key], out);
  }
}

interface CompiledPage {
  id: string;
  doc: WbDocument;
  result: CompileResult;
  template: boolean;
  status: "publish" | "draft";
}

function validateMeta(input: SiteInput, issues: ValidationIssue[]): void {
  for (const key of ["projectId", "packageId", "deploymentId"] as const) {
    if (typeof input[key] !== "string" || !isValidPackageId(input[key])) issues.push(err("E-S01", key));
  }
  if (typeof input.compilerVersion !== "string" || input.compilerVersion.length === 0 || input.compilerVersion.length > 64) {
    issues.push(err("E-S01", "compilerVersion"));
  }
  if (input.target.mode !== "preview" && input.target.mode !== "final") issues.push(err("E-S01", "target.mode"));
  if (!/^https?:\/\/[^\s/]+[^\s]*$/i.test(input.target.siteUrl) || input.target.siteUrl.length > 2048) issues.push(err("E-S01", "target.siteUrl"));
  if (typeof input.designMd !== "string" || input.designMd.includes("\u0000")) issues.push(err("E-S14", "designMd"));
}

function buildAssetIndex(input: SiteInput, issues: ValidationIssue[]): Array<Record<string, unknown>> {
  const rows: Array<Record<string, unknown>> = [];
  const seen = new Set<string>();
  if (input.assetFiles.length > MAX_ASSETS) issues.push(err("E-S08", "assetFiles"));
  const sorted: SiteAssetInput[] = [...input.assetFiles].sort((a, b) => byCodeUnit(a.assetId, b.assetId));
  for (const a of sorted) {
    const path = `assets/index.json#${a.assetId}`;
    const entry = ASSET_ID.test(a.assetId) && hasOwn(input.assets, a.assetId) ? input.assets[a.assetId] : undefined;
    if (!ASSET_ID.test(a.assetId) || seen.has(a.assetId)) issues.push(err("E-S08", path));
    seen.add(a.assetId);
    if (!entry || !Number.isInteger(entry.attachmentId) || entry.attachmentId < 1) {
      issues.push(err("E-S08", path));
      continue;
    }
    if (!SHA_REF.test(a.sha256)) issues.push(err("E-S08", `${path}/sha256`));
    const alt = a.alt ?? entry.alt ?? "";
    if (typeof alt !== "string" || alt.length > 1000 || /[<>]/.test(alt)) issues.push(err("E-S08", `${path}/alt`));
    rows.push({ alt, assetId: a.assetId, attachmentId: entry.attachmentId, decorative: a.decorative === true, sha256: a.sha256 });
  }
  return rows;
}

function buildSeo(input: SiteInput, pageIds: ReadonlySet<string>, assetIds: ReadonlySet<string>, issues: ValidationIssue[]): { pages: Record<string, unknown> } {
  const pages: Record<string, unknown> = {};
  const seo: Record<string, SeoInput> = input.seo ?? {};
  for (const id of Object.keys(seo).sort(byCodeUnit)) {
    const s = seo[id];
    const base = `seo.json#${id}`;
    if (!s) continue;
    if (!pageIds.has(id)) {
      issues.push(err("E-S11", base));
      continue;
    }
    const entry: Record<string, unknown> = { noindex: s.noindex === true };
    for (const field of ["title", "metadesc", "focuskw"] as const) {
      const v = s[field];
      // Same rule as the bridge plugin: only text Yoast stores unchanged (no markup, control characters, "%%", percent codes, stray spaces).
      if (typeof v !== "string" || Array.from(v).length > SEO_MAX[field] || /[<>\u0000-\u001f\u007f]|%%|%[a-f0-9]{2}/i.test(v) || v.trim() !== v || v.indexOf("  ") !== -1) issues.push(err("E-S11", `${base}/${field}`));
      else entry[field] = v;
    }
    if (s.canonical !== undefined) {
      if (!/^https?:\/\/[^\s<>"]+$/i.test(s.canonical) || s.canonical.length > 2048) issues.push(err("E-S11", `${base}/canonical`));
      else entry.canonical = s.canonical;
    }
    if (s.ogImageAssetId !== undefined) {
      if (!assetIds.has(s.ogImageAssetId)) issues.push(err("E-S11", `${base}/ogImageAssetId`));
      else entry.ogImageAssetId = s.ogImageAssetId;
    }
    pages[id] = entry;
  }
  return { pages };
}

function buildNavigation(input: SiteInput, pageIds: ReadonlySet<string>, issues: ValidationIssue[]): { menus: unknown[] } {
  const menus: unknown[] = [];
  const keys = new Set<string>();
  const list: NavMenuInput[] = input.navigation ?? [];
  if (list.length > MAX_MENUS) issues.push(err("E-S12", "navigation.json#menus"));
  for (const menu of list) {
    const base = `navigation.json#${menu.key}`;
    if (!MENU_KEY.test(menu.key) || keys.has(menu.key)) issues.push(err("E-S12", base));
    keys.add(menu.key);
    if (!isPlain(menu.name, 100)) issues.push(err("E-S12", `${base}/name`));
    const ids = new Set<string>();
    let count = 0;
    const item = (it: NavItemInput, depth: number): Record<string, unknown> => {
      count += 1;
      const p = `${base}/${it.id}`;
      if (!NAV_ID.test(it.id) || ids.has(it.id)) issues.push(err("E-S12", p));
      ids.add(it.id);
      if (!isPlain(it.label, 100)) issues.push(err("E-S12", `${p}/label`));
      const out: Record<string, unknown> = { id: it.id, label: it.label };
      if ((it.pageId === undefined) === (it.url === undefined)) issues.push(err("E-S12", p));
      if (it.pageId !== undefined) {
        if (!pageIds.has(it.pageId)) issues.push(err("E-S12", `${p}/pageId`));
        out.pageId = it.pageId;
      }
      if (it.url !== undefined) {
        if (!isSafeUrl(it.url)) issues.push(err("E-S12", `${p}/url`));
        out.url = it.url;
      }
      if (it.children !== undefined && it.children.length > 0) {
        if (depth >= 2) issues.push(err("E-S12", `${p}/children`));
        out.children = it.children.map((c) => item(c, depth + 1));
      }
      return out;
    };
    const items = menu.items.map((it) => item(it, 1));
    if (count > MAX_MENU_ITEMS) issues.push(err("E-S12", `${base}/items`));
    menus.push({ items, key: menu.key, name: menu.name });
  }
  return { menus };
}

function plain(value: unknown): unknown {
  return JSON.parse(canonicalJson(value)) as unknown;
}

export function compileSite(input: SiteInput): SitePackage {
  const issues: ValidationIssue[] = [];
  validateMeta(input, issues);

  // Pages, ordered by marsosPageId (D2).
  const sortedPages = [...input.pages].sort((a, b) => byCodeUnit(a.doc.pageId, b.doc.pageId));
  if (sortedPages.length === 0) issues.push(err("E-S02", "pages"));
  const compiled: CompiledPage[] = [];
  const idSeen = new Set<string>();
  const slugSeen = new Set<string>();
  const proTemplates = input.caps.elementorPro.active && input.caps.elementorPro.licenseActive === true;
  for (const page of sortedPages) {
    const id = page.doc.pageId;
    const at = `pages/${id}`;
    if (!isValidPackageId(id)) {
      issues.push(err("E-S03", at));
      continue;
    }
    if (idSeen.has(id)) {
      issues.push(err("E-S04", at));
      continue;
    }
    idSeen.add(id);
    const kind = page.doc.kind;
    if (kind === "section-template") {
      issues.push(err("E-S06", at));
      continue;
    }
    if (kind !== "page" && !proTemplates) {
      issues.push(warn("W-S01", at)); // Pro templates are not pushed without an active licence (BRIDGE_API §5).
      continue;
    }
    if (kind === "page") {
      if (slugSeen.has(page.doc.settings.slug)) issues.push(err("E-S05", `${at}#settings.slug`));
      slugSeen.add(page.doc.settings.slug);
    }
    const result = compileDocument({
      doc: page.doc, designSystem: input.designSystem, assets: input.assets, links: input.links, caps: input.caps, status: page.status,
    });
    for (const i of result.issues) issues.push({ ...i, path: `${at}#${i.path}` });
    if (!result.ok) continue;
    if (!BRIDGE_SLUG.test(result.postFields.post_name)) issues.push(err("E-S15", `${at}#settings.slug`));
    if (Buffer.byteLength(result.postFields.post_title, "utf8") > 300) issues.push(err("E-S16", `${at}#settings.title`));
    compiled.push({ id, doc: page.doc, result, template: kind !== "page", status: page.status ?? "publish" });
  }

  const pageDocs = compiled.filter((c) => !c.template);
  const pageIds = new Set(pageDocs.map((c) => c.id));
  if (input.frontPage !== null && !pageIds.has(input.frontPage)) issues.push(err("E-S07", "site-settings.json#frontPage"));

  // Assets.
  const assetRows = buildAssetIndex(input, issues);
  const assetIds = new Set(assetRows.map((r) => String(r.assetId)));
  const attachmentIds = new Set(assetRows.map((r) => Number(r.attachmentId)));

  // Element ids are unique across the whole package and every media id is in the asset index (bridge checks both).
  const elementIds = new Set<string>();
  for (const c of compiled) {
    walkElements(c.result.elementorData, (el) => {
      if (elementIds.has(el.id)) issues.push(err("E-S09", `pages/${c.id}#${el.id}`));
      elementIds.add(el.id);
    });
    const media = new Set<number>();
    collectMediaIds(c.result.elementorData, media);
    for (const m of Array.from(media).sort((a, b) => a - b)) {
      if (!attachmentIds.has(m)) issues.push(err("E-S10", `pages/${c.id}#media:${m}`));
    }
  }

  // Kit and site identity.
  const kit = compileKit(input.designSystem, input.hello ?? null, input.caps);
  const identity = input.identity ?? {};
  if (identity.name !== undefined) {
    if (!isPlain(identity.name, 300)) issues.push(err("E-S13", "identity.name"));
    else kit.settings.site_name = identity.name;
  }
  if (identity.description !== undefined) {
    if (!isPlain(identity.description, 300)) issues.push(err("E-S13", "identity.description"));
    else kit.settings.site_description = identity.description;
  }
  for (const [field, key] of [["logoAssetId", "site_logo"], ["faviconAssetId", "site_favicon"]] as const) {
    const assetId = identity[field];
    if (assetId === undefined) continue;
    const entry = hasOwn(input.assets, assetId) ? input.assets[assetId] : undefined;
    if (!entry || !assetIds.has(assetId)) issues.push(err("E-S13", `identity.${field}`));
    else kit.settings[key] = { id: entry.attachmentId, url: entry.url };
  }

  const seo = buildSeo(input, pageIds, assetIds, issues);
  const navigation = buildNavigation(input, pageIds, issues);

  if (issues.some((i) => i.severity === "error")) return { ok: false, issues, files: [], manifest: null };

  // Dependencies (derived from what the nodes require).
  const requires = new Set<string>();
  for (const c of compiled) for (const n of Object.keys(c.doc.nodes)) for (const r of c.doc.nodes[n]?.compat.requires ?? []) requires.add(r);
  const features = Array.from(new Set(["container", ...Array.from(requires).filter((r) => r === "container" || r === "nested-elements")])).sort(byCodeUnit);
  const plugins = new Map<string, boolean>([["wordpress-seo", false]]);
  requires.forEach((r) => { if (r.startsWith("plugin:")) plugins.set(r.slice("plugin:".length), true); });
  const dependencies = {
    elementor: { min: MIN_ELEMENTOR, tested: TESTED_ELEMENTOR },
    features,
    plugins: Array.from(plugins.keys()).sort(byCodeUnit).map((slug) => ({ required: plugins.get(slug) === true, slug })),
    pro: requires.has("pro") || compiled.some((c) => c.template),
    theme: "hello-elementor",
  };

  // Files, in package order.
  const files: PackageFile[] = [
    makeFile("DESIGN.md", input.designMd),
    jsonFile("design-system.json", {
      kit: plain(kit),
      tokens: { colors: input.designSystem.colors, spacing: input.designSystem.spacing, typography: input.designSystem.typography },
    }),
    jsonFile("site-settings.json", { frontPage: input.frontPage, unpublishMissing: input.unpublishMissing ?? true }),
  ];
  for (const c of pageDocs) files.push(jsonFile(`pages/${c.id}.json`, pageBody(c)));
  for (const c of compiled.filter((x) => x.template)) {
    files.push(jsonFile(`templates/${c.id}.json`, {
      ...pageBody(c), conditions: ["include/general"], templateType: c.doc.kind,
    }));
  }
  files.push(
    jsonFile("navigation.json", navigation),
    jsonFile("seo.json", seo),
    jsonFile("assets/index.json", assetRows),
    jsonFile("required-dependencies.json", dependencies),
  );

  const limits = { ...input.caps.limits };
  const limitIssues = checkPackageLimits(files, limits);
  if (limitIssues.length > 0) return { ok: false, issues: [...issues, ...limitIssues], files: [], manifest: null };

  const manifest = buildManifest({
    packageId: input.packageId,
    projectId: input.projectId,
    deploymentId: input.deploymentId,
    compilerVersion: input.compilerVersion,
    target: input.target,
    files,
    counts: { assets: assetRows.length, menus: navigation.menus.length, pages: pageDocs.length, templates: compiled.length - pageDocs.length },
  });
  return {
    ok: true,
    issues,
    files,
    manifestFile: jsonFile("manifest.json", manifest),
    manifest,
    packageHash: packageHashOf(manifest.files),
  };
}

function pageBody(c: CompiledPage): Record<string, unknown> {
  const f = c.result.postFields;
  return {
    compiledHash: c.result.compiledHash,
    elementorData: c.result.elementorData,
    marsosPageId: c.id,
    pageSettings: c.result.pageSettings,
    slug: f.post_name,
    status: c.status,
    template: f.page_template,
    title: f.post_title,
  };
}
