import { NextResponse } from "next/server";
import { isCtx, requireWm } from "@/lib/website-monitor/server";
import { buildAuditExport, isAuditExportType } from "@/lib/website-monitor/links/audit-queries";
import { linksError } from "@/lib/website-monitor/links/route-helpers";

export const dynamic = "force-dynamic";

type Params = { params: { monitorId: string } };

export async function GET(req: Request, { params }: Params) {
  const ctx = await requireWm();
  if (!isCtx(ctx)) return ctx;
  try {
    const q = new URL(req.url).searchParams;
    const type = q.get("type");
    if (!isAuditExportType(type)) return NextResponse.json({ error: "ไม่รู้จักประเภทไฟล์ที่ขอ" }, { status: 400 });
    const file = await buildAuditExport(ctx.orgId, params.monitorId, type, q.get("scanId"));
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
