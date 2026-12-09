import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { pageErrorBody, readPageBody } from "@/lib/website-builder/pages-server";
import { aiSampleScan } from "@/lib/website-builder/ai/routes-server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** One paid AI call: read the menu, colours and photo positions of a page-design image (body: { sourceId }). */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const body = await readPageBody(req);
    return NextResponse.json(await aiSampleScan({ orgId: ctx.orgId, userId: ctx.userId }, params.id, body));
  } catch (e) {
    const p = pageErrorBody(e);
    return p ? NextResponse.json(p.body, { status: p.status }) : serverError(e);
  }
}
