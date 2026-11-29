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
import { applyPagePatch, getPage, PageError, saveVersion, updatePageMeta } from "../pages-server";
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
  PageSeoApplyResponse, PageSeoPreviewResponse, PageSeoValue, ProfileFillResponse, SelectVariantResponse, VariantDto, VariantsResponse,
} from "./api-types";
import { analyseCompany, chatEdit, critiquePage, fillCompanyProfile, suggestDesignDirection, writeSeoMeta, writeSiteCopy } from "./operations";
import { profileFillTargets, profileHasTypedContent } from "./profile-fill";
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

const PROFILE_FILL_EMPTY = "ใส่ข้อมูลบางส่วน วางข้อความ หรือเพิ่มลิงก์ก่อนให้ AI ช่วยเติม";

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
  const note = typeof b.note === "string" ? b.note.trim().slice(0, LIMITS.fillNote) : "";
  if (b.rewrite !== undefined && b.rewrite !== null && !Array.isArray(b.rewrite)) throw new WbError("รูปแบบรายการที่ให้เขียนใหม่ไม่ถูกต้อง", 400);
  const rewrite = Array.isArray(b.rewrite) ? b.rewrite.filter((k): k is string => typeof k === "string") : [];

  if (sources.length === 0 && !note && !profileHasTypedContent(current)) throw new WbError(PROFILE_FILL_EMPTY, 400);
  const targets = profileFillTargets(current, rewrite);
  if (targets.length === 0) return { jobId: null, analysis: {}, targets: [] };

  const fitted = fitFillSources(sources);
  const language = (await getSettings(ctx.orgId)).defaultLanguage;
  const { jobId, result } = await runAiJob(
    ctx,
    {
      operation: OP.profileFill, customerId,
      inputSummary: `profile fill: ${fitted.length} sources`,
      run: (call) => fillCompanyProfile({ current, targets, sources: fitted, note, language }, call),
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
  ctx: AiCtx, pageId: string, body: { instruction?: string; selectedNodeId?: string; apply?: boolean; baseRevision?: number; patch?: unknown }, deps: AiDeps = {},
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
  const assetIds = await imageAssetIds(ctx.orgId, project.id);
  const { jobId, result } = await runAiJob(
    ctx,
    {
      operation: OP.chatEdit, projectId: project.id, customerId: project.customerId, pageId,
      inputSummary: `chat edit: ${got.page.title}`,
      run: (call) => chatEdit({ doc: got.doc, instruction, selectedNodeId, tokens: TOKEN_VOCABULARY.slice(), assetIds }, call),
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
