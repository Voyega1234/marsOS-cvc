import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { listApprovals, readReviewBody, submitApproval } from "@/lib/website-builder/reviews-server";
import type { SubmitApprovalInput } from "@/lib/website-builder/reviews-types";

export const dynamic = "force-dynamic";

/** Response: { approvals: ApprovalDto[] } newest first (APPROVED, CHANGES_REQUESTED and UNLOCKED rows). */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json({ approvals: await listApprovals(ctx.orgId, params.id) });
  } catch (e) {
    return serverError(e);
  }
}

/**
 * Records a decision on the client's behalf.
 * Body: { previewId, decision: "APPROVED" | "CHANGES_REQUESTED", approverName, approverEmail?, note?, snapshotHash }.
 * Response 201: { approval: ApprovalDto, locked: boolean }.
 */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const body = await readReviewBody(req);
    const previewId = typeof body.previewId === "string" ? body.previewId : "";
    const result = await submitApproval(
      { kind: "staff", orgId: ctx.orgId, userId: ctx.userId, userName: ctx.userName, previewId, projectId: params.id },
      body as unknown as SubmitApprovalInput,
      { userAgent: req.headers.get("user-agent") },
    );
    return NextResponse.json(result, { status: 201 });
  } catch (e) {
    return serverError(e);
  }
}
