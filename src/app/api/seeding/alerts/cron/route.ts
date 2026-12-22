import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { runAlertsCron } from "@/lib/seeding/alerts/cron";

export const dynamic = "force-dynamic";
// A tick starts no new check after 170 s (ALERT_START_BUDGET_MS); the last ones are given the rest of the time to finish.
export const maxDuration = 300;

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
    return NextResponse.json(await runAlertsCron());
  } catch (e) {
    console.error("[seeding-alerts cron]", e instanceof Error ? e.message : e);
    return NextResponse.json({ error: "Cron failed" }, { status: 500 });
  }
}
