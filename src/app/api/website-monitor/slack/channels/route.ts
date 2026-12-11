import { NextResponse } from "next/server";
import { isCtx, requireWm, serverError } from "@/lib/website-monitor/server";
import { listWorkspaceChannels } from "@/lib/website-monitor/slack-channels";

export const dynamic = "force-dynamic";

/** The channels of the workspace the saved bot token belongs to. Cached for 60 s per organization; ?refresh=1 skips the cache. */
export async function GET(req: Request) {
  const ctx = await requireWm();
  if (!isCtx(ctx)) return ctx;
  try {
    const refresh = new URL(req.url).searchParams.get("refresh") === "1";
    const r = await listWorkspaceChannels(ctx.orgId, refresh);
    if (!r.ok) return NextResponse.json({ error: r.error, noToken: r.noToken }, { status: r.noToken ? 400 : 502 });
    return NextResponse.json({ channels: r.channels, truncated: r.truncated });
  } catch (e) {
    return serverError(e);
  }
}
