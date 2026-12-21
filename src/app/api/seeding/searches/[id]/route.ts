import { NextResponse } from "next/server";
import { isCtx, requireSd, serverError } from "@/lib/seeding/server";
import { deleteSearch } from "@/lib/seeding/projects";

export const dynamic = "force-dynamic";

export async function DELETE(_req: Request, { params }: { params: { id: string } }) {
  const ctx = await requireSd();
  if (!isCtx(ctx)) return ctx;
  try {
    await deleteSearch(ctx.orgId, params.id);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return serverError(e);
  }
}
