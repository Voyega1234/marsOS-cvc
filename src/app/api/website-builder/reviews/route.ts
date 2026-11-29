import { NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { listReviewOverview } from "@/lib/website-builder/reviews-server";

export const dynamic = "force-dynamic";

/** Response: { reviews: ReviewOverviewRow[] } for the "Client Reviews" screen (newest activity first, at most 200). */
export async function GET() {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json({ reviews: await listReviewOverview(ctx.orgId) });
  } catch (e) {
    return serverError(e);
  }
}
