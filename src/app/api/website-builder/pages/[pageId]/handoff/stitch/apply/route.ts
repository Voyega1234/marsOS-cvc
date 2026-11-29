import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { pageErrorBody, readPageBody } from "@/lib/website-builder/pages-server";
import { stitchApply } from "@/lib/website-builder/interchange-server";
import type { StitchApplyInput } from "@/lib/website-builder/interchange-types";

export const dynamic = "force-dynamic";

/** Body: { baseRevision, html, position: { parentId, index }, dropPendingImages? }. 409 stale revision, 422 with issues (PENDING_IMAGES unless dropPendingImages). */
export async function POST(req: NextRequest, { params }: { params: { pageId: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const body = await readPageBody(req);
    const result = await stitchApply(ctx.orgId, ctx.userId, params.pageId, body as unknown as StitchApplyInput);
    return NextResponse.json(result);
  } catch (e) {
    const p = pageErrorBody(e);
    return p ? NextResponse.json(p.body, { status: p.status }) : serverError(e);
  }
}
