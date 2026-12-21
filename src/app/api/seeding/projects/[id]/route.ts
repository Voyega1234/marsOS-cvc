import { NextResponse } from "next/server";
import { isCtx, readBody, requireSd, serverError } from "@/lib/seeding/server";
import { archiveProject, loadProjectDetail, updateProject } from "@/lib/seeding/projects";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: { id: string } }) {
  const ctx = await requireSd();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json(await loadProjectDetail(ctx.orgId, params.id));
  } catch (e) {
    return serverError(e);
  }
}

export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const ctx = await requireSd();
  if (!isCtx(ctx)) return ctx;
  try {
    const body = await readBody(req);
    return NextResponse.json({ project: await updateProject(ctx, params.id, body) });
  } catch (e) {
    return serverError(e);
  }
}

/** Archives the project; no row is deleted. */
export async function DELETE(_req: Request, { params }: { params: { id: string } }) {
  const ctx = await requireSd();
  if (!isCtx(ctx)) return ctx;
  try {
    await archiveProject(ctx.orgId, params.id);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return serverError(e);
  }
}
