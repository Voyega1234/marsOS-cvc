import { NextResponse } from "next/server";
import { isCtx, readBody, requireWm, serverError } from "@/lib/website-monitor/server";
import { createMaintenance, listMaintenance } from "@/lib/website-monitor/queries";

export const dynamic = "force-dynamic";

export async function GET() {
  const ctx = await requireWm();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json({ windows: await listMaintenance(ctx.orgId) });
  } catch (e) {
    return serverError(e);
  }
}

export async function POST(req: Request) {
  const ctx = await requireWm();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json({ window: await createMaintenance(ctx.orgId, ctx.userId, await readBody(req)) });
  } catch (e) {
    return serverError(e);
  }
}
