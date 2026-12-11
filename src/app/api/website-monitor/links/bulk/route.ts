import { NextResponse } from "next/server";
import { isCtx, readBody, requireWm } from "@/lib/website-monitor/server";
import { bulkLinkConfig } from "@/lib/website-monitor/links/queries";
import { linksError } from "@/lib/website-monitor/links/route-helpers";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const ctx = await requireWm();
  if (!isCtx(ctx)) return ctx;
  try {
    const body = await readBody(req);
    return NextResponse.json(await bulkLinkConfig(ctx.orgId, ctx.userId, body));
  } catch (e) {
    return linksError(e);
  }
}
