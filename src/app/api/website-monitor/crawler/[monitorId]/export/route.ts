import { NextResponse } from "next/server";
import { isCtx, requireWm } from "@/lib/website-monitor/server";
import { buildCrawlerExport } from "@/lib/website-monitor/links/crawler-queries";
import { parseCrawlerParams } from "@/lib/website-monitor/links/crawler-model";
import { linksError } from "@/lib/website-monitor/links/route-helpers";

export const dynamic = "force-dynamic";

type Params = { params: { monitorId: string } };

export async function GET(req: Request, { params }: Params) {
  const ctx = await requireWm();
  if (!isCtx(ctx)) return ctx;
  try {
    const q = new URL(req.url).searchParams;
    const p = parseCrawlerParams({ tab: q.get("tab"), filter: q.get("filter"), q: q.get("q") });
    const file = await buildCrawlerExport(ctx.orgId, params.monitorId, p);
    return new NextResponse(file.body, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${file.filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    return linksError(e);
  }
}
