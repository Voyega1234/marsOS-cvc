import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { getQa } from "@/lib/website-builder/qa-server";

export const dynamic = "force-dynamic";

/** Response: { qa, plan } (QaResponse). 409 when the deployment is not a finished PREVIEW or FINAL push. */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json(await getQa(ctx.orgId, params.id));
  } catch (e) {
    return serverError(e);
  }
}
