import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { deleteAsset, readAsset } from "@/lib/website-builder/assets-server";

export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const a = await readAsset(ctx.orgId, params.id);
    if (!a) return NextResponse.json({ error: "ไม่พบไฟล์" }, { status: 404 });
    return new NextResponse(new Uint8Array(a.data), {
      status: 200,
      headers: {
        "Content-Type": a.mimeType,
        "Content-Length": String(a.data.length),
        "Cache-Control": "private, max-age=3600",
        "X-Content-Type-Options": "nosniff",
        "Content-Disposition": "inline",
      },
    });
  } catch (e) {
    return serverError(e);
  }
}

export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    if (!(await deleteAsset(ctx.orgId, params.id))) return NextResponse.json({ error: "ไม่พบไฟล์" }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return serverError(e);
  }
}
