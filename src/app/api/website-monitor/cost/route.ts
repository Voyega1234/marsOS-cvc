import { NextResponse } from "next/server";
import { isCtx, requireWm, serverError } from "@/lib/website-monitor/server";
import { loadCostSummary } from "@/lib/website-monitor/cost-record";

export const dynamic = "force-dynamic";

/** Running cost of the module per website. ADMIN only. ?days=30 (1 to 365). */
export async function GET(req: Request) {
  const ctx = await requireWm();
  if (!isCtx(ctx)) return ctx;
  if (ctx.role !== "ADMIN") return NextResponse.json({ error: "เฉพาะผู้ดูแลระบบ (ADMIN)" }, { status: 403 });
  try {
    const raw = Number.parseInt(new URL(req.url).searchParams.get("days") ?? "", 10);
    const days = Number.isFinite(raw) ? Math.min(365, Math.max(1, raw)) : 30;
    return NextResponse.json(await loadCostSummary(ctx.orgId, days));
  } catch (e) {
    return serverError(e);
  }
}
