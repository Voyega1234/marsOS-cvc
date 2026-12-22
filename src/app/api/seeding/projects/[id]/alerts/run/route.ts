import { NextResponse } from "next/server";
import { isCtx, readBody, requireSd, str } from "@/lib/seeding/server";
import { alertsServerError } from "@/lib/seeding/alerts/server";
import { runProjectAlerts } from "@/lib/seeding/alerts/runner";
import { MAX_ALERTS_PER_PROJECT } from "@/lib/seeding/alerts/types";

export const dynamic = "force-dynamic";
// Up to 20 terms, 10 at a time; a news search that resolves its links can take over a minute.
export const maxDuration = 300;

/**
 * Checks terms of the project now.
 *   { }                  scan every active term (paid search, plus the Google Alerts feed of a term that has one)
 *   { alertId }          scan one term
 *   { alertIds: [...] }  scan these terms: the first scan of terms that were just added
 *   { mode: "feeds" }    with any of the above: read the Google Alerts feeds only, free, no search
 */
export async function POST(req: Request, { params }: { params: { id: string } }) {
  const ctx = await requireSd();
  if (!isCtx(ctx)) return ctx;
  try {
    const body = await readBody(req);
    const alertId = str(body.alertId, 100) || undefined;
    const alertIds = Array.isArray(body.alertIds)
      ? body.alertIds.map((v) => str(v, 100)).filter(Boolean).slice(0, MAX_ALERTS_PER_PROJECT)
      : undefined;
    const mode = body.mode === "feeds" ? "scheduled" : "scan";
    return NextResponse.json(await runProjectAlerts(ctx, params.id, { alertId, alertIds, mode }));
  } catch (e) {
    return alertsServerError(e);
  }
}
