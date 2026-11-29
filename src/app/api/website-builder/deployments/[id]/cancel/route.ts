import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { readReviewBody } from "@/lib/website-builder/reviews-server";
import { cancelDeployment, deployErrorBody } from "@/lib/website-builder/deploy-server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Body: CancelDeploymentInput { confirm: "CANCEL" }. Response 200: { deployment }. */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const body = await readReviewBody(req);
    const deployment = await cancelDeployment(ctx, params.id, body);
    return NextResponse.json({ deployment }, { status: 200 });
  } catch (e) {
    const b = deployErrorBody(e);
    if (b) return NextResponse.json(b.body, { status: b.status });
    return serverError(e);
  }
}
