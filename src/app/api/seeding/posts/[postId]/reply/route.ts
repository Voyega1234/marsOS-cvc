import { NextResponse } from "next/server";
import { isCtx, requireSd, serverError } from "@/lib/seeding/server";
import { writeReply } from "@/lib/seeding/reply";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(_req: Request, { params }: { params: { postId: string } }) {
  const ctx = await requireSd();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json(await writeReply(ctx, params.postId));
  } catch (e) {
    return serverError(e);
  }
}
