import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { getVersion, pageErrorBody, restoreVersion } from "@/lib/website-builder/pages-server";

export const dynamic = "force-dynamic";

function fail(e: unknown) {
  const p = pageErrorBody(e);
  return p ? NextResponse.json(p.body, { status: p.status }) : serverError(e);
}

export async function GET(_req: NextRequest, { params }: { params: { pageId: string; versionId: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const found = await getVersion(ctx.orgId, params.pageId, params.versionId);
    if (!found) return NextResponse.json({ error: "ไม่พบเวอร์ชัน" }, { status: 404 });
    return NextResponse.json(found);
  } catch (e) {
    return fail(e);
  }
}

/** POST restores this version. The current state is saved as a version first. */
export async function POST(_req: NextRequest, { params }: { params: { pageId: string; versionId: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const restored = await restoreVersion(ctx.orgId, ctx.userId, params.pageId, params.versionId);
    return NextResponse.json(restored);
  } catch (e) {
    return fail(e);
  }
}
