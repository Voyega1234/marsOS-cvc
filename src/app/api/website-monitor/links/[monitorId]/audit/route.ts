import { NextResponse } from "next/server";
import { isCtx, requireWm } from "@/lib/website-monitor/server";
import { getAuditReport } from "@/lib/website-monitor/links/audit-queries";
import { linksError } from "@/lib/website-monitor/links/route-helpers";

export const dynamic = "force-dynamic";

type Params = { params: { monitorId: string } };

export async function GET(req: Request, { params }: Params) {
  const ctx = await requireWm();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json(await getAuditReport(ctx.orgId, params.monitorId, new URL(req.url).searchParams.get("scanId")));
  } catch (e) {
    return linksError(e);
  }
}
