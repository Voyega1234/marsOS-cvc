import { NextResponse } from "next/server";
import { isCtx, readBody, requireWm, serverError } from "@/lib/website-monitor/server";
import { getSlackStatus, saveSlack } from "@/lib/website-monitor/slack-channels";

export const dynamic = "force-dynamic";

/** The Slack bot of the organization: whether it is set up, the workspace, the default channel. The token is never returned. */
export async function GET() {
  const ctx = await requireWm();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json(await getSlackStatus(ctx.orgId));
  } catch (e) {
    return serverError(e);
  }
}

/** Body: { botToken?: string | null, defaultChannel?: { id, name } | null }. null removes. */
export async function PUT(req: Request) {
  const ctx = await requireWm();
  if (!isCtx(ctx)) return ctx;
  try {
    await saveSlack(ctx.orgId, ctx.userId, await readBody(req));
    return NextResponse.json(await getSlackStatus(ctx.orgId));
  } catch (e) {
    return serverError(e);
  }
}
