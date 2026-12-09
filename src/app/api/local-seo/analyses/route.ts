import { NextResponse } from "next/server";
import { isCtx, readBody, requireLs, serverError, str, strOrNull } from "@/lib/local-seo/server";
import { LsError } from "@/lib/local-seo/util";
import { loadAnalyses, runAnalysis } from "@/lib/local-seo/analysis";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: Request) {
  const ctx = await requireLs();
  if (!isCtx(ctx)) return ctx;
  try {
    const locationId = str(new URL(req.url).searchParams.get("locationId"), 100);
    if (!locationId) throw new LsError("ต้องระบุร้าน", 400);
    return NextResponse.json(await loadAnalyses(ctx.orgId, locationId));
  } catch (e) {
    return serverError(e);
  }
}

export async function POST(req: Request) {
  const ctx = await requireLs();
  if (!isCtx(ctx)) return ctx;
  try {
    const body = await readBody(req);
    const locationId = str(body.locationId, 100);
    const scanId = str(body.scanId, 100);
    if (!locationId || !scanId) throw new LsError("ต้องระบุร้านและผลสแกน", 400);
    const analysis = await runAnalysis(ctx, { locationId, scanId, keywordId: strOrNull(body.keywordId, 100) });
    return NextResponse.json({ analysis });
  } catch (e) {
    return serverError(e);
  }
}
