import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { getHandover } from "@/lib/website-builder/handover-server";

export const dynamic = "force-dynamic";

/** Response: { handover: HandoverDto }. */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json({ handover: await getHandover(ctx.orgId, params.id) });
  } catch (e) {
    return serverError(e);
  }
}
