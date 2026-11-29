/**
 * Website projects. Every function takes the organization id first and filters by it.
 * No import from @/lib/auth, so tests can call it directly.
 */
import { prisma } from "@/lib/prisma";
import {
  PROJECT_LANGUAGES, PROJECT_STATUSES, statusOf,
  type PagePreview, type ProjectDto, type ProjectListItem, type ProjectProgress, type ProjectStatus,
} from "./types";
import type { ProjectInput } from "./validate";
import { WbError } from "./util";
import { syncProjectStage } from "./project-stage";

type ProjectRow = Awaited<ReturnType<typeof prisma.wbProject.findFirstOrThrow>>;

export function toProjectDto(r: ProjectRow, customerName: string): ProjectDto {
  return {
    id: r.id,
    customerId: r.customerId,
    customerName,
    name: r.name,
    status: statusOf(PROJECT_STATUSES, r.status, "DRAFT"),
    language: statusOf(PROJECT_LANGUAGES, r.language, "th"),
    siteType: r.siteType,
    brief: r.brief,
    revision: r.revision,
    locked: r.lockedAt !== null,
    activeVariantId: r.activeVariantId,
    previewConnectionId: r.previewConnectionId,
    destinationConnectionId: r.destinationConnectionId,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  };
}

export async function customerNames(orgId: string, ids: string[]): Promise<Map<string, string>> {
  const uniq = Array.from(new Set(ids));
  if (uniq.length === 0) return new Map();
  const rows = await prisma.wbCustomer.findMany({
    where: { organizationId: orgId, id: { in: uniq } },
    select: { id: true, name: true },
  });
  return new Map(rows.map((r) => [r.id, r.name]));
}

export async function listProjects(
  orgId: string, opts: { q?: string; status?: ProjectStatus | "ALL"; customerId?: string } = {},
): Promise<ProjectListItem[]> {
  const q = opts.q?.trim();
  const rows = await prisma.wbProject.findMany({
    where: {
      organizationId: orgId,
      ...(opts.status && opts.status !== "ALL" ? { status: opts.status } : {}),
      ...(opts.customerId ? { customerId: opts.customerId } : {}),
      ...(q ? { OR: [{ name: { contains: q, mode: "insensitive" } }, { brief: { contains: q, mode: "insensitive" } }] } : {}),
    },
    orderBy: [{ updatedAt: "desc" }],
    take: 500,
  });
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const [names, pages, versions] = await Promise.all([
    customerNames(orgId, rows.map((r) => r.customerId)),
    prisma.wbPage.findMany({
      where: { organizationId: orgId, projectId: { in: ids } },
      select: { id: true, projectId: true, title: true, isHome: true, sortOrder: true },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    }),
    prisma.wbPageVersion.groupBy({
      by: ["projectId"],
      where: { organizationId: orgId, projectId: { in: ids } },
      _count: { _all: true },
    }),
  ]);
  const pagesByProject = new Map<string, PagePreview[]>();
  for (const p of pages) {
    const list = pagesByProject.get(p.projectId) ?? [];
    list.push({ id: p.id, title: p.title, isHome: p.isHome });
    pagesByProject.set(p.projectId, list);
  }
  const versionCount = new Map(versions.map((v) => [v.projectId, v._count._all]));
  return rows.map((r) => {
    const list = pagesByProject.get(r.id) ?? [];
    const homeAt = list.findIndex((p) => p.isHome);
    const ordered = homeAt > 0 ? [list[homeAt], ...list.slice(0, homeAt), ...list.slice(homeAt + 1)] : list;
    return {
      ...toProjectDto(r, names.get(r.customerId) ?? ""),
      pageCount: list.length,
      pageVersionCount: versionCount.get(r.id) ?? 0,
      pagePreviews: ordered.slice(0, 5),
    };
  });
}

/** Number of projects of the organization, without loading them. */
export async function countProjects(orgId: string): Promise<number> {
  return prisma.wbProject.count({ where: { organizationId: orgId } });
}

async function getRow(orgId: string, id: string): Promise<ProjectRow | null> {
  return prisma.wbProject.findFirst({ where: { id, organizationId: orgId } });
}

export async function getProject(orgId: string, id: string): Promise<ProjectDto | null> {
  const r = await getRow(orgId, id);
  if (!r) return null;
  const names = await customerNames(orgId, [r.customerId]);
  return toProjectDto(r, names.get(r.customerId) ?? "");
}

