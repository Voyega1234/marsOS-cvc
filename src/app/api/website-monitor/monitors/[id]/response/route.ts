import { NextResponse } from "next/server";
import { isCtx, requireWm, serverError } from "@/lib/website-monitor/server";
import { getResponseSeries } from "@/lib/website-monitor/queries";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: { id: string } }) {
  const ctx = await requireWm();
  if (!isCtx(ctx)) return ctx;
  try {
    const sp = new URL(req.url).searchParams;
    return NextResponse.json(
      await getResponseSeries(ctx.orgId, params.id, { range: sp.get("range"), from: sp.get("from"), to: sp.get("to") }),
    );
  } catch (e) {
    return serverError(e);
  }
}
