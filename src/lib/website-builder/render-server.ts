/**
 * Server side of the visual editor's canvas: the render context (design system, assets, page links) for one
 * project, the editor's copy of that context, the canvas CSP and the canvas page itself.
 * Every query filters by organization id. No import from @/lib/auth, so tests can call it directly.
 */
import { createHash } from "crypto";
import { prisma } from "@/lib/prisma";
import type { EditorRenderContext } from "@/components/website-builder/editor/editor-types";
import { getProjectDesign } from "./project-ds-server";
import { PageError, getPage } from "./pages-server";
import { orderPages } from "./site-nav";
import { renderPageHtml } from "./render/page";
import { EDIT_BRIDGE_SCRIPT } from "./render/bridge";
import type { RenderContext } from "./render/document";
import { WbError, readJson } from "./util";

const ASSET_LIMIT = 5000;
const EDITOR_ASSET_LIMIT = 500;

export function assetPath(id: string): string {
  return "/api/website-builder/assets/" + id;
}

export function defaultPageLink(pageId: string): string {
  return "/api/website-builder/pages/" + pageId + "/canvas?mode=view";
}

async function loadProjectRow(orgId: string, projectId: string) {
  const p = await prisma.wbProject.findFirst({
    where: { id: projectId, organizationId: orgId },
    select: { id: true, customerId: true, language: true, lockedAt: true },
  });
  if (!p) throw new WbError("ไม่พบโปรเจกต์", 404);
  return p;
}

/** Render context of one project. Asset ids of another organization and page ids of another project resolve to undefined. */
export async function buildRenderContext(
  orgId: string,
  projectId: string,
  mode: "view" | "edit",
  opts: { linkBase?: (pageId: string) => string } = {},
): Promise<RenderContext> {
  const [design, assetRows, pageRows] = await Promise.all([
    getProjectDesign(orgId, projectId),
    prisma.wbAsset.findMany({
      where: { organizationId: orgId },
      select: { id: true, alt: true, width: true, height: true },
      take: ASSET_LIMIT,
    }),
    prisma.wbPage.findMany({ where: { organizationId: orgId, projectId }, select: { id: true } }),
  ]);
  const assets = new Map(assetRows.map((a) => [a.id, a]));
  const pageIds = new Set(pageRows.map((p) => p.id));
  const linkBase = opts.linkBase || defaultPageLink;
  return {
    ds: design.ds,
    mode,
    assetUrl(assetId) {
      const a = assets.get(assetId);
      if (!a) return undefined;
      return {
        url: assetPath(a.id),
        alt: a.alt ?? undefined,
        width: a.width ?? undefined,
        height: a.height ?? undefined,
      };
    },
    linkUrl(pageId) {
      return pageIds.has(pageId) ? linkBase(pageId) : undefined;
    },
  };
}

/** What the editor needs next to the document: design system, token ids, assets of the project, pages in menu order, lock state. */
export async function loadEditorContext(orgId: string, projectId: string): Promise<EditorRenderContext> {
  const project = await loadProjectRow(orgId, projectId);
  const [design, assetRows, pageRows] = await Promise.all([
    getProjectDesign(orgId, projectId),
    prisma.wbAsset.findMany({
      where: { organizationId: orgId, OR: [{ projectId }, { customerId: project.customerId }] },
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      take: EDITOR_ASSET_LIMIT,
    }),
    prisma.wbPage.findMany({
      where: { organizationId: orgId, projectId },
      select: { id: true, title: true, slug: true, pageType: true, sortOrder: true, isHome: true, settings: true },
    }),
  ]);
  const ds = design.ds;
  const tokenIds = Object.keys(ds.colors).concat(Object.keys(ds.typography), Object.keys(ds.spacing));
  const ordered = orderPages(pageRows.map((p) => ({ ...p, settings: readJson<Record<string, unknown>>(p.settings, {}) })));
  return {
    ds,
    tokenIds,
    assets: assetRows.map((a) => ({
      id: a.id,
      name: a.name,
      mimeType: a.mimeType,
      width: a.width,
      height: a.height,
      alt: a.alt,
      url: assetPath(a.id),
    })),
    pages: ordered.map((p) => ({ id: p.id, title: p.title, slug: p.slug, isHome: p.isHome })),
    locked: project.lockedAt !== null,
  };
}

let bridgeHash: string | null = null;

/** sha256 (base64) of the bridge script, for the CSP `script-src` source. Computed once. */
export function bridgeScriptHash(): string {
  if (bridgeHash === null) bridgeHash = createHash("sha256").update(EDIT_BRIDGE_SCRIPT, "utf8").digest("base64");
  return bridgeHash;
}

/** CSP of the canvas document. Edit mode allows exactly the bridge script by hash; view mode allows no script. */
export function canvasCsp(mode: "view" | "edit"): string {
  return [
    "default-src 'none'",
    "img-src 'self' data:",
    "style-src 'unsafe-inline' https://fonts.googleapis.com https://cdnjs.cloudflare.com",
    "font-src https://fonts.gstatic.com https://cdnjs.cloudflare.com",
    mode === "edit" ? "script-src 'sha256-" + bridgeScriptHash() + "'" : "script-src 'none'",
    "connect-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'self'",
  ].join("; ");
}

/** The canvas HTML of one page. 404 (PageError) for a page of another organization or an unknown id. */
export async function renderCanvasHtml(orgId: string, pageId: string, mode: "view" | "edit"): Promise<string> {
  const got = await getPage(orgId, pageId);
  if (!got) throw new PageError("ไม่พบหน้า", 404);
  const project = await loadProjectRow(orgId, got.page.projectId);
  const ctx = await buildRenderContext(orgId, got.page.projectId, mode);
  return renderPageHtml(got.doc, ctx, {
    title: got.page.title,
    lang: project.language === "en" ? "en" : "th",
    noindex: true,
  });
}
