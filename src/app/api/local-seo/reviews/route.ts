import { NextResponse } from "next/server";
import { isCtx, readBody, requireLs, serverError, str } from "@/lib/local-seo/server";
import { LsError } from "@/lib/local-seo/util";
import { loadReviews, requestReviews } from "@/lib/local-seo/reviews";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: Request) {
  const ctx = await requireLs();
  if (!isCtx(ctx)) return ctx;
  try {
    const q = new URL(req.url).searchParams;
    const locationId = str(q.get("locationId"), 100);
    if (!locationId) throw new LsError("ต้องระบุร้าน", 400);
    const placeIds = (q.get("placeIds") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    return NextResponse.json(await loadReviews(ctx.orgId, locationId, placeIds));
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
    if (!locationId) throw new LsError("ต้องระบุร้าน", 400);
    return NextResponse.json(await requestReviews(ctx, locationId, Array.isArray(body.placeIds) ? body.placeIds : []));
  } catch (e) {
    return serverError(e);
  }
}
