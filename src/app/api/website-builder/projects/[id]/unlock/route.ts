import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { readReviewBody, unlockProject } from "@/lib/website-builder/reviews-server";
import type { UnlockInput } from "@/lib/website-builder/reviews-types";

export const dynamic = "force-dynamic";

/** Body: { confirm (the exact project name), reason }. Admin or the project's creator only. Response: { approval: ApprovalDto } (decision UNLOCKED). */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const body = await readReviewBody(req);
    const approval = await unlockProject(ctx.orgId, { userId: ctx.userId, userName: ctx.userName, isAdmin: ctx.isAdmin }, params.id, body as unknown as UnlockInput);
    return NextResponse.json({ approval });
  } catch (e) {
    return serverError(e);
  }
}
