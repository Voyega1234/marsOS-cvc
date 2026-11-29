import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { readReviewBody } from "@/lib/website-builder/reviews-server";
import { createDeployment, deployErrorBody, listDeployments } from "@/lib/website-builder/deploy-server";
import type { CreateDeploymentInput } from "@/lib/website-builder/deploy-types";

export const dynamic = "force-dynamic";

/** Response: DeploymentListResponse { deployments, targets } (newest first, at most 30). */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json(await listDeployments(ctx.orgId, params.id));
  } catch (e) {
    const b = deployErrorBody(e);
    if (b) return NextResponse.json(b.body, { status: b.status });
    return serverError(e);
  }
}

/** Body: CreateDeploymentInput { kind, connectionId }. Response 201: { deployment }. */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const body = await readReviewBody(req);
    const deployment = await createDeployment(ctx, params.id, body as unknown as CreateDeploymentInput);
    return NextResponse.json({ deployment }, { status: 201 });
  } catch (e) {
    const b = deployErrorBody(e);
    if (b) return NextResponse.json(b.body, { status: b.status });
    return serverError(e);
  }
}
