import { NextResponse } from "next/server";
import { isCtx, requireWm, serverError } from "@/lib/website-monitor/server";
import { exportChecksCsv } from "@/lib/website-monitor/queries";

export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: { id: string } }) {
  const ctx = await requireWm();
  if (!isCtx(ctx)) return ctx;
  try {
    const { filename, csv } = await exportChecksCsv(ctx.orgId, params.id, new URL(req.url).searchParams.get("days"));
    return new NextResponse(csv, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    return serverError(e);
  }
}
