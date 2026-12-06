import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { getProject, getProjectProgress } from "@/lib/website-builder/projects-server";
import { listPages } from "@/lib/website-builder/pages-server";
import { flowStages } from "@/lib/website-builder/flow-logic";

export const dynamic = "force-dynamic";

/** The seven flow stages with their done state, for the stepper on every project screen. */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const project = await getProject(ctx.orgId, params.id);
    if (!project) return NextResponse.json({ error: "ไม่พบโปรเจกต์" }, { status: 404 });
    const [progress, pages] = await Promise.all([getProjectProgress(ctx.orgId, project), listPages(ctx.orgId, project.id)]);
    const first = pages.find((p) => p.isHome) ?? pages[0];
    return NextResponse.json({
      stages: flowStages(progress),
      customerId: project.customerId,
      locked: project.locked,
      firstPageId: first ? first.id : null,
    });
  } catch (e) {
    return serverError(e);
  }
}
