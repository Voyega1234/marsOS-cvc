import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { createPreview, listPreviews, readReviewBody } from "@/lib/website-builder/reviews-server";
import type { CreatePreviewInput } from "@/lib/website-builder/reviews-types";

export const dynamic = "force-dynamic";

/** Response: { previews: PreviewDto[] } (newest first, tokens are never included). */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json({ previews: await listPreviews(ctx.orgId, params.id) });
  } catch (e) {
    return serverError(e);
  }
}

/** Body (all optional): { label, expiresInDays (1-90, default 14), allowComments (default true), replaceEarlier (default true) }. Response 201: { preview, token, path }. */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const body = await readReviewBody(req, { allowEmpty: true });
    const out = await createPreview(ctx.orgId, ctx.userId, params.id, body as CreatePreviewInput);
    return NextResponse.json(out, { status: 201 });
  } catch (e) {
    return serverError(e);
  }
}
