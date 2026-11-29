import { NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { listHandovers } from "@/lib/website-builder/handover-server";

export const dynamic = "force-dynamic";

/** Response: { handovers: HandoverDto[] } (the organization's handovers, newest first, at most 50). */
export async function GET() {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json({ handovers: await listHandovers(ctx.orgId) });
  } catch (e) {
    return serverError(e);
  }
}
