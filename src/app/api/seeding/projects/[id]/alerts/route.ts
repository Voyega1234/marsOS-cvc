import { NextResponse } from "next/server";
import { isCtx, readBody, requireSd } from "@/lib/seeding/server";
import { alertsServerError } from "@/lib/seeding/alerts/server";
import { loadAlertsPage, addAlerts } from "@/lib/seeding/alerts/store";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: { id: string } }) {
  const ctx = await requireSd();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json(await loadAlertsPage(ctx.orgId, params.id));
  } catch (e) {
    return alertsServerError(e);
  }
}

/** Adds terms; the ones that cannot be added come back with a reason. */
export async function POST(req: Request, { params }: { params: { id: string } }) {
  const ctx = await requireSd();
  if (!isCtx(ctx)) return ctx;
  try {
    const body = await readBody(req);
    return NextResponse.json(await addAlerts(ctx, params.id, body));
  } catch (e) {
    return alertsServerError(e);
  }
}
