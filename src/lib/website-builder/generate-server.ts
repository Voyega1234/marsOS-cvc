/**
 * One-click site generation: project + company profile + applied style -> page trees, stored as pages.
 * Every query filters by the organization id. No import from @/lib/auth, so tests can call it directly.
 * Deterministic generator only: no AI, no network.
 */
import { prisma } from "@/lib/prisma";
import { getProfile } from "./customers-server";
import {
  LAYOUT_FAMILIES, generateSite, pickLayout, type GenerateImage, type GenerateInput, type GenerateResult, type LayoutFamily,
} from "./generate";
import { createPagesBulk, deletePage, listPages, PageError, replacePageTree } from "./pages-server";
import type { CreatePageInput, PageDto } from "./pages-types";
import { getProjectDesign } from "./project-ds-server";
import { getProject } from "./projects-server";
import type { ProjectDto } from "./types";
import { WbError } from "./util";

const LOCKED_MESSAGE = "โปรเจกต์ถูกล็อกหลังลูกค้าอนุมัติแล้ว จึงสร้างหน้าไม่ได้";
const MAX_IMAGES = 12;
const MAX_PLAN_IMAGES = 24;

export interface PlanImage {
  id: string;
  name: string;
}

export interface GenerationPlan {
  siteType: string;
  language: string;
  layout: LayoutFamily;
  layouts: readonly LayoutFamily[];
  pages: Array<{ key: string; slug: string; title: string }>;
  existingPageCount: number;
  locked: boolean;
  hasDesign: boolean;
  hasProfile: boolean;
  imageCount: number;
  /** Images the user can let the generator use (uploaded for this project or its customer). */
  images: PlanImage[];
}

export interface GenerateOptions {
  layout?: LayoutFamily;
  /** Omitted: refused with PAGES_EXIST when the project already has pages. */
  mode?: "replace" | "append";
  imageAssetIds?: string[];
}

export interface GenerateOutput {
  pages: PageDto[];
  layout: string;
  created: number;
  replaced: number;
}

/** Placeholder page ids used inside the generated trees; replaced by the real row ids after the pages are stored. */
const placeholderFor = (key: string) => `cgenpg${key}`;

function assertEditable(project: ProjectDto): void {
  if (project.locked || project.status === "ARCHIVED") throw new WbError(LOCKED_MESSAGE, 409);
}

async function loadProjectOr404(orgId: string, projectId: string): Promise<ProjectDto> {
  const p = await getProject(orgId, projectId);
  if (!p) throw new WbError("ไม่พบโปรเจกต์", 404);
  return p;
}

/** Image assets of the organization that belong to this project or its customer (never library or logo files). */
async function availableImages(orgId: string, project: ProjectDto): Promise<PlanImage[]> {
  const rows = await prisma.wbAsset.findMany({
    where: {
      organizationId: orgId,
      kind: "IMAGE",
      libraryId: null,
      OR: [{ projectId: project.id }, { customerId: project.customerId }],
    },
    orderBy: [{ createdAt: "asc" }],
    take: MAX_PLAN_IMAGES,
    select: { id: true, name: true },
  });
  return rows.map((r) => ({ id: r.id, name: r.name }));
}

function altOf(name: string): string {
  return name.replace(/\.[A-Za-z0-9]{1,5}$/, "").replace(/[_-]+/g, " ").trim().slice(0, 120);
}

/** Only image assets of this organization; unknown ids are ignored. Keeps the order the caller gave. */
async function chosenImages(orgId: string, ids: string[] | undefined): Promise<GenerateImage[]> {
  if (!Array.isArray(ids) || ids.length === 0) return [];
  const wanted = Array.from(new Set(ids.filter((x) => typeof x === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(x)))).slice(0, MAX_IMAGES);
  if (wanted.length === 0) return [];
  const rows = await prisma.wbAsset.findMany({
    where: { organizationId: orgId, kind: "IMAGE", id: { in: wanted } },
    select: { id: true, name: true },
  });
  const byId = new Map(rows.map((r) => [r.id, r.name]));
  const out: GenerateImage[] = [];
  for (const id of wanted) {
    const name = byId.get(id);
    if (name !== undefined) out.push({ assetId: id, alt: altOf(name) });
  }
  return out;
}

export async function planGeneration(orgId: string, projectId: string): Promise<GenerationPlan> {
  const project = await loadProjectOr404(orgId, projectId);
  const [design, profile, existing, images] = await Promise.all([
    getProjectDesign(orgId, projectId),
    getProfile(orgId, project.customerId),
    prisma.wbPage.count({ where: { organizationId: orgId, projectId } }),
    availableImages(orgId, project),
  ]);
  const siteType = project.siteType || "other";
  const layout = pickLayout(design.system.tokens);
  const preview = generateSite({
    projectName: project.name, siteType, language: project.language, profile: null, ds: design.ds,
    tokens: design.system.tokens, layout, idSeed: project.id, pageIdFor: placeholderFor,
  });
  return {
    siteType,
    language: project.language,
    layout,
    layouts: LAYOUT_FAMILIES,
    pages: preview.pages.map((p) => ({ key: p.key, slug: p.slug, title: p.title })),
    existingPageCount: existing,
    locked: project.locked || project.status === "ARCHIVED",
    hasDesign: design.system.libraryId !== null,
    hasProfile: Boolean(profile.businessSummary || profile.sourceNotes),
    imageCount: images.length,
    images,
  };
}

