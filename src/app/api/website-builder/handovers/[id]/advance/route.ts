import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { readReviewBody } from "@/lib/website-builder/reviews-server";
import { advanceHandover } from "@/lib/website-builder/handover-server";
import type { AdvanceHandoverInput } from "@/lib/website-builder/deploy-types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Body (optional): { confirm?: "DISCONNECT" | "REVOKE" }. Response: { handover }. Runs steps until one needs a typed word, fails, or all are done. */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const body = await readReviewBody(req, { allowEmpty: true });
    const handover = await advanceHandover(ctx, params.id, body as AdvanceHandoverInput);
    return NextResponse.json({ handover });
  } catch (e) {
    return serverError(e);
  }
}
