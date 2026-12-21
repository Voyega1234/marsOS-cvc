import { NextResponse } from "next/server";
import { isCtx, requireSd, serverError } from "@/lib/seeding/server";
import { loadPostDetail } from "@/lib/seeding/projects";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: { postId: string } }) {
  const ctx = await requireSd();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json(await loadPostDetail(ctx.orgId, params.postId));
  } catch (e) {
    return serverError(e);
  }
}
