/**
 * Server functions behind the Website Builder AI routes: load rows of one organisation, run an engine operation
 * through runAiJob (one WbAiJob row + one AI Cost row per call), store the result.
 * Imports nothing from @/lib/auth. Every query filters by organizationId.
 *
 * Two-step operations (copy, chat edit, seo): the first call is a preview that saves nothing; the second call sends
 * the previewed result back with `apply: true` and is applied WITHOUT a model call, after the server re-checks it.
 * Errors are WbError / PageError with Thai messages; none contains a prompt, a secret or raw model output.
 */
import { prisma } from "@/lib/prisma";
import { applyDesignToProject } from "../design-system-server";
import { applyOverrides, sanitizeOverrides } from "../design-md";
import { getCustomerRow, getProfile } from "../customers-server";
import { getSettings } from "../settings-server";
import { readProfileInput } from "../validate";
import { TOKEN_VOCABULARY } from "../design-system-resolve";
import { readPreview } from "../design-library-server";
import type { DesignOverrides } from "../design-library-types";
import { applyPagePatch, createPagesBulk, getPage, listPages, PageError, replacePageTree, saveVersion, updatePageMeta } from "../pages-server";
import { applyPatch } from "../tree/patch";
import { collectDocumentIds } from "../tree/ids";
import { hasOwn } from "../tree/guards";
import type { PatchOp, WbPatch } from "../tree/patch-types";
import type { WbDocument } from "../tree/types";
import type { ProjectLanguage } from "../types";
import { WbError, readJson } from "../util";
import type {
  AiJobsResponse, CompanyAnalysisResponse, DesignDirectionResponse, PageChatEditApplyResponse,
  PageChatEditPreviewResponse, PageCopyApplyResponse, PageCopyPreviewResponse, PageCritiqueResponse,
  PageBuildResponse, PageRedesignApplyResponse, PageRedesignPreviewResponse, PageSeoApplyResponse, PageSeoPreviewResponse, PageSeoValue,
  ProfileFillResponse, SampleScanResponse, SelectVariantResponse, SitePlanResponse, VariantDto, VariantsResponse,
} from "./api-types";
import { compilePage } from "./blueprint/compile";
import type { CompileInput, CompileResult } from "./blueprint/compile";
import { extractContent } from "./blueprint/extract";
import type { PageBlueprint, SitePlan } from "./blueprint/types";
import { validatePageBlueprint, validateSitePlan } from "./blueprint/validate";
import type { BlueprintKnown } from "./blueprint/validate";
import { attachImages, BUILD_IMAGE_LIMITS, hasMaterial, loadBuildContext } from "./build-context-server";
import { buildPage, planSite, redesignPage } from "./build-ops";
import { readChatEditImages } from "./chat-images";
import { BUILD_PROMPT_LIMITS } from "./build-prompts";
import type { DesignRole, PageMode } from "./build-prompts";
import { IMAGE_LIMITS } from "./models";
import { scanSample } from "./sample-scan";
import { loadSampleScan, readScreenshotSlices, saveSampleScan } from "../sources-server";
import { sourcesForPage } from "./build-sources";
import { analyseCompany, chatEdit, critiquePage, fillCompanyProfile, suggestDesignDirection, writeSeoMeta, writeSiteCopy } from "./operations";
import { profileFillTargets, profileHasTypedContent } from "./profile-fill";
import { readProfileImages } from "./profile-images";
import type { DesignCandidate, ProfileFillSource } from "./prompts";
import { fitFillSources, LIMITS } from "./prompts";
import { listAiJobs, projectAiTotals, runAiJob } from "./server";
import type { AiCaller, AiResult } from "./types";
import { OP } from "./types";

export interface AiCtx {
  orgId: string;
  userId: string;
  /** Only admins get amounts back from the jobs list (the AI Cost page has the same rule). */
  isAdmin?: boolean;
}
export interface AiDeps {
  call?: AiCaller;
}

export const KIND_AI_DIRECTION = "AI_DIRECTION";
export const KIND_CRITIQUE_HOLDER = "CRITIQUE";

const LOCKED_MESSAGE = "โปรเจกต์ถูกล็อกหรือเก็บเข้าคลังแล้ว จึงแก้ไขไม่ได้";

// ---------- helpers ----------

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

type ProjectRow = NonNullable<Awaited<ReturnType<typeof prisma.wbProject.findFirst>>>;

async function loadProject(orgId: string, projectId: string): Promise<ProjectRow> {
  const p = await prisma.wbProject.findFirst({ where: { id: projectId, organizationId: orgId } });
  if (!p) throw new WbError("ไม่พบโปรเจกต์", 404);
  return p;
}

function assertWritable(p: ProjectRow): void {
  if (p.lockedAt !== null || p.status === "ARCHIVED") throw new WbError(LOCKED_MESSAGE, 409);
}

const languageOf = (p: ProjectRow): ProjectLanguage => (p.language === "en" ? "en" : p.language === "both" ? "both" : "th");

/** Error of a failed AI job: 422 (answer unusable) or 502 (model call failed). Carries { code, jobId } to the route. */
function failure(jobId: string, error: string): PageError {
  if (error.indexOf("model call failed") === 0) {
    return new PageError("เรียก AI ไม่สำเร็จ กรุณาลองใหม่อีกครั้งในอีกสักครู่", 502, { code: "model_call_failed", jobId });
  }
  const known: Record<string, string> = {
    invalid_answer: "AI ตอบกลับในรูปแบบที่ใช้ไม่ได้ กรุณาลองอีกครั้ง",
    unparseable_answer: "AI ตอบกลับในรูปแบบที่ใช้ไม่ได้ กรุณาลองอีกครั้ง",
    no_valid_updates: "AI ไม่มีข้อความที่ใช้ได้ให้แก้ไขในหน้านี้",
    patch_rejected: "การแก้ไขที่ AI เสนอไม่ผ่านการตรวจสอบ จึงไม่ได้นำไปใช้",
  };
  const code = known[error] ? error : "ai_failed";
  return new PageError(known[error] ?? "AI ทำงานไม่สำเร็จ กรุณาลองอีกครั้ง", 422, { code, jobId });
}

