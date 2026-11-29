import { NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { getOverview } from "@/lib/website-builder/overview-server";

export const dynamic = "force-dynamic";

export async function GET() {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json({ overview: await getOverview(ctx.orgId) });
  } catch (e) {
    return serverError(e);
  }
}
