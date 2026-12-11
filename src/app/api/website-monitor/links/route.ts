import { NextResponse } from "next/server";
import { isCtx, requireWm } from "@/lib/website-monitor/server";
import { getLinksOverview } from "@/lib/website-monitor/links/queries";
import { linksError } from "@/lib/website-monitor/links/route-helpers";

export const dynamic = "force-dynamic";

export async function GET() {
  const ctx = await requireWm();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json(await getLinksOverview(ctx.orgId));
  } catch (e) {
    return linksError(e);
  }
}
