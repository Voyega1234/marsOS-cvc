import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { getDesign, updateDesign } from "@/lib/website-builder/design-library-server";

export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json(await getDesign(ctx.orgId, params.id));
  } catch (e) {
    return serverError(e);
  }
}

/** Metadata only (name, category, description, tags, usageRights, usageNotes, status). There is no DELETE: archive instead. */
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const b = await req.json().catch(() => null);
    if (!b || typeof b !== "object") return NextResponse.json({ error: "รูปแบบข้อมูลไม่ถูกต้อง" }, { status: 400 });
    const updated = await updateDesign(ctx.orgId, params.id, {
      name: b.name,
      category: b.category,
      description: b.description,
      tags: b.tags,
      usageRights: b.usageRights,
      usageNotes: b.usageNotes,
      status: b.status,
    });
    return NextResponse.json(updated);
  } catch (e) {
    return serverError(e);
  }
}
