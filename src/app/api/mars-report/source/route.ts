import { NextRequest, NextResponse } from "next/server";
import { COLLECTORS, readPeriod, reportCtx } from "@/lib/mars-report/server";
import { isSourceId } from "@/lib/mars-report/types";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** POST { source, targetId, period } → SourceResult: one data source of a report. No AI. */
export async function POST(req: NextRequest) {
  const auth = await reportCtx();
  if ("error" in auth) return auth.error;
  const body = await req.json().catch(() => null);
  const period = readPeriod(body?.period);
  const source: unknown = body?.source;
  if (!isSourceId(source) || typeof body?.targetId !== "string" || !body.targetId || !period) {
    return NextResponse.json({ error: "คำขอไม่ถูกต้อง" }, { status: 400 });
  }
  try {
    const result = await COLLECTORS[source].collect(auth.ctx, body.targetId, period);
    if (!result) return NextResponse.json({ error: "ไม่พบรายการนี้ในองค์กรของคุณ" }, { status: 404 });
    return NextResponse.json(result);
  } catch (e) {
    console.error(`[mars-report] ${source} failed:`, e);
    // The collectors throw Thai messages written for the reader; anything else (database, network) stays in the log.
    const message = e instanceof Error && /[ก-๙]/.test(e.message) ? e.message : "อ่านข้อมูลไม่สำเร็จ ลองใหม่อีกครั้ง";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
