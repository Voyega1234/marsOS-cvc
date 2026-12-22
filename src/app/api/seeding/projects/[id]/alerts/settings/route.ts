import { NextResponse } from "next/server";
import { isCtx, readBody, requireSd } from "@/lib/seeding/server";
import { alertsServerError } from "@/lib/seeding/alerts/server";
import { saveAlertSettings } from "@/lib/seeding/alerts/store";

export const dynamic = "force-dynamic";

export async function PUT(req: Request, { params }: { params: { id: string } }) {
  const ctx = await requireSd();
  if (!isCtx(ctx)) return ctx;
  try {
    const body = await readBody(req);
    return NextResponse.json(await saveAlertSettings(ctx, params.id, body));
  } catch (e) {
    return alertsServerError(e);
  }
}
