import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { readReviewBody } from "@/lib/website-builder/reviews-server";
import { createHandover, listHandovers } from "@/lib/website-builder/handover-server";
import type { CreateHandoverInput } from "@/lib/website-builder/deploy-types";

export const dynamic = "force-dynamic";

/** Response: { handovers: HandoverDto[] } (the project's handovers, newest first). */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json({ handovers: await listHandovers(ctx.orgId, { projectId: params.id }) });
  } catch (e) {
    return serverError(e);
  }
}

/** Body: { deploymentId, notes? }. Response 201: { handover }. */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const body = await readReviewBody(req);
    const handover = await createHandover(ctx, params.id, body as unknown as CreateHandoverInput);
    return NextResponse.json({ handover }, { status: 201 });
  } catch (e) {
    return serverError(e);
  }
}