function unwrap<T>(jobId: string, r: AiResult<T>): T {
  if (!r.ok) throw failure(jobId, r.error);
  return r.value;
}

function conflict(revision: number): PageError {
  return new PageError("หน้านี้ถูกแก้ไขไปแล้ว กรุณาโหลดใหม่ก่อนบันทึก", 409, { code: "E-CONFLICT", revision });
}

function readBaseRevision(v: unknown): number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < 0) throw new WbError("baseRevision ไม่ถูกต้อง", 400);
  return v;
}

function readPatch(v: unknown): Record<string, unknown> & { ops: unknown[] } {
  if (!isRec(v) || !Array.isArray(v.ops) || v.ops.length < 1 || v.ops.length > 200) throw new WbError("รูปแบบ patch ไม่ถูกต้อง", 400);
  return v as Record<string, unknown> & { ops: unknown[] };
}

async function loadPageFor(orgId: string, pageId: string) {
  const got = await getPage(orgId, pageId);
  if (!got) throw new WbError("ไม่พบหน้า", 404);
  const project = await loadProject(orgId, got.page.projectId);
  return { got, project };
}

// ---------- 1. company analysis ----------

export async function aiCompanyAnalysis(ctx: AiCtx, projectId: string, body: { websiteText?: string }, deps: AiDeps = {}): Promise<CompanyAnalysisResponse> {
  const project = await loadProject(ctx.orgId, projectId);
  const customer = await getCustomerRow(ctx.orgId, project.customerId);
  const websiteText = isRec(body) && typeof body.websiteText === "string" ? body.websiteText.slice(0, 12000) : undefined;
  const brief = [project.brief ?? "", customer?.notes ?? ""].filter((s) => s.trim()).join("\n\n");
  const { jobId, result } = await runAiJob(
    ctx,
    {
      operation: OP.companyAnalysis, projectId: project.id, customerId: project.customerId,
      inputSummary: `company analysis: ${project.name}`,
      run: (call) => analyseCompany({ brief, websiteText, language: languageOf(project) }, call),
    },
    deps,
  );
  return { jobId, analysis: unwrap(jobId, result) };
}

// ---------- 1b. profile fill ----------

const PROFILE_FILL_EMPTY = "ใส่ข้อมูลบางส่วน วางข้อความ เพิ่มลิงก์ หรือแนบรูปดีไซน์ก่อนให้ AI ช่วยเติม";

function readFillSources(v: unknown): ProfileFillSource[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) throw new WbError("รูปแบบแหล่งข้อมูลไม่ถูกต้อง", 400);
  const out: ProfileFillSource[] = [];
  for (const item of v) {
    if (!isRec(item) || typeof item.text !== "string" || !item.text.trim()) continue;
    out.push({ label: typeof item.label === "string" ? item.label : "", text: item.text });
  }
  return out;
}

/**
 * AI completes only the missing fields of the company profile. The profile is the one on the screen (`current`);
 * the server works out the target fields itself and removes anything else from the answer. Nothing is saved.
 */
export async function aiProfileFill(ctx: AiCtx, customerId: string, body: unknown, deps: AiDeps = {}): Promise<ProfileFillResponse> {
  const customer = await getCustomerRow(ctx.orgId, customerId);
  if (!customer) throw new WbError("ไม่พบลูกค้า", 404);
  const b = isRec(body) ? body : {};
  const input = readProfileInput(b.current);
  if (!input.ok) throw new WbError(input.error, 400);
  const current = input.value;
  const sources = readFillSources(b.sources);
  const imgs = readProfileImages(b.images);
  if (!imgs.ok) throw new WbError(imgs.error, 400);
  const images = imgs.images;
  const note = typeof b.note === "string" ? b.note.trim().slice(0, LIMITS.fillNote) : "";
  if (b.rewrite !== undefined && b.rewrite !== null && !Array.isArray(b.rewrite)) throw new WbError("รูปแบบรายการที่ให้เขียนใหม่ไม่ถูกต้อง", 400);
  const rewrite = Array.isArray(b.rewrite) ? b.rewrite.filter((k): k is string => typeof k === "string") : [];

  if (sources.length === 0 && images.length === 0 && !note && !profileHasTypedContent(current)) throw new WbError(PROFILE_FILL_EMPTY, 400);
  const targets = profileFillTargets(current, rewrite);
  if (targets.length === 0) return { jobId: null, analysis: {}, targets: [] };

  const fitted = fitFillSources(sources);
  const language = (await getSettings(ctx.orgId)).defaultLanguage;
  const { jobId, result } = await runAiJob(
    ctx,
    {
      operation: OP.profileFill, customerId,
      inputSummary: `profile fill: ${fitted.length} sources, ${images.length} images`,
      run: (call) => fillCompanyProfile({ current, targets, sources: fitted, note, language, images }, call),
    },
    deps,
  );
  return { jobId, analysis: unwrap(jobId, result), targets };
}

// ---------- 2. design direction + variants ----------

const words = (s: string): string[] => s.toLowerCase().split(/[^a-z0-9฀-๿]+/).filter((w) => w.length >= 3);

async function pickCandidates(orgId: string, project: ProjectRow, industry: string | null): Promise<DesignCandidate[]> {
  const rows = await prisma.wbDesignLibrary.findMany({
    where: { organizationId: orgId, status: "ACTIVE" },
    orderBy: { createdAt: "desc" },
    take: 300,
    select: { id: true, name: true, category: true, description: true, tags: true, theme: true },
  });
  const wanted = words(`${project.siteType ?? ""} ${industry ?? ""}`);
  const scored = rows.map((r, i) => {
    const hay = `${r.category} ${r.name} ${r.tags} ${r.description ?? ""}`.toLowerCase();
    const score = wanted.reduce((n, w) => (hay.indexOf(w) >= 0 ? n + 1 : n), 0);
    return { r, score, i };
  });
  // Matching entries first, newest first inside each group (rows are already newest first).
  scored.sort((a, b) => b.score - a.score || a.i - b.i);
  return scored.slice(0, 40).map(({ r }) => {
    const tags = readJson<unknown[]>(r.tags, []).filter((t): t is string => typeof t === "string").join(", ");
    return { id: r.id, name: r.name, tagline: (r.description || tags || r.category).slice(0, 160), theme: r.theme };
  });
}

