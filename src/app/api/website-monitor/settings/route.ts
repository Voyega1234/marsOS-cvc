import { NextResponse } from "next/server";
import { isCtx, readBody, requireWm, serverError } from "@/lib/website-monitor/server";
import { getSettings, saveSettings } from "@/lib/website-monitor/queries";

export const dynamic = "force-dynamic";

export async function GET() {
  const ctx = await requireWm();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json({ settings: await getSettings(ctx.orgId) });
  } catch (e) {
    return serverError(e);
  }
}

export async function PUT(req: Request) {
  const ctx = await requireWm();
  if (!isCtx(ctx)) return ctx;
  try {
    await saveSettings(ctx.orgId, ctx.userId, await readBody(req));
    return NextResponse.json({ settings: await getSettings(ctx.orgId) });
  } catch (e) {
    return serverError(e);
  }
}
