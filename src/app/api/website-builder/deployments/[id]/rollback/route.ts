import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { readReviewBody } from "@/lib/website-builder/reviews-server";
import { rollbackDeployment, deployErrorBody } from "@/lib/website-builder/deploy-server";

export const dynamic = "force-dynamic";

/** Body: RollbackDeploymentInput { confirm: "ROLLBACK", force? }. Creates a NEW ROLLBACK deployment. Response 201: { deployment }. */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const body = await readReviewBody(req);
    const deployment = await rollbackDeployment(ctx, params.id, body);
    return NextResponse.json({ deployment }, { status: 201 });
  } catch (e) {
    const b = deployErrorBody(e);
    if (b) return NextResponse.json(b.body, { status: b.status });
    return serverError(e);
  }
}