interface VariantRow {
  id: string;
  kind: string;
  name: string;
  direction: string;
  critique: string;
  score: number | null;
  selected: boolean;
  createdAt: Date;
}

async function toVariantDtos(orgId: string, rows: VariantRow[], activeId: string | null): Promise<VariantDto[]> {
  const parsed = rows.map((r) => {
    const d = readJson<{ libraryId?: unknown; reason?: unknown; overrides?: unknown }>(r.direction, {});
    return {
      r,
      libraryId: typeof d.libraryId === "string" ? d.libraryId : null,
      reason: typeof d.reason === "string" ? d.reason : "",
      overrides: sanitizeOverrides(d.overrides),
    };
  });
  const ids = Array.from(new Set(parsed.map((p) => p.libraryId).filter((x): x is string => x !== null)));
  const libs = ids.length ? await prisma.wbDesignLibrary.findMany({ where: { organizationId: orgId, id: { in: ids } }, select: { id: true, preview: true } }) : [];
  const previews = new Map(libs.map((l) => [l.id, readPreview(l.preview)]));
  return parsed.map(({ r, libraryId, reason, overrides }) => {
    const base = libraryId ? previews.get(libraryId) : undefined;
    return {
      id: r.id, kind: r.kind, name: r.name, libraryId, reason, overrides,
      preview: base ? applyOverrides(base, overrides) : null,
      score: r.score, hasCritique: r.critique !== "{}" && r.critique !== "",
      selected: r.selected, active: r.id === activeId, createdAt: r.createdAt.toISOString(),
    };
  });
}

const VARIANT_SELECT = { id: true, kind: true, name: true, direction: true, critique: true, score: true, selected: true, createdAt: true } as const;

export async function listVariants(ctx: AiCtx, projectId: string): Promise<VariantsResponse> {
  const project = await loadProject(ctx.orgId, projectId);
  const rows = await prisma.wbDesignVariant.findMany({
    where: { organizationId: ctx.orgId, projectId: project.id },
    orderBy: { createdAt: "asc" },
    select: VARIANT_SELECT,
  });
  return { activeVariantId: project.activeVariantId, variants: await toVariantDtos(ctx.orgId, rows, project.activeVariantId) };
}

export async function aiDesignDirection(ctx: AiCtx, projectId: string, _body: unknown, deps: AiDeps = {}): Promise<DesignDirectionResponse> {
  const project = await loadProject(ctx.orgId, projectId);
  assertWritable(project);
  const customer = await getCustomerRow(ctx.orgId, project.customerId);
  const profile = await getProfile(ctx.orgId, project.customerId);
  const candidates = await pickCandidates(ctx.orgId, project, customer?.industry ?? null);
  if (candidates.length === 0) throw new WbError("ยังไม่มีดีไซน์ในคลัง กรุณานำเข้าดีไซน์ก่อนให้ AI แนะนำทิศทาง", 409);
  const names = new Map(candidates.map((c) => [c.id, c.name]));
  const { jobId, result } = await runAiJob(
    ctx,
    {
      operation: OP.designDirection, projectId: project.id, customerId: project.customerId,
      inputSummary: `design direction: ${project.name}`,
      run: (call) => suggestDesignDirection({ profile, siteType: project.siteType ?? "", candidates }, call),
    },
    deps,
  );
  const picks = unwrap(jobId, result);
  if (picks.length === 0) throw failure(jobId, "no_valid_updates");

  // Replace this project's earlier AI directions that were not chosen; keep the chosen / active one.
  const created = await prisma.$transaction(async (tx) => {
    await tx.wbDesignVariant.deleteMany({
      where: {
        organizationId: ctx.orgId, projectId: project.id, kind: KIND_AI_DIRECTION, selected: false,
        ...(project.activeVariantId ? { id: { not: project.activeVariantId } } : {}),
      },
    });
    const out: VariantRow[] = [];
    for (const p of picks) {
      const row = await tx.wbDesignVariant.create({
        data: {
          organizationId: ctx.orgId, projectId: project.id, kind: KIND_AI_DIRECTION, status: "DRAFT",
          name: (names.get(p.libraryId) ?? "ดีไซน์").slice(0, 120),
          direction: JSON.stringify({ libraryId: p.libraryId, reason: p.reason, overrides: p.overrides ?? {} }),
          aiJobId: jobId, createdById: ctx.userId,
        },
        select: VARIANT_SELECT,
      });
      out.push(row);
    }
    return out;
  });
  return { jobId, variants: await toVariantDtos(ctx.orgId, created, project.activeVariantId) };
}

