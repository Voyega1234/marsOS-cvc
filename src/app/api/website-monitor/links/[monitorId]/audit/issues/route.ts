import { NextResponse } from "next/server";
import { isCtx, requireWm } from "@/lib/website-monitor/server";
import { getAuditIssues } from "@/lib/website-monitor/links/audit-queries";
import { linksError } from "@/lib/website-monitor/links/route-helpers";

export const dynamic = "force-dynamic";

type Params = { params: { monitorId: string } };

export async function GET(req: Request, { params }: Params) {
  const ctx = await requireWm();
  if (!isCtx(ctx)) return ctx;
  try {
    const q = new URL(req.url).searchParams;
    const state = q.get("state") === "resolved" ? "resolved" : "open";
    return NextResponse.json(await getAuditIssues(ctx.orgId, params.monitorId, q.get("rule") ?? "", state, Number(q.get("page") ?? 1), q.get("scanId")));
  } catch (e) {
    return linksError(e);
  }
}
