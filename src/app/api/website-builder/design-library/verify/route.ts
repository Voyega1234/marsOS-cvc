import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { verifyDesigns } from "@/lib/website-builder/design-library-server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const source = req.nextUrl.searchParams.get("source") ?? "refero";
    if (source !== "refero" && source !== "manual") return NextResponse.json({ error: "source ต้องเป็น refero หรือ manual" }, { status: 400 });
    return NextResponse.json(await verifyDesigns(ctx.orgId, source));
  } catch (e) {
    return serverError(e);
  }
}
