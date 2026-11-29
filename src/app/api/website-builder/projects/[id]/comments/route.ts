import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { addStaffComment, listComments, readReviewBody } from "@/lib/website-builder/reviews-server";
import type { CommentStatusFilter, StaffCommentInput } from "@/lib/website-builder/reviews-types";

export const dynamic = "force-dynamic";

/** Query: ?status=OPEN|RESOLVED|ALL (default ALL). Response: { comments: CommentDto[] } oldest first. */
export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const status = (req.nextUrl.searchParams.get("status") || "ALL").toUpperCase();
    return NextResponse.json({ comments: await listComments(ctx.orgId, params.id, status as CommentStatusFilter) });
  } catch (e) {
    return serverError(e);
  }
}

/** Body: { body, pageId?, componentId?, parentId?, previewId?, onBehalfOf? }. Response 201: { comment: CommentDto }. */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const body = await readReviewBody(req);
    const comment = await addStaffComment(ctx.orgId, { userId: ctx.userId, userName: ctx.userName }, params.id, body as unknown as StaffCommentInput);
    return NextResponse.json({ comment }, { status: 201 });
  } catch (e) {
    return serverError(e);
  }
}
