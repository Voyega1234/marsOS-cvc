import { NextResponse } from "next/server";
import { isCtx, readBody, requireWm } from "@/lib/website-monitor/server";
import { getMonitorLinks, saveLinkConfig } from "@/lib/website-monitor/links/queries";
import { linksError } from "@/lib/website-monitor/links/route-helpers";

export const dynamic = "force-dynamic";

type Params = { params: { monitorId: string } };

export async function GET(req: Request, { params }: Params) {
  const ctx = await requireWm();
  if (!isCtx(ctx)) return ctx;
  try {
    const state = new URL(req.url).searchParams.get("state") === "fixed" ? "fixed" : "open";
    return NextResponse.json(await getMonitorLinks(ctx.orgId, params.monitorId, state));
  } catch (e) {
    return linksError(e);
  }
}

export async function PUT(req: Request, { params }: Params) {
  const ctx = await requireWm();
  if (!isCtx(ctx)) return ctx;
  try {
    const body = await readBody(req);
    return NextResponse.json({ config: await saveLinkConfig(ctx.orgId, ctx.userId, params.monitorId, body) });
  } catch (e) {
    return linksError(e);
  }
}
