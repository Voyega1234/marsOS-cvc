import { NextResponse } from "next/server";
import { isCtx, requireLs, serverError } from "@/lib/local-seo/server";
import { loadScanDetail } from "@/lib/local-seo/queries";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: { id: string } }) {
  const ctx = await requireLs();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json(await loadScanDetail(ctx.orgId, params.id));
  } catch (e) {
    return serverError(e);
  }
}
