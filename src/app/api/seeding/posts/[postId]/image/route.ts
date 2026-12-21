import { NextResponse } from "next/server";
import { isCtx, requireSd, serverError } from "@/lib/seeding/server";
import { drawImage, removeImage, uploadImage } from "@/lib/seeding/image";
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

/** The team's own picture. Body { image: "data:image/jpeg;base64,…" } */
export async function PUT(req: Request, { params }: { params: { postId: string } }) {
  const ctx = await requireSd();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json(await uploadImage(ctx.orgId, params.postId, (await readBody(req)).image));
  } catch (e) {
    return serverError(e);
  }
}

/** Takes the picture off the post: the reply goes out without one. */
export async function DELETE(_req: Request, { params }: { params: { postId: string } }) {
  const ctx = await requireSd();
  if (!isCtx(ctx)) return ctx;
  try {
    await removeImage(ctx.orgId, params.postId);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return serverError(e);
  }
}
