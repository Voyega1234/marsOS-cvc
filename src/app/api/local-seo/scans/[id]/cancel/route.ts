import { NextResponse } from "next/server";
import { isCtx, requireLs, serverError } from "@/lib/local-seo/server";
import { cancelScan } from "@/lib/local-seo/runner";

export const dynamic = "force-dynamic";

export async function POST(_req: Request, { params }: { params: { id: string } }) {
  const ctx = await requireLs();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json(await cancelScan(params.id, ctx.orgId));
  } catch (e) {
    return serverError(e);
  }
}