export async function selectVariant(ctx: AiCtx, projectId: string, variantId: string): Promise<SelectVariantResponse> {
  const project = await loadProject(ctx.orgId, projectId);
  assertWritable(project);
  const variant = await prisma.wbDesignVariant.findFirst({ where: { id: variantId, projectId: project.id, organizationId: ctx.orgId } });
  if (!variant) throw new WbError("ไม่พบทางเลือกดีไซน์นี้", 404);
  const d = readJson<{ libraryId?: unknown; overrides?: unknown }>(variant.direction, {});
  if (typeof d.libraryId !== "string" || !d.libraryId) throw new WbError("ทางเลือกนี้ไม่มีดีไซน์จากคลังให้ใช้", 409);
  const overrides: DesignOverrides = sanitizeOverrides(d.overrides);
  // The same function the design-system route uses (locks, archive and library checks included).
  const system = await applyDesignToProject(ctx.orgId, ctx.userId, project.id, { libraryId: d.libraryId, overrides });
  await prisma.$transaction([
    prisma.wbDesignVariant.updateMany({ where: { organizationId: ctx.orgId, projectId: project.id, selected: true, id: { not: variant.id } }, data: { selected: false } }),
    prisma.wbDesignVariant.updateMany({ where: { id: variant.id, organizationId: ctx.orgId }, data: { selected: true, status: "SELECTED" } }),
    prisma.wbProject.updateMany({ where: { id: project.id, organizationId: ctx.orgId }, data: { activeVariantId: variant.id } }),
  ]);
  return { activeVariantId: variant.id, libraryId: d.libraryId, libraryName: system.libraryName, designRevision: system.revision };
}

// ---------- 3. site copy ----------

/** Same table as the engine's COPY_FIELDS: the only node fields the copy writer may touch. */
const COPY_FIELDS: Record<string, readonly string[]> = {
  heading: ["text"],
  text: ["html"],
  button: ["text"],
  "icon-box": ["title", "description"],
};

const NOT_ALLOWED = (msg: string, code = "patch_not_allowed"): PageError => new PageError(msg, 422, { code });

/** Rebuilds the patch from `set content.<text field>` ops only. Anything else is refused. */
function checkCopyPatch(doc: WbDocument, raw: Record<string, unknown> & { ops: unknown[] }, baseRevision: number): WbPatch {
  const ops: PatchOp[] = [];
  for (const o of raw.ops) {
    if (!isRec(o) || o.op !== "set" || typeof o.id !== "string" || typeof o.path !== "string" || typeof o.value !== "string" || !o.value.trim()) {
      throw NOT_ALLOWED("patch ข้อความต้องมีเฉพาะการแก้ข้อความของหัวข้อ ข้อความ ปุ่ม และกล่องไอคอนเท่านั้น");
    }
    const node = hasOwn(doc.nodes, o.id) ? doc.nodes[o.id] : undefined;
    const m = /^content\.([A-Za-z]+)$/.exec(o.path);
    const allowed = node ? COPY_FIELDS[node.type] : undefined;
    if (!node || !m || !allowed || allowed.indexOf(m[1]) < 0) {
      throw NOT_ALLOWED("patch ข้อความมีรายการที่ไม่ใช่ช่องข้อความของหน้านี้ จึงไม่นำไปใช้");
    }
    ops.push({ op: "set", id: o.id, path: o.path, value: o.value, ...(typeof o.expectHash === "string" ? { expectHash: o.expectHash } : {}) } as PatchOp);
  }
  return { pageId: doc.pageId, baseRevision, origin: "ai", reason: "AI site copy", ops };
}

export async function aiPageCopy(
  ctx: AiCtx, pageId: string, body: { apply?: boolean; baseRevision?: number; patch?: unknown }, deps: AiDeps = {},
): Promise<PageCopyPreviewResponse | PageCopyApplyResponse> {
  const { got, project } = await loadPageFor(ctx.orgId, pageId);
  const b = isRec(body) ? body : {};
  if (b.apply === true) {
    assertWritable(project);
    const baseRevision = readBaseRevision(b.baseRevision);
    if (baseRevision !== got.page.revision) throw conflict(got.page.revision);
    const patch = checkCopyPatch(got.doc, readPatch(b.patch), baseRevision);
    const version = await saveVersion(ctx.orgId, ctx.userId, pageId, { label: "ก่อน AI เขียนข้อความ", reason: "AUTO" });
    const out = await applyPagePatch(ctx.orgId, ctx.userId, pageId, { baseRevision, patch });
    return { applied: true, versionId: version.id, doc: out.doc, revision: out.revision, updated: patch.ops.length, dropped: [] };
  }
  const profile = await getProfile(ctx.orgId, project.customerId);
  const { jobId, result } = await runAiJob(
    ctx,
    {
      operation: OP.siteCopy, projectId: project.id, customerId: project.customerId, pageId,
      inputSummary: `site copy: ${got.page.title}`,
      run: (call) => writeSiteCopy({ doc: got.doc, profile, language: languageOf(project), pageTitle: got.page.title }, call),
    },
    deps,
  );
  const v = unwrap(jobId, result);
  return { applied: false, jobId, baseRevision: got.doc.revision, patch: v.patch, updated: v.updated, dropped: v.dropped };
}

// ---------- 4. critique ----------

export async function aiPageCritique(ctx: AiCtx, pageId: string, _body: unknown, deps: AiDeps = {}): Promise<PageCritiqueResponse> {
  const { got, project } = await loadPageFor(ctx.orgId, pageId);
  assertWritable(project);
  const profile = await getProfile(ctx.orgId, project.customerId);
  const { jobId, result } = await runAiJob(
    ctx,
    {
      operation: OP.critique, projectId: project.id, customerId: project.customerId, pageId,
      inputSummary: `critique: ${got.page.title}`,
      run: (call) => critiquePage({ doc: got.doc, profile, language: languageOf(project) }, call),
    },
    deps,
  );
  const c = unwrap(jobId, result);

  // ProjectProgress.critiqueCount counts WbDesignVariant rows whose critique is not "{}": store it in the active
  // variant, else the selected one, else the newest one, else a holder variant.
  const where = { organizationId: ctx.orgId, projectId: project.id };
  let target =
    (project.activeVariantId ? await prisma.wbDesignVariant.findFirst({ where: { ...where, id: project.activeVariantId }, select: { id: true } }) : null) ||
    (await prisma.wbDesignVariant.findFirst({ where: { ...where, selected: true }, orderBy: { createdAt: "desc" }, select: { id: true } })) ||
    (await prisma.wbDesignVariant.findFirst({ where, orderBy: { createdAt: "desc" }, select: { id: true } }));
  const critique = JSON.stringify({ pageId, pageTitle: got.page.title, score: c.score, findings: c.findings, jobId, at: new Date().toISOString() });
  if (target) {
    await prisma.wbDesignVariant.updateMany({ where: { id: target.id, organizationId: ctx.orgId }, data: { critique, score: c.score } });
  } else {
    target = await prisma.wbDesignVariant.create({
      data: { ...where, kind: KIND_CRITIQUE_HOLDER, status: "DRAFT", name: `วิจารณ์หน้า: ${got.page.title}`.slice(0, 120), critique, score: c.score, aiJobId: jobId, createdById: ctx.userId },
      select: { id: true },
    });
  }
  return { jobId, score: c.score, findings: c.findings, variantId: target.id };
}

