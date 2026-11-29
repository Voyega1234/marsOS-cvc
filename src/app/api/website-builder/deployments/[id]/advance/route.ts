import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { advanceDeployment, deployErrorBody } from "@/lib/website-builder/deploy-server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Empty body. Response 200: AdvanceOutput { deployment, next, retryAfterMs, busy }. */
export async function POST(_req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json(await advanceDeployment(ctx, params.id));
  } catch (e) {
    const b = deployErrorBody(e);
    if (b) return NextResponse.json(b.body, { status: b.status });
    return serverError(e);
  }
}
