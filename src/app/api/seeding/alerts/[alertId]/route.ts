import { NextResponse } from "next/server";
import { isCtx, readBody, requireSd } from "@/lib/seeding/server";
import { alertsServerError } from "@/lib/seeding/alerts/server";
import { deleteAlert, updateAlert } from "@/lib/seeding/alerts/store";

export const dynamic = "force-dynamic";

export async function PATCH(req: Request, { params }: { params: { alertId: string } }) {
  const ctx = await requireSd();
  if (!isCtx(ctx)) return ctx;
  try {
    const body = await readBody(req);
    await updateAlert(ctx, params.alertId, body);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return alertsServerError(e);
  }
}

/** Deletes the term and the pages it found. */
export async function DELETE(_req: Request, { params }: { params: { alertId: string } }) {
  const ctx = await requireSd();
  if (!isCtx(ctx)) return ctx;
  try {
    await deleteAlert(ctx.orgId, params.alertId);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return alertsServerError(e);
  }
}
