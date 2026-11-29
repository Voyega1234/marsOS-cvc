import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { archiveProject, getProject, getProjectProgress, updateProject } from "@/lib/website-builder/projects-server";
import { readProjectInput } from "@/lib/website-builder/validate";

export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const project = await getProject(ctx.orgId, params.id);
    if (!project) return NextResponse.json({ error: "ไม่พบโปรเจกต์" }, { status: 404 });
    return NextResponse.json({ project, progress: await getProjectProgress(ctx.orgId, project) });
  } catch (e) {
    return serverError(e);
  }
}

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const input = readProjectInput(await req.json().catch(() => null), "update");
    if (!input.ok) return NextResponse.json({ error: input.error }, { status: 400 });
    const project = await updateProject(ctx.orgId, params.id, input.value);
    return NextResponse.json({ project });
  } catch (e) {
    return serverError(e);
  }
}

/** DELETE archives (DRAFT only). A project is never hard-deleted here. */
export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const project = await archiveProject(ctx.orgId, params.id);
    return NextResponse.json({ project });
  } catch (e) {
    return serverError(e);
  }
}
