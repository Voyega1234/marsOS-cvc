import { NextResponse } from "next/server";
import { isCtx, requireSd, serverError } from "@/lib/seeding/server";
import { deleteDraft, updateDraft } from "@/lib/seeding/lemon8";
import { readBody } from "@/lib/seeding/util";

export const dynamic = "force-dynamic";

/** Body: any of { title, body, hashtags, selected, workStatus, assignee, note } */
export async function PATCH(req: Request, { params }: { params: { draftId: string } }) {
  const ctx = await requireSd();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json({ draft: await updateDraft(ctx.orgId, params.draftId, await readBody(req)) });
  } catch (e) {
    return serverError(e);
  }
}

export async function DELETE(_req: Request, { params }: { params: { draftId: string } }) {
  const ctx = await requireSd();
  if (!isCtx(ctx)) return ctx;
  try {
    await deleteDraft(ctx.orgId, params.draftId);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return serverError(e);
  }
}