/** Facts for the workflow step list, read from the real tables. */
export async function getProjectProgress(orgId: string, project: ProjectDto): Promise<ProjectProgress> {
  const where = { organizationId: orgId, projectId: project.id };
  const [profile, variantCount, critiqueCount, selected, design, pageCount, versionCount, previewCount, approvals, deployed, handover] =
    await Promise.all([
      prisma.wbCompanyProfile.findFirst({
        where: { organizationId: orgId, customerId: project.customerId },
        select: { businessSummary: true, sourceNotes: true },
      }),
      prisma.wbDesignVariant.count({ where }),
      prisma.wbDesignVariant.count({ where: { ...where, critique: { notIn: ["{}", ""] } } }),
      prisma.wbDesignVariant.count({ where: { ...where, selected: true } }),
      prisma.wbDesignSystem.findFirst({ where, select: { designMd: true } }),
      prisma.wbPage.count({ where }),
      prisma.wbPageVersion.count({ where }),
      prisma.wbPreview.count({ where }),
      prisma.wbApproval.count({ where: { ...where, decision: "APPROVED" } }),
      prisma.wbDeployment.count({ where: { ...where, kind: "FINAL", status: "DONE" } }),
      prisma.wbHandover.count({ where: { ...where, status: "DONE" } }),
    ]);
  return {
    hasProfile: Boolean(profile && (profile.businessSummary || profile.sourceNotes)),
    variantCount,
    critiqueCount,
    hasSelectedVariant: selected > 0 || project.activeVariantId !== null,
    hasDesignMd: Boolean(design && design.designMd.trim()),
    pageCount,
    pageVersionCount: versionCount,
    previewCount,
    approved: approvals > 0 || ["APPROVED", "DEPLOYED", "HANDED_OVER"].includes(project.status),
    deployedCount: deployed,
    handoverCompleted: handover > 0 || project.status === "HANDED_OVER",
  };
}

export async function createProject(orgId: string, userId: string, input: ProjectInput): Promise<ProjectDto> {
  const customer = await prisma.wbCustomer.findFirst({
    where: { id: input.customerId, organizationId: orgId },
    select: { id: true, name: true, status: true },
  });
  if (!customer) throw new WbError("ไม่พบลูกค้า", 404);
  if (customer.status !== "ACTIVE") throw new WbError("ลูกค้านี้ถูกเก็บแล้ว สร้างโปรเจกต์ใหม่ไม่ได้", 409);
  const row = await prisma.$transaction(async (tx) => {
    const p = await tx.wbProject.create({
      data: {
        organizationId: orgId,
        customerId: customer.id,
        name: input.name,
        language: input.language,
        siteType: input.siteType,
        brief: input.brief,
        status: "DRAFT",
        createdById: userId,
      },
    });
    await tx.wbDesignSystem.create({ data: { organizationId: orgId, projectId: p.id, updatedById: userId } });
    return p;
  });
  return toProjectDto(row, customer.name);
}

/**
 * Update name / brief / language / siteType, or move DRAFT <-> ARCHIVED.
 * `revision` goes up on every update. A stale expectedRevision (or a concurrent write) gives 409.
 */
export async function updateProject(
  orgId: string, id: string, input: Partial<Omit<ProjectInput, "customerId">>,
): Promise<ProjectDto> {
  const cur = await getRow(orgId, id);
  if (!cur) throw new WbError("ไม่พบโปรเจกต์", 404);
  const conflict = () => new WbError("มีคนแก้ไขข้อมูลนี้ไปก่อนแล้ว กรุณาโหลดใหม่", 409);
  if (input.expectedRevision !== undefined && input.expectedRevision !== cur.revision) throw conflict();
  if (cur.lockedAt) throw new WbError("โปรเจกต์นี้ถูกอนุมัติและล็อกแล้ว แก้ไขไม่ได้", 409);

  const data: Record<string, unknown> = {};
  if (input.name !== undefined) data.name = input.name;
  if (input.language !== undefined) data.language = input.language;
  if (input.siteType !== undefined) data.siteType = input.siteType;
  if (input.brief !== undefined) data.brief = input.brief;
  // By hand only: archive a project the client has not approved yet, and bring an archived one back.
  // DRAFT, DESIGNING and IN_REVIEW are set from the facts (project-stage.ts), so "DRAFT" on one of them changes nothing.
  let unarchived = false;
  if (input.status !== undefined && input.status !== cur.status) {
    const early = cur.status === "DRAFT" || cur.status === "DESIGNING" || cur.status === "IN_REVIEW";
    if (!early && cur.status !== "ARCHIVED") {
      throw new WbError("เปลี่ยนสถานะโปรเจกต์ที่อยู่ระหว่างดำเนินการด้วยมือไม่ได้", 409);
    }
    if (input.status === "ARCHIVED") data.status = "ARCHIVED";
    else if (cur.status === "ARCHIVED") { data.status = "DRAFT"; unarchived = true; }
  }

  // The revision in the WHERE makes the check-and-write atomic.
  const res = await prisma.wbProject.updateMany({
    where: { id, organizationId: orgId, revision: cur.revision },
    data: { ...data, revision: { increment: 1 } },
  });
  if (res.count === 0) throw conflict();
  // Back from the archive as DRAFT: move it to where its pages and review links say it is.
  if (unarchived) await syncProjectStage(orgId, id);
  const out = await getProject(orgId, id);
  if (!out) throw new WbError("ไม่พบโปรเจกต์", 404);
  return out;
}

export const archiveProject = (orgId: string, id: string) => updateProject(orgId, id, { status: "ARCHIVED" });
export const unarchiveProject = (orgId: string, id: string) => updateProject(orgId, id, { status: "DRAFT" });
