import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { applyColorsToProject, applyDesignToProject, getProjectDesignSystem } from "@/lib/website-builder/design-system-server";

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
    // { colors } alone: put colours (e.g. from the page-design image) on top, keeping the chosen style.
    if (b.colors && !b.libraryId) return NextResponse.json(await applyColorsToProject(ctx.orgId, ctx.userId, params.id, b.colors));
    return NextResponse.json(await applyDesignToProject(ctx.orgId, ctx.userId, params.id, { libraryId: b.libraryId, overrides: b.overrides }));
  } catch (e) {
    return serverError(e);
  }
}
