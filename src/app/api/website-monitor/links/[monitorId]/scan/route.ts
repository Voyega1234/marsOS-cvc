import { NextResponse } from "next/server";
import { isCtx, requireWm } from "@/lib/website-monitor/server";
import { startManualScan } from "@/lib/website-monitor/links/queries";
import { advanceScans } from "@/lib/website-monitor/links/runner";
import { linksError } from "@/lib/website-monitor/links/route-helpers";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Params = { params: { monitorId: string } };

export async function POST(_req: Request, { params }: Params) {
  const ctx = await requireWm();
  if (!isCtx(ctx)) return ctx;
  try {
    const scan = await startManualScan(ctx.orgId, params.monitorId);
    // Not awaited: the answer returns now; the cron (or this call, while it lives) does the crawling.
    void advanceScans({ loop: process.env.NODE_ENV !== "production" });
    return NextResponse.json({ scan });
  } catch (e) {
    return linksError(e);
  }
}
