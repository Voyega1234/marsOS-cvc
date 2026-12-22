import { NextResponse } from "next/server";
import { isCtx, requireSd } from "@/lib/seeding/server";
import { alertsServerError } from "@/lib/seeding/alerts/server";
import { sendDigest } from "@/lib/seeding/alerts/runner";

export const dynamic = "force-dynamic";

/** Sends the pages that were found and not sent yet to the project's Slack channel. */
export async function POST(_req: Request, { params }: { params: { id: string } }) {
  const ctx = await requireSd();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json(await sendDigest(ctx.orgId, params.id, new Date()));
  } catch (e) {
    return alertsServerError(e);
  }
}
