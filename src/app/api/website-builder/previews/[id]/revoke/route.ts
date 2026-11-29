import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { revokePreview } from "@/lib/website-builder/reviews-server";

export const dynamic = "force-dynamic";

/** No body. Response: { preview: PreviewDto } with state REVOKED. */
export async function POST(_req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json({ preview: await revokePreview(ctx.orgId, params.id) });
  } catch (e) {
    return serverError(e);
  }
}
