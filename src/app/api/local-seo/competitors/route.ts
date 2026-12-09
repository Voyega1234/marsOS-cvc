import { NextResponse } from "next/server";
import { isCtx, requireLs, serverError, strOrNull } from "@/lib/local-seo/server";
import { LsError } from "@/lib/local-seo/util";
import { loadCompetitors } from "@/lib/local-seo/competitors";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const ctx = await requireLs();
  if (!isCtx(ctx)) return ctx;
  try {
    const q = new URL(req.url).searchParams;
    const locationId = strOrNull(q.get("locationId"), 100);
    if (!locationId) throw new LsError("ต้องระบุร้าน", 400);
    return NextResponse.json(await loadCompetitors(ctx.orgId, locationId, strOrNull(q.get("scanId"), 100), strOrNull(q.get("keywordId"), 100)));
  } catch (e) {
    return serverError(e);
  }
}