// ---------- 5. chat edit ----------

const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;

async function imageAssetIds(orgId: string, projectId: string): Promise<string[]> {
  const rows = await prisma.wbAsset.findMany({
    where: { organizationId: orgId, kind: { in: ["IMAGE", "LOGO"] }, OR: [{ projectId: null }, { projectId }] },
    orderBy: { createdAt: "desc" },
    take: 100,
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

export async function aiChatEdit(
  ctx: AiCtx, pageId: string, body: { instruction?: string; selectedNodeId?: string; apply?: boolean; baseRevision?: number; patch?: unknown; images?: unknown }, deps: AiDeps = {},
): Promise<PageChatEditPreviewResponse | PageChatEditApplyResponse> {
  const { got, project } = await loadPageFor(ctx.orgId, pageId);
  const b = isRec(body) ? body : {};
  if (b.apply === true) {
    assertWritable(project);
    const baseRevision = readBaseRevision(b.baseRevision);
    if (baseRevision !== got.page.revision) throw conflict(got.page.revision);
    const raw = readPatch(b.patch);
    // Always applied as the AI actor (unsafe text is removed); applyPagePatch validates everything again.
    const patch = { ...raw, pageId, baseRevision, origin: "ai" } as unknown as WbPatch;
    if (got.doc.roots.length > 0) {
      const copy = JSON.parse(JSON.stringify(got.doc)) as WbDocument;
      const trial = applyPatch(copy, patch, { actor: "ai", takenIds: collectDocumentIds(copy.nodes) });
      if (trial.ok && trial.doc.roots.length === 0) {
        throw NOT_ALLOWED("การแก้ไขนี้จะลบทุกส่วนของหน้า จึงไม่นำไปใช้", "patch_removes_all");
      }
    }
    const version = await saveVersion(ctx.orgId, ctx.userId, pageId, { label: "ก่อนแก้ด้วย AI", reason: "AUTO" });
    const out = await applyPagePatch(ctx.orgId, ctx.userId, pageId, { baseRevision, patch });
    return { applied: true, versionId: version.id, doc: out.doc, revision: out.revision, changed: out.changed, removed: out.removed };
  }

  const instruction = typeof b.instruction === "string" ? b.instruction.trim() : "";
  if (!instruction) throw new WbError("กรุณาพิมพ์คำสั่งที่ต้องการให้ AI แก้", 400);
  if (instruction.length > 1500) throw new WbError("คำสั่งยาวเกิน 1,500 ตัวอักษร", 400);
  const selectedNodeId = typeof b.selectedNodeId === "string" && SAFE_ID.test(b.selectedNodeId) ? b.selectedNodeId : undefined;
  const images = readChatEditImages(b.images);
  const assetIds = await imageAssetIds(ctx.orgId, project.id);
  const { jobId, result } = await runAiJob(
    ctx,
    {
      operation: OP.chatEdit, projectId: project.id, customerId: project.customerId, pageId,
      inputSummary: `chat edit: ${got.page.title}`,
      run: (call) => chatEdit({ doc: got.doc, instruction, selectedNodeId, tokens: TOKEN_VOCABULARY.slice(), assetIds, images }, call),
    },
    deps,
  );
  const v = unwrap(jobId, result);
  return {
    applied: false, jobId, baseRevision: got.doc.revision, summary: v.summary, refused: v.refused ?? null, dropped: v.dropped,
    patch: v.patch, changed: v.result ? v.result.changed : [], removed: v.result ? v.result.removed : [],
  };
}

// ---------- 6. seo ----------

function readSeoValue(v: unknown): PageSeoValue {
  if (!isRec(v)) throw new WbError("ข้อมูล SEO ไม่ถูกต้อง", 400);
  const s = (x: unknown, max: number): string => (typeof x === "string" ? x.replace(/[<>]/g, "").replace(/\s+/g, " ").trim().slice(0, max) : "");
  const out = { title: s(v.title, 60), metadesc: s(v.metadesc, 155), focuskw: s(v.focuskw, 60) };
  if (!out.title || !out.metadesc) throw new WbError("ต้องมีทั้งชื่อ SEO และคำอธิบาย", 400);
  return out;
}

export async function aiPageSeo(
  ctx: AiCtx, pageId: string, body: { apply?: boolean; seo?: unknown }, deps: AiDeps = {},
): Promise<PageSeoPreviewResponse | PageSeoApplyResponse> {
  const { got, project } = await loadPageFor(ctx.orgId, pageId);
  const b = isRec(body) ? body : {};
  if (b.apply === true) {
    assertWritable(project);
    const seo = readSeoValue(b.seo);
    const page = await updatePageMeta(ctx.orgId, pageId, { seo });
    return { applied: true, page, seo: page.seo };
  }
  const profile = await getProfile(ctx.orgId, project.customerId);
  const { jobId, result } = await runAiJob(
    ctx,
    {
      operation: OP.seoMeta, projectId: project.id, customerId: project.customerId, pageId,
      inputSummary: `seo meta: ${got.page.title}`,
      run: (call) => writeSeoMeta({ doc: got.doc, profile, language: languageOf(project), pageTitle: got.page.title }, call),
    },
    deps,
  );
  const seo = unwrap(jobId, result);
  return { applied: false, jobId, seo: { title: seo.title, metadesc: seo.metadesc, focuskw: seo.focuskw } };
}

// ---------- 7. site build ----------

const NO_MATERIAL_MESSAGE = "ยังไม่มีข้อมูลให้ AI ใช้สร้างเว็บ กรุณาเพิ่มไฟล์ ข้อความ หรือรูปหน้าเว็บก่อน";
const PLAN_GONE_MESSAGE = "ไม่พบแผนเว็บชุดนี้ กรุณาให้ AI วางแผนใหม่";
const NO_MENU_MESSAGE = "ยังไม่มีเมนูจากรูปตัวอย่าง กรุณากด \"ให้ AI อ่านรูปตัวอย่าง\" ก่อน หรือเลือกแบบหน้าเดียวตามรูป";

/** The slug as the document stores it: the page slug may hold any letter, the document slug only a-z, 0-9 and "-". */
function documentSlug(slug: string): string {
  return slug.replace(/[^a-z0-9-]/g, "").slice(0, 80) || "page";
}

/** One slug per planned page: the planned slug when there is one, else the page key; unique among themselves and `taken`. */
function planSlugs(plan: SitePlan, taken: ReadonlySet<string>, firstIsHome: boolean): string[] {
  const used = new Set(taken);
  return plan.pages.map((p, i) => {
    const wanted = (p.slug || (i === 0 && firstIsHome ? "home" : p.key)).replace(/^-+|-+$/g, "");
    const base = wanted || p.key;
    let slug = base;
    for (let n = 2; used.has(slug); n++) slug = `${base}-${n}`;
    used.add(slug);
    return slug;
  });
}

function parseJobOutput(text: string | null): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(text ?? "");
    return isRec(v) ? v : {};
  } catch {
    return {};
  }
}

function compileOrFail(jobId: string, input: CompileInput): CompileResult {
  try {
    return compilePage(input);
  } catch (e) {
    console.error("[website-builder] blueprint compile failed", jobId, e instanceof Error ? e.message : e);
    throw new PageError("AI ตอบมาแล้ว แต่ประกอบเป็นหน้าเว็บไม่ได้ กรุณาลองอีกครั้ง", 422, { code: "compile_failed", jobId });
  }
}

/**
 * Step 1 of a site build: one paid call that plans the pages, then one empty page per planned page.
 * Existing pages are removed only after the plan came back usable.
 */
export async function aiSitePlan(ctx: AiCtx, projectId: string, body: { mode?: unknown; pageMode?: unknown }, deps: AiDeps = {}): Promise<SitePlanResponse> {
  const project = await loadProject(ctx.orgId, projectId);
  assertWritable(project);
  const b = isRec(body) ? body : {};
  const existing = await listPages(ctx.orgId, project.id);
  const mode = b.mode === "replace" || b.mode === "append" ? b.mode : null;
  if (existing.length > 0 && !mode) {
    throw new PageError("โปรเจกต์นี้มีหน้าอยู่แล้ว กรุณาเลือกเพิ่มต่อหรือแทนที่ทุกหน้า", 409, { code: "PAGES_EXIST", existingPageCount: existing.length });
  }
  const pageMode: PageMode = b.pageMode === "menu" ? "menu" : "single";
  // The menu comes from the AI scan of the page-design image; without one there is nothing to follow.
  const menu = pageMode === "menu" ? ((await loadSampleScan(ctx.orgId, project.id))?.menu ?? []) : [];
  if (pageMode === "menu" && menu.length === 0) throw new WbError(NO_MENU_MESSAGE, 400);

  const context = await loadBuildContext(ctx.orgId, project);
  if (!hasMaterial(context, project.brief)) throw new WbError(NO_MATERIAL_MESSAGE, 400);
  const assetIds = context.assets.map((a) => a.id);
  const attached = await attachImages(ctx.orgId, context, assetIds);

  const { jobId, result } = await runAiJob(
    ctx,
    {
      operation: OP.sitePlan, projectId: project.id, customerId: project.customerId,
      inputSummary: `site plan: ${project.name}`,
      run: (call) =>
        planSite(
          {
            prompt: {
              language: languageOf(project), projectName: project.name, siteType: project.siteType ?? "", brief: project.brief ?? "",
              profile: context.profile, sourcesText: context.numbered.text, sourcesTruncated: context.numbered.truncated,
              figma: context.figma, note: context.sources.note, assets: context.assets, channelKinds: context.channelKinds,
              videoCount: context.videos.size, contact: context.contact, imageLabels: attached.labels,
              pageMode, menu,
            },
            images: attached.images,
            assetIds: new Set(assetIds),
            sourceRefs: new Set(context.numbered.refs.keys()),
          },
          call,
        ),
    },
    deps,
  );
  const { plan, dropped } = unwrap(jobId, result);

  const replacing = mode === "replace" || existing.length === 0;
  const firstIsHome = replacing || !existing.some((p) => p.isHome);
  const slugs = planSlugs(plan, replacing ? new Set<string>() : new Set(existing.map((p) => p.slug)), firstIsHome);
  const stored = await createPagesBulk(
    ctx.orgId, ctx.userId, project.id,
    plan.pages.map((p, i) => ({ title: p.title, slug: slugs[i] ?? p.key, isHome: i === 0 && firstIsHome })),
    { mode: replacing ? "replace" : "append" },
  );

  const pages: SitePlanResponse["pages"] = [];
  const ids: Record<string, string> = {};
  plan.pages.forEach((p, i) => {
    const row = stored.find((s) => s.slug === slugs[i]) ?? stored[i];
    if (!row) return;
    ids[p.key] = row.id;
    pages.push({ key: p.key, sections: p.sections.length, page: row });
  });
  await prisma.wbAiJob.updateMany({ where: { id: jobId, organizationId: ctx.orgId }, data: { state: JSON.stringify({ pages: ids, pageMode }) } });
  return { jobId, plan, pages, dropped };
}

/** Step 2 of a site build, once per planned page: writes the page and stores it. A failed page leaves the others as they are. */
export async function aiPageBuild(ctx: AiCtx, projectId: string, body: { planJobId?: unknown; pageKey?: unknown }, deps: AiDeps = {}): Promise<PageBuildResponse> {
  const project = await loadProject(ctx.orgId, projectId);
  assertWritable(project);
  const b = isRec(body) ? body : {};
  const planJobId = typeof b.planJobId === "string" && SAFE_ID.test(b.planJobId) ? b.planJobId : "";
  const pageKey = typeof b.pageKey === "string" ? b.pageKey : "";
  if (!planJobId || !pageKey) throw new WbError("ข้อมูลไม่ครบ ต้องมีทั้ง planJobId และ pageKey", 400);

  const job = await prisma.wbAiJob.findFirst({
    where: { id: planJobId, organizationId: ctx.orgId, projectId: project.id, operation: OP.sitePlan, status: "DONE" },
    select: { output: true, state: true },
  });
  if (!job) throw new WbError(PLAN_GONE_MESSAGE, 404);

  const context = await loadBuildContext(ctx.orgId, project);
  const assetIds = new Set(context.assets.map((a) => a.id));
  const checked = validateSitePlan(parseJobOutput(job.output).plan, { assetIds, sourceRefs: new Set(context.numbered.refs.keys()) });
  if (!checked.ok) throw new WbError(PLAN_GONE_MESSAGE, 409);
  const plan = checked.value;
  const planned = plan.pages.find((p) => p.key === pageKey);
  const jobState = parseJobOutput(job.state);
  const stateIds = jobState.pages;
  const pageId = isRec(stateIds) && hasOwn(stateIds, pageKey) && typeof stateIds[pageKey] === "string" ? (stateIds[pageKey] as string) : "";
  if (!planned || !pageId) throw new WbError("ไม่พบหน้านี้ในแผนเว็บ", 404);

  const got = await getPage(ctx.orgId, pageId);
  if (!got || got.page.projectId !== project.id) throw new WbError("ไม่พบหน้า หน้านี้อาจถูกลบไปแล้ว", 404);

  // A link may only point at a planned page that still exists.
  const live = new Set((await listPages(ctx.orgId, project.id)).map((p) => p.id));
  const pageIds = new Map<string, string>();
  if (isRec(stateIds)) {
    for (const p of plan.pages) {
      const id = hasOwn(stateIds, p.key) ? stateIds[p.key] : null;
      if (typeof id === "string" && live.has(id)) pageIds.set(p.key, id);
    }
  }
  const linkable = plan.pages.filter((p) => pageIds.has(p.key));

  const wantedAssets: string[] = [];
  const wantedRefs: string[] = [];
  for (const s of planned.sections) {
    wantedAssets.push(...s.assetIds);
    wantedRefs.push(...s.sourceRefs);
  }
  const attached = await attachImages(ctx.orgId, context, wantedAssets);
  // In menu mode the page design is the home page; every other page borrows its look only.
  const designRole: DesignRole = jobState.pageMode === "menu" && plan.pages[0]?.key !== pageKey ? "style" : "rebuild";

  const { jobId, result } = await runAiJob(
    ctx,
    {
      operation: OP.pageBuild, projectId: project.id, customerId: project.customerId, pageId,
      inputSummary: `page build: ${got.page.title}`,
      run: (call) =>
        buildPage(
          {
            prompt: {
              language: languageOf(project), projectName: project.name, profile: context.profile, page: planned,
              pages: linkable.map((p) => ({ key: p.key, title: p.title })), nav: plan.nav.filter((k) => pageIds.has(k)), styleNotes: plan.styleNotes,
              sourcesText: sourcesForPage(context.numbered, wantedRefs), figma: context.figma, note: context.sources.note,
              assets: context.assets, channelKinds: context.channelKinds, videos: Array.from(context.videos.values()),
              contact: context.contact, imageLabels: attached.labels, designRole,
            },
            images: attached.images,
            known: { assetIds, pageKeys: new Set(pageIds.keys()), allowedUrls: context.allowedUrls },
            videoIds: new Set(context.videos.keys()),
          },
          call,
        ),
    },
    deps,
  );
  const answer = unwrap(jobId, result);

  const compiled = compileOrFail(jobId, {
    seed: `${project.id}:${jobId}`, pageKey, used: new Set<string>(),
    page: { pageId, title: got.page.title, slug: documentSlug(got.page.slug) },
    blueprint: answer.blueprint, assets: context.assetMap, pages: pageIds, channels: context.sources.channels,
  });
  if (got.doc.roots.length > 0) await saveVersion(ctx.orgId, ctx.userId, pageId, { label: "ก่อนสร้างด้วย AI", reason: "AUTO" });
  const out = await replacePageTree(ctx.orgId, ctx.userId, pageId, { baseRevision: got.doc.revision, doc: compiled.doc });
  return { jobId, pageId, pageKey, revision: out.revision, dropped: answer.dropped.concat(compiled.dropped), needsImage: compiled.needsImage };
}

/**
 * Re-design of one page: the model re-arranges the widgets the page already has, nothing is rewritten.
 * Preview costs one call and changes nothing. Apply builds the same document again from the stored answer, with no call.
 */
export async function aiPageRedesign(
  ctx: AiCtx, pageId: string, body: { apply?: unknown; guidance?: unknown; jobId?: unknown; baseRevision?: unknown }, deps: AiDeps = {},
): Promise<PageRedesignPreviewResponse | PageRedesignApplyResponse> {
  const { got, project } = await loadPageFor(ctx.orgId, pageId);
  assertWritable(project);
  const b = isRec(body) ? body : {};

  const extracted = extractContent(got.doc);
  if (extracted.refs.size === 0) throw new WbError("หน้านี้ยังไม่มีเนื้อหาให้ออกแบบใหม่", 400);
  const [context, siblings] = await Promise.all([loadBuildContext(ctx.orgId, project), listPages(ctx.orgId, project.id)]);
  // A page is named by its own id in a link, so a page added or removed between preview and apply cannot shift a link.
  const pageIds = new Map(siblings.map((p) => [p.id, p.id] as const));
  const known: BlueprintKnown = { assetIds: new Set<string>(), pageKeys: new Set(pageIds.keys()), allowedUrls: context.allowedUrls, refs: new Set(extracted.refs.keys()) };
  const compileWith = (jobId: string, blueprint: PageBlueprint): CompileResult =>
    compileOrFail(jobId, {
      seed: `${project.id}:${jobId}`, pageKey: "redesign", used: new Set<string>(),
      page: { pageId, title: got.page.title, slug: documentSlug(got.page.slug) },
      blueprint, assets: new Map(), pages: pageIds, channels: context.sources.channels, refs: extracted.refs,
    });

  if (b.apply === true) {
    const baseRevision = readBaseRevision(b.baseRevision);
    if (baseRevision !== got.doc.revision) throw conflict(got.doc.revision);
    const storedId = typeof b.jobId === "string" && SAFE_ID.test(b.jobId) ? b.jobId : "";
    const job = storedId
      ? await prisma.wbAiJob.findFirst({
          where: { id: storedId, organizationId: ctx.orgId, pageId, operation: OP.pageRedesign, status: "DONE" },
          select: { output: true },
        })
      : null;
    if (!job) throw new WbError("ไม่พบแบบที่ AI ออกแบบไว้ กรุณาให้ AI ออกแบบใหม่อีกครั้ง", 404);
    const checked = validatePageBlueprint(parseJobOutput(job.output).blueprint, known);
    if (!checked.ok) throw new WbError("หน้านี้เปลี่ยนไปจากตอนที่ AI ออกแบบ กรุณาให้ AI ออกแบบใหม่อีกครั้ง", 409);
    const compiled = compileWith(storedId, checked.value);
    const version = await saveVersion(ctx.orgId, ctx.userId, pageId, { label: "ก่อนออกแบบใหม่ด้วย AI", reason: "AUTO" });
    const out = await replacePageTree(ctx.orgId, ctx.userId, pageId, { baseRevision, doc: compiled.doc });
    return { applied: true, versionId: version.id, doc: out.doc, revision: out.revision };
  }

  const guidance = typeof b.guidance === "string" ? b.guidance.trim() : "";
  if (guidance.length > BUILD_PROMPT_LIMITS.guidance) throw new WbError("คำแนะนำยาวเกิน 1,500 ตัวอักษร", 400);
  const { jobId, result } = await runAiJob(
    ctx,
    {
      operation: OP.pageRedesign, projectId: project.id, customerId: project.customerId, pageId,
      inputSummary: `page redesign: ${got.page.title}`,
      run: (call) =>
        redesignPage(
          {
            prompt: {
              language: languageOf(project), profile: context.profile, pageTitle: got.page.title, outline: extracted.outline,
              refs: Array.from(extracted.refs.keys()), guidance,
              pages: siblings.map((p) => ({ key: p.id, title: p.title })), channelKinds: context.channelKinds,
            },
            known,
          },
          call,
        ),
    },
    deps,
  );
  const answer = unwrap(jobId, result);
  const compiled = compileWith(jobId, answer.blueprint);
  return { applied: false, jobId, baseRevision: got.doc.revision, doc: compiled.doc, dropped: answer.dropped.concat(compiled.dropped) };
}

// ---------- 8. sample scan ----------

/**
 * One paid call that reads a page-design image: the menu items, the colours and where the photos are.
 * The answer is stored on the image row; the browser then cuts the photos out and the owner decides about the colours.
 */
export async function aiSampleScan(ctx: AiCtx, projectId: string, body: { sourceId?: unknown }, deps: AiDeps = {}): Promise<SampleScanResponse> {
  const project = await loadProject(ctx.orgId, projectId);
  assertWritable(project);
  const b = isRec(body) ? body : {};
  const sourceId = typeof b.sourceId === "string" && SAFE_ID.test(b.sourceId) ? b.sourceId : "";
  if (!sourceId) throw new WbError("กรุณาเลือกรูปหน้าเว็บตัวอย่างที่จะให้ AI อ่าน", 400);
  const slices = await readScreenshotSlices(ctx.orgId, project.id, sourceId);
  const images = (slices?.images ?? []).filter((u) => u.length <= IMAGE_LIMITS.dataUrlChars).slice(0, BUILD_IMAGE_LIMITS.slices);
  if (!slices || images.length === 0) throw new WbError("ไม่พบรูปหน้าเว็บตัวอย่างนี้ อาจถูกลบไปแล้ว", 404);

  const { jobId, result } = await runAiJob(
    ctx,
    {
      operation: OP.sampleScan, projectId: project.id, customerId: project.customerId,
      inputSummary: `sample scan: ${images.length} part(s)`,
      run: (call) => scanSample({ language: languageOf(project), images }, call),
    },
    deps,
  );
  const answer = unwrap(jobId, result);
  const scan = { ...answer.scan, scannedAt: new Date().toISOString() };
  await saveSampleScan(ctx.orgId, project.id, sourceId, scan);
  return { jobId, scan, dropped: answer.dropped };
}

// ---------- jobs ----------

export async function aiJobs(ctx: AiCtx, projectId: string): Promise<AiJobsResponse> {
  const project = await loadProject(ctx.orgId, projectId);
  const showCost = ctx.isAdmin === true;
  const [jobs, totals] = await Promise.all([listAiJobs(ctx.orgId, project.id, 50), projectAiTotals(ctx.orgId, project.id)]);
  return {
    jobs: showCost ? jobs : jobs.map((j) => ({ ...j, costUsd: null })),
    totals: { jobs: totals.jobs, tokens: totals.tokens, costUsd: showCost ? totals.costUsd : null },
    showCost,
  };
}
