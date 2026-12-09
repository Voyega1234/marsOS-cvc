import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { deleteSource, readScreenshotSlices } from "@/lib/website-builder/sources-server";

export const dynamic = "force-dynamic";

/** The stored slices of a page-design image (the browser cuts photos out of them) and the AI scan, if any. */
export async function GET(_req: NextRequest, { params }: { params: { id: string; sourceId: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const slices = await readScreenshotSlices(ctx.orgId, params.id, params.sourceId);
    if (!slices) return NextResponse.json({ error: "ไม่พบรายการ" }, { status: 404 });
    return NextResponse.json(slices);
  } catch (e) {
    return serverError(e);
  }
}

export async function DELETE(_req: NextRequest, { params }: { params: { id: string; sourceId: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const ok = await deleteSource(ctx.orgId, params.id, params.sourceId);
    if (!ok) return NextResponse.json({ error: "ไม่พบรายการ" }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return serverError(e);
  }
}
