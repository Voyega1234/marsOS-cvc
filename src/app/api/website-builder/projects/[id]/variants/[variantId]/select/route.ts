import { NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { pageErrorBody } from "@/lib/website-builder/pages-server";
import { selectVariant } from "@/lib/website-builder/ai/routes-server";

export const dynamic = "force-dynamic";

/** No body. Applies the variant's library style and overrides to the project and makes it the active variant. */
export async function POST(_req: Request, { params }: { params: { id: string; variantId: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json(await selectVariant({ orgId: ctx.orgId, userId: ctx.userId }, params.id, params.variantId));
  } catch (e) {
    const p = pageErrorBody(e);
    return p ? NextResponse.json(p.body, { status: p.status }) : serverError(e);
  }
}
