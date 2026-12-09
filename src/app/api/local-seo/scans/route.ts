import { NextResponse } from "next/server";
import { isCtx, LsError, readBody, requireLs, serverError, str } from "@/lib/local-seo/server";
import { createScan } from "@/lib/local-seo/runner";

export const dynamic = "force-dynamic";

/** Starts a scan (nothing is paid here; the first /step call does that). */
export async function POST(req: Request) {
  const ctx = await requireLs();
  if (!isCtx(ctx)) return ctx;
  try {
    const body = await readBody(req);
    const locationId = str(body.locationId, 100);
    if (!locationId) throw new LsError("ไม่พบร้านนี้", 400, "bad_location");
    const mode = body.mode === "live" ? "live" : "queue";
    const scan = await createScan({ orgId: ctx.orgId, userId: ctx.userId, locationId, mode, trigger: "manual" });
    return NextResponse.json({ scanId: scan.id });
  } catch (e) {
    return serverError(e);
  }
}
