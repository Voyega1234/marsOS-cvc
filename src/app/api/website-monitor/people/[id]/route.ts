import { NextResponse } from "next/server";
import { isCtx, requireWm, serverError } from "@/lib/website-monitor/server";
import { deletePerson } from "@/lib/website-monitor/queries";

export const dynamic = "force-dynamic";

export async function DELETE(_req: Request, { params }: { params: { id: string } }) {
  const ctx = await requireWm();
  if (!isCtx(ctx)) return ctx;
  try {
    await deletePerson(ctx.orgId, params.id);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return serverError(e);
  }
}
