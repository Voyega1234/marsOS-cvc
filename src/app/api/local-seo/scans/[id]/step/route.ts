import { NextResponse } from "next/server";
import { isCtx, requireLs, serverError } from "@/lib/local-seo/server";
import { stepScan } from "@/lib/local-seo/runner";

export const dynamic = "force-dynamic";
// One step stops starting new work after about 25 s, so it ends inside this limit.
export const maxDuration = 60;

export async function POST(_req: Request, { params }: { params: { id: string } }) {
  const ctx = await requireLs();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json(await stepScan(params.id, ctx.orgId));
  } catch (e) {
    return serverError(e);
  }
}
