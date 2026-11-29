import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { pageErrorBody, readPageBody } from "@/lib/website-builder/pages-server";
import { figmaApply } from "@/lib/website-builder/interchange-server";
import type { FigmaApplyInput } from "@/lib/website-builder/interchange-types";

export const dynamic = "force-dynamic";

/** Body: { baseRevision, editsFile, acceptFlagged }. 409 on a stale revision, 422 when nothing can be applied or the patch is rejected. */
export async function POST(req: NextRequest, { params }: { params: { pageId: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const body = await readPageBody(req);
    const result = await figmaApply(ctx.orgId, ctx.userId, params.pageId, body as unknown as FigmaApplyInput);
    return NextResponse.json(result);
  } catch (e) {
    const p = pageErrorBody(e);
    return p ? NextResponse.json(p.body, { status: p.status }) : serverError(e);
  }
}
