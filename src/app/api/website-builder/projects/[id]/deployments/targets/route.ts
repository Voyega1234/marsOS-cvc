import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { readReviewBody } from "@/lib/website-builder/reviews-server";
import { deployErrorBody, setProjectTarget } from "@/lib/website-builder/deploy-server";
import type { SetDeployTargetInput } from "@/lib/website-builder/deploy-types";

export const dynamic = "force-dynamic";

/** Body: SetDeployTargetInput { kind, connectionId | null }. Response 200: { targets }. */
export async function PUT(req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const body = await readReviewBody(req);
    const targets = await setProjectTarget(ctx, params.id, body as unknown as SetDeployTargetInput);
    return NextResponse.json({ targets });
  } catch (e) {
    const b = deployErrorBody(e);
    if (b) return NextResponse.json(b.body, { status: b.status });
    return serverError(e);
  }
}
