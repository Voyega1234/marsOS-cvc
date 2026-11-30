import { NextResponse } from "next/server";
import { isCtx, requireWm, serverError } from "@/lib/website-monitor/server";
import { listIncidents } from "@/lib/website-monitor/queries";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const ctx = await requireWm();
  if (!isCtx(ctx)) return ctx;
  try {
    const sp = new URL(req.url).searchParams;
    return NextResponse.json(
      await listIncidents(ctx.orgId, {
        status: sp.get("status"),
        monitorId: sp.get("monitorId"),
        q: sp.get("q"),
        from: sp.get("from"),
        to: sp.get("to"),
      }),
    );
  } catch (e) {
    return serverError(e);
  }
}
