import { NextResponse } from "next/server";
import { isCtx, readBody, requireSd, serverError } from "@/lib/seeding/server";
import { createProject, listProjects } from "@/lib/seeding/projects";

export const dynamic = "force-dynamic";

export async function GET() {
  const ctx = await requireSd();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json({ projects: await listProjects(ctx.orgId) });
  } catch (e) {
    return serverError(e);
  }
}

export async function POST(req: Request) {
  const ctx = await requireSd();
  if (!isCtx(ctx)) return ctx;
  try {
    const body = await readBody(req);
    return NextResponse.json({ project: await createProject(ctx, body) }, { status: 201 });
  } catch (e) {
    return serverError(e);
  }
}
