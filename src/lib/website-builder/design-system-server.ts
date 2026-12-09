/**
 * The design system of one Website Builder project: which library style it uses and the brand overrides on top.
 * Imports nothing from @/lib/auth. Every query filters by organizationId.
 */
import { prisma } from "@/lib/prisma";
import { applyOverrides, buildPreview, parseDesignMd, sanitizeOverrides } from "./design-md";
import type { ApplyDesignInput, DesignOverrides, ProjectDesignSystemDto } from "./design-library-types";
import { readPreview, readTokens } from "./design-library-server";
import { WbError, readJson, str } from "./util";

interface SystemRow {
  libraryId: string | null;
  designMd: string;
  tokens: string;
  overrides: string;
  revision: number;
  updatedAt: Date;
}

function readOverrides(raw: string | null | undefined): DesignOverrides {
  // Re-sanitised on every read: whatever is stored can never reach a style attribute unchecked.
  return sanitizeOverrides(readJson<unknown>(raw, {}));
}

async function toDto(orgId: string, projectId: string, row: SystemRow, fallbackAt: Date): Promise<ProjectDesignSystemDto> {
  const lib = row.libraryId
    ? await prisma.wbDesignLibrary.findFirst({ where: { id: row.libraryId, organizationId: orgId }, select: { name: true, preview: true } })
    : null;
  const tokens = readTokens(row.tokens);
  const overrides = readOverrides(row.overrides);
  const base = lib ? readPreview(lib.preview) : buildPreview(tokens);
  return {
    projectId,
    libraryId: row.libraryId,
    libraryName: lib?.name ?? null,
    designMd: row.designMd,
    tokens,
    overrides,
    preview: applyOverrides(base, overrides),
    revision: row.revision,
    updatedAt: (row.updatedAt ?? fallbackAt).toISOString(),
  };
}

export async function getProjectDesignSystem(orgId: string, projectId: string): Promise<ProjectDesignSystemDto> {
  const project = await prisma.wbProject.findFirst({ where: { id: projectId, organizationId: orgId }, select: { id: true, updatedAt: true } });
  if (!project) throw new WbError("ไม่พบโปรเจกต์นี้", 404);
  const sys = await prisma.wbDesignSystem.findFirst({ where: { projectId, organizationId: orgId } });
  if (!sys) {
    return {
      projectId,
      libraryId: null,
      libraryName: null,
      designMd: "",
      tokens: parseDesignMd(""),
      overrides: {},
      preview: buildPreview(parseDesignMd("")),
      revision: 0,
      updatedAt: project.updatedAt.toISOString(),
    };
  }
  return toDto(orgId, projectId, sys, project.updatedAt);
}

/** Applies a library style (with sanitised brand overrides) to a project. One transaction. */
export async function applyDesignToProject(orgId: string, userId: string, projectId: string, input: ApplyDesignInput): Promise<ProjectDesignSystemDto> {
  const libraryId = str(input?.libraryId, 80);
  if (!libraryId) throw new WbError("กรุณาเลือกดีไซน์จากคลัง", 400);
  const overrides = sanitizeOverrides(input?.overrides);

  const saved = await prisma.$transaction(async (tx) => {
    const project = await tx.wbProject.findFirst({ where: { id: projectId, organizationId: orgId } });
    if (!project) throw new WbError("ไม่พบโปรเจกต์นี้", 404);
    if (project.lockedAt) throw new WbError("โปรเจกต์ถูกล็อกหลังลูกค้าอนุมัติแล้ว จึงเปลี่ยนดีไซน์ไม่ได้", 409);
    if (project.status === "ARCHIVED") throw new WbError("โปรเจกต์ถูกเก็บเข้าคลังแล้ว จึงเปลี่ยนดีไซน์ไม่ได้", 409);
    const lib = await tx.wbDesignLibrary.findFirst({ where: { id: libraryId, organizationId: orgId } });
    if (!lib) throw new WbError("ไม่พบดีไซน์นี้ในคลัง", 404);

    const data = { libraryId: lib.id, designMd: lib.designMd, tokens: lib.tokens, overrides: JSON.stringify(overrides), updatedById: userId };
    const sys = await tx.wbDesignSystem.upsert({
      where: { projectId },
      create: { organizationId: orgId, projectId, ...data, revision: 1 },
      update: { ...data, revision: { increment: 1 } },
    });
    await tx.wbProject.update({ where: { id: project.id }, data: { designLibraryId: lib.id, revision: { increment: 1 } } });
    if (project.designLibraryId !== lib.id) {
      await tx.wbDesignLibrary.update({ where: { id: lib.id }, data: { useCount: { increment: 1 } } });
    }
    return { sys, projectUpdatedAt: project.updatedAt };
  });
  return toDto(orgId, projectId, saved.sys, saved.projectUpdatedAt);
}

/**
 * Puts colours (for example the palette read from the page-design image) on top of the project's design, keeping the
 * chosen library style and its fonts. Without a chosen style a colours-only row is created: it styles the site but
 * does not count as a design (designMd stays empty), so the design step is not marked done by it.
 */
export async function applyColorsToProject(orgId: string, userId: string, projectId: string, colors: unknown): Promise<ProjectDesignSystemDto> {
  const cleaned = sanitizeOverrides({ colors }).colors;
  if (!cleaned) throw new WbError("ไม่มีสีที่ใช้ได้ในชุดนี้", 400);

  const saved = await prisma.$transaction(async (tx) => {
    const project = await tx.wbProject.findFirst({ where: { id: projectId, organizationId: orgId } });
    if (!project) throw new WbError("ไม่พบโปรเจกต์นี้", 404);
    if (project.lockedAt) throw new WbError("โปรเจกต์ถูกล็อกหลังลูกค้าอนุมัติแล้ว จึงเปลี่ยนสีไม่ได้", 409);
    if (project.status === "ARCHIVED") throw new WbError("โปรเจกต์ถูกเก็บเข้าคลังแล้ว จึงเปลี่ยนสีไม่ได้", 409);
    const existing = await tx.wbDesignSystem.findFirst({ where: { projectId, organizationId: orgId } });
    const overrides: DesignOverrides = { ...readOverrides(existing?.overrides), colors: cleaned };
    const sys = existing
      ? await tx.wbDesignSystem.update({
          where: { id: existing.id },
          data: { overrides: JSON.stringify(overrides), updatedById: userId, revision: { increment: 1 } },
        })
      : await tx.wbDesignSystem.create({
          data: { organizationId: orgId, projectId, libraryId: null, designMd: "", tokens: "{}", overrides: JSON.stringify(overrides), updatedById: userId, revision: 1 },
        });
    await tx.wbProject.update({ where: { id: project.id }, data: { revision: { increment: 1 } } });
    return { sys, projectUpdatedAt: project.updatedAt };
  });
  return toDto(orgId, projectId, saved.sys, saved.projectUpdatedAt);
}
