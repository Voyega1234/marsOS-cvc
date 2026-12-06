import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { pageErrorBody, readPageBody } from "@/lib/website-builder/pages-server";
import { aiPageBuild } from "@/lib/website-builder/ai/routes-server";

export const dynamic = "force-dynamic";
// One model call that can write a whole page; the other AI routes keep 60 seconds.
export const maxDuration = 300;

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const body = await readPageBody(req, { allowEmpty: true });
    return NextResponse.json(await aiPageBuild({ orgId: ctx.orgId, userId: ctx.userId }, params.id, body));
  } catch (e) {
    const p = pageErrorBody(e);
    return p ? NextResponse.json(p.body, { status: p.status }) : serverError(e);
  }
}
