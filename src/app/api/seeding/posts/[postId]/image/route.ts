import { NextResponse } from "next/server";
import { isCtx, requireSd, serverError } from "@/lib/seeding/server";
import { drawImage } from "@/lib/seeding/image";
import { readBody } from "@/lib/seeding/util";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(req: Request, { params }: { params: { postId: string } }) {
  const ctx = await requireSd();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json(await drawImage(ctx, params.postId, await readBody(req)));
  } catch (e) {
    return serverError(e);
  }
}
