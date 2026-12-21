import { NextResponse } from "next/server";
import { isCtx, requireSd, serverError } from "@/lib/seeding/server";
import { readComments } from "@/lib/seeding/comments";
import { readBody } from "@/lib/seeding/util";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Reads the comments of up to 10 posts of one platform. Paid for most platforms, so only a click calls it. */
export async function POST(req: Request, { params }: { params: { id: string } }) {
  const ctx = await requireSd();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json(await readComments(ctx, params.id, await readBody(req)));
  } catch (e) {
    return serverError(e);
  }
}
