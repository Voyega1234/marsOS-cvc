import { NextResponse } from "next/server";
import { isCtx, requireWm } from "@/lib/website-monitor/server";
import { auditNotifyPreview, sendAuditReportNow } from "@/lib/website-monitor/links/audit-notify";
import { linksError } from "@/lib/website-monitor/links/route-helpers";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Params = { params: { monitorId: string } };

/** Where the report would go, without sending anything. */
export async function GET(_req: Request, { params }: Params) {
  const ctx = await requireWm();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json(await auditNotifyPreview(ctx.orgId, params.monitorId));
  } catch (e) {
    return linksError(e);
  }
}

/** Sends the latest Site Audit report of the site to Slack now. */
export async function POST(_req: Request, { params }: Params) {
  const ctx = await requireWm();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json(await sendAuditReportNow(ctx.orgId, params.monitorId));
  } catch (e) {
    return linksError(e);
  }
}
