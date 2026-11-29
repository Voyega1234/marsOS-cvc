import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { pageErrorBody, readPageBody, replacePageTree } from "@/lib/website-builder/pages-server";
import type { ReplaceTreeInput } from "@/lib/website-builder/pages-types";

export const dynamic = "force-dynamic";

/** Body: { baseRevision, doc }. Replaces the whole tree. */
export async function PUT(req: NextRequest, { params }: { params: { pageId: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const body = await readPageBody(req);
    const result = await replacePageTree(ctx.orgId, ctx.userId, params.pageId, body as unknown as ReplaceTreeInput);
    return NextResponse.json(result);
  } catch (e) {
    const p = pageErrorBody(e);
    return p ? NextResponse.json(p.body, { status: p.status }) : serverError(e);
  }
}
