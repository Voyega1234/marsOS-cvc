import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { pageErrorBody } from "@/lib/website-builder/pages-server";
import { listInterchanges } from "@/lib/website-builder/interchange-server";

export const dynamic = "force-dynamic";

/** Hand-off history of one page, newest first (at most 50). Returns { interchanges }. */
export async function GET(_req: NextRequest, { params }: { params: { pageId: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json({ interchanges: await listInterchanges(ctx.orgId, params.pageId, 50) });
  } catch (e) {
    const p = pageErrorBody(e);
    return p ? NextResponse.json(p.body, { status: p.status }) : serverError(e);
  }
}
