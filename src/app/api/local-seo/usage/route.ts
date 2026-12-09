import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireLs, serverError } from "@/lib/local-seo/server";
import { loadUsageResponse } from "@/lib/local-seo/queries";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const ctx = await requireLs();
  if (!isCtx(ctx)) return ctx;
  try {
    const asked = Number(req.nextUrl.searchParams.get("days"));
    const days = asked === 7 || asked === 90 ? asked : 30;
    return NextResponse.json(await loadUsageResponse(ctx.orgId, days));
  } catch (e) {
    return serverError(e);
  }
}
