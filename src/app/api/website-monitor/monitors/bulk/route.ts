import { NextResponse } from "next/server";
import { isCtx, readBody, requireWm, serverError } from "@/lib/website-monitor/server";
import { bulkAction } from "@/lib/website-monitor/queries";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const ctx = await requireWm();
  if (!isCtx(ctx)) return ctx;
  try {
    const body = await readBody(req);
    const affected = await bulkAction(ctx.orgId, body);
    return NextResponse.json({ ok: true, affected });
  } catch (e) {
    return serverError(e);
  }
}
