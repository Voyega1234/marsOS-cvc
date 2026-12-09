import { NextResponse } from "next/server";
import { isCtx, readBody, requireLs, serverError, str } from "@/lib/local-seo/server";
import { LsError } from "@/lib/local-seo/util";
import { pollReviews } from "@/lib/local-seo/reviews";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: Request) {
  const ctx = await requireLs();
  if (!isCtx(ctx)) return ctx;
  try {
    const body = await readBody(req);
    const locationId = str(body.locationId, 100);
    if (!locationId) throw new LsError("ต้องระบุร้าน", 400);
    return NextResponse.json(await pollReviews(ctx, locationId, Array.isArray(body.placeIds) ? body.placeIds : []));
  } catch (e) {
    return serverError(e);
  }
}
