import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { createProject, listProjects } from "@/lib/website-builder/projects-server";
import { readProjectInput } from "@/lib/website-builder/validate";
import { PROJECT_STATUSES, type ProjectStatus } from "@/lib/website-builder/types";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const sp = req.nextUrl.searchParams;
    const status = sp.get("status") ?? "ALL";
    const customerId = sp.get("customerId") ?? "";
    const projects = await listProjects(ctx.orgId, {
      q: (sp.get("q") ?? "").slice(0, 120),
      status: (PROJECT_STATUSES as readonly string[]).includes(status) ? (status as ProjectStatus) : "ALL",
      customerId: /^[A-Za-z0-9_-]{1,64}$/.test(customerId) ? customerId : undefined,
    });
    return NextResponse.json({ projects });
  } catch (e) {
    return serverError(e);
  }
}

export async function POST(req: NextRequest) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const input = readProjectInput(await req.json().catch(() => null), "create");
    if (!input.ok) return NextResponse.json({ error: input.error }, { status: 400 });
    const project = await createProject(ctx.orgId, ctx.userId, input.value);
    return NextResponse.json({ project }, { status: 201 });
  } catch (e) {
    return serverError(e);
  }
}
