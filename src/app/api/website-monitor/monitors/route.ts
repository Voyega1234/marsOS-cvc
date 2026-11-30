import { NextResponse } from "next/server";
import { isCtx, readBody, requireWm, serverError } from "@/lib/website-monitor/server";
import { createMonitors, listMonitors } from "@/lib/website-monitor/queries";

export const dynamic = "force-dynamic";

export async function GET() {
  const ctx = await requireWm();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json(await listMonitors(ctx.orgId));
  } catch (e) {
    return serverError(e);
  }
}

export async function POST(req: Request) {
  const ctx = await requireWm();
  if (!isCtx(ctx)) return ctx;
  try {
    const body = await readBody(req);
    return NextResponse.json(await createMonitors(ctx.orgId, ctx.userId, body));
  } catch (e) {
    return serverError(e);
  }
}