/** Copy of the value with every `pageId` string that is a placeholder replaced by the real id. */
function rewriteLinks(value: unknown, map: Record<string, string>): unknown {
  if (Array.isArray(value)) return value.map((v) => rewriteLinks(v, map));
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(value as Record<string, unknown>)) {
      const v = (value as Record<string, unknown>)[k];
      out[k] = k === "pageId" && typeof v === "string" && Object.prototype.hasOwnProperty.call(map, v) ? map[v] : rewriteLinks(v, map);
    }
    return out;
  }
  return value;
}

export async function generateProjectSite(
  orgId: string, userId: string, projectId: string, opts: GenerateOptions = {},
): Promise<GenerateOutput> {
  const project = await loadProjectOr404(orgId, projectId);
  assertEditable(project);
  if (opts.layout !== undefined && !(LAYOUT_FAMILIES as readonly string[]).includes(opts.layout)) {
    throw new WbError("รูปแบบเลย์เอาต์ไม่ถูกต้อง", 400);
  }
  if (opts.mode !== undefined && opts.mode !== "append" && opts.mode !== "replace") throw new WbError("โหมดการสร้างหน้าไม่ถูกต้อง", 400);

  const existing = await listPages(orgId, projectId);
  if (existing.length > 0 && opts.mode === undefined) {
    throw new PageError("โปรเจกต์นี้มีหน้าอยู่แล้ว กรุณาเลือกเพิ่มต่อหรือแทนที่ทุกหน้า", 409, { code: "PAGES_EXIST", existingPageCount: existing.length });
  }
  const mode = opts.mode === "replace" ? "replace" : "append";

  const [design, profile, images] = await Promise.all([
    getProjectDesign(orgId, projectId),
    getProfile(orgId, project.customerId),
    chosenImages(orgId, opts.imageAssetIds),
  ]);
  let logoAssetId: string | undefined;
  if (profile.logoAssetId) {
    const logo = await prisma.wbAsset.findFirst({ where: { id: profile.logoAssetId, organizationId: orgId }, select: { id: true } });
    if (logo) logoAssetId = logo.id;
  }
  const input: GenerateInput = {
    projectName: project.name,
    siteType: project.siteType || "other",
    language: project.language,
    profile,
    ds: design.ds,
    tokens: design.system.tokens,
    layout: opts.layout,
    idSeed: project.id,
    pageIdFor: placeholderFor,
    logoAssetId,
    images,
  };
  const result: GenerateResult = generateSite(input);

  // Append never fails on a slug clash: pages whose slug is taken are skipped and links to them point at the page that is there.
  const keepExisting: Record<string, string> = {};
  let toCreate = result.pages;
  if (mode === "append" && existing.length > 0) {
    const bySlug = new Map(existing.filter((p) => p.pageType === "PAGE").map((p) => [p.slug, p]));
    const home = existing.find((p) => p.isHome) ?? null;
    toCreate = result.pages.filter((g) => {
      const taken = bySlug.get(g.slug);
      if (taken) {
        keepExisting[placeholderFor(g.key)] = taken.id;
        return false;
      }
      if (g.isHome && home) {
        keepExisting[placeholderFor(g.key)] = home.id;
        return false;
      }
      return true;
    });
    if (toCreate.length === 0) {
      throw new PageError("ทุกหน้าที่ระบบสร้างมีอยู่ในโปรเจกต์แล้ว ไม่มีหน้าใหม่ให้เพิ่ม", 409, { code: "NOTHING_TO_ADD" });
    }
  }

  const bulk: CreatePageInput[] = toCreate.map((g) => ({
    title: g.title, slug: g.slug, isHome: g.isHome, doc: g.doc, seo: g.seo,
  }));
  const stored = await createPagesBulk(orgId, userId, projectId, bulk, { mode });

  // createPagesBulk gives every row its own id, so the page links inside the trees are re-pointed at the real ids.
  const idMap: Record<string, string> = { ...keepExisting };
  for (const g of toCreate) {
    const row = stored.find((s) => s.slug === g.slug);
    if (!row) throw new Error(`generate: stored page "${g.slug}" not found`);
    idMap[placeholderFor(g.key)] = row.id;
  }
  try {
    for (const g of toCreate) {
      const row = stored.find((s) => s.slug === g.slug) as PageDto;
      const doc = { ...(rewriteLinks(g.doc, idMap) as Record<string, unknown>), pageId: row.id };
      await replacePageTree(orgId, userId, row.id, { baseRevision: row.revision, doc });
    }
  } catch (e) {
    for (const row of stored) {
      try {
        await deletePage(orgId, row.id);
      } catch {
        // best effort: the pages stay if even the clean-up fails
      }
    }
    throw e;
  }

  const ids = new Set(stored.map((s) => s.id));
  const fresh = (await listPages(orgId, projectId)).filter((p) => ids.has(p.id));
  return { pages: fresh, layout: result.layout, created: fresh.length, replaced: mode === "replace" ? existing.length : 0 };
}
