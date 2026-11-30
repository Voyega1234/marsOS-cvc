import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { runDueChecks } from "@/lib/website-monitor/runner";

export const dynamic = "force-dynamic";
// The run only starts a check that can finish within its first 40 s, so it ends inside this limit.
export const maxDuration = 60;

function tokenMatches(header: string, secret: string): boolean {
  const expected = Buffer.from(`Bearer ${secret}`);
  const got = Buffer.from(header);
  if (got.length !== expected.length) return false;
  return timingSafeEqual(got, expected);
}

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "Cron is not configured" }, { status: 503 });
  if (!tokenMatches(req.headers.get("authorization") || "", secret)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    return NextResponse.json(await runDueChecks());
  } catch (e) {
    console.error("[website-monitor cron]", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "Cron failed" }, { status: 500 });
  }
}
