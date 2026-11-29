import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { applyPagePatch, pageErrorBody, readPageBody } from "@/lib/website-builder/pages-server";
import type { ApplyPatchInput } from "@/lib/website-builder/pages-types";

export const dynamic = "force-dynamic";

/** Body: { baseRevision, patch }. 409 on a stale revision, 422 with issues when the patch is rejected. */
export async function POST(req: NextRequest, { params }: { params: { pageId: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const body = await readPageBody(req);
    const result = await applyPagePatch(ctx.orgId, ctx.userId, params.pageId, body as unknown as ApplyPatchInput);
    return NextResponse.json(result);
  } catch (e) {
    const p = pageErrorBody(e);
    return p ? NextResponse.json(p.body, { status: p.status }) : serverError(e);
  }
}
