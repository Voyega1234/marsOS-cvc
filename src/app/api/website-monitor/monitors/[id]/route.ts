import { NextResponse } from "next/server";
import { isCtx, readBody, requireWm, serverError } from "@/lib/website-monitor/server";
import { deleteMonitor, getMonitorDetail, updateMonitor } from "@/lib/website-monitor/queries";

export const dynamic = "force-dynamic";

type Params = { params: { id: string } };

export async function GET(_req: Request, { params }: Params) {
  const ctx = await requireWm();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json(await getMonitorDetail(ctx.orgId, params.id));
  } catch (e) {
    return serverError(e);
  }
}

export async function PATCH(req: Request, { params }: Params) {
  const ctx = await requireWm();
  if (!isCtx(ctx)) return ctx;
  try {
    const body = await readBody(req);
    return NextResponse.json({ monitor: await updateMonitor(ctx.orgId, params.id, body) });
  } catch (e) {
    return serverError(e);
  }
}

export async function DELETE(_req: Request, { params }: Params) {
  const ctx = await requireWm();
  if (!isCtx(ctx)) return ctx;
  try {
    await deleteMonitor(ctx.orgId, params.id);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return serverError(e);
  }
}
