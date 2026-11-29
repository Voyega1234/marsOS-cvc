import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { readReviewBody, setCommentStatus } from "@/lib/website-builder/reviews-server";
import type { CommentStatus } from "@/lib/website-builder/reviews-types";

export const dynamic = "force-dynamic";

/** Body: { status: "RESOLVED" | "OPEN" }. Response: { comment: CommentDto }. */
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const body = await readReviewBody(req);
    const comment = await setCommentStatus(ctx.orgId, ctx.userId, params.id, body.status as CommentStatus);
    return NextResponse.json({ comment });
  } catch (e) {
    return serverError(e);
  }
}
