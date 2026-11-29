import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { applyDesignToProject, getProjectDesignSystem } from "@/lib/website-builder/design-system-server";

export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json(await getProjectDesignSystem(ctx.orgId, params.id));
  } catch (e) {
    return serverError(e);
  }
}

export async function PUT(req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const b = await req.json().catch(() => null);
    if (!b || typeof b !== "object") return NextResponse.json({ error: "รูปแบบข้อมูลไม่ถูกต้อง" }, { status: 400 });
    return NextResponse.json(await applyDesignToProject(ctx.orgId, ctx.userId, params.id, { libraryId: b.libraryId, overrides: b.overrides }));
  } catch (e) {
    return serverError(e);
  }
}
