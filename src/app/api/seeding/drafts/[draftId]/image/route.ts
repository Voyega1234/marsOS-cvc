import { NextResponse } from "next/server";
import { isCtx, requireSd, serverError } from "@/lib/seeding/server";
import { drawDraftImage, removeDraftImage, setDraftCover, uploadDraftImage } from "@/lib/seeding/lemon8";
import { readBody } from "@/lib/seeding/util";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Draws one picture with the AI. Body { index?, idea?, text?, withText? } */
export async function POST(req: Request, { params }: { params: { draftId: string } }) {
  const ctx = await requireSd();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json(await drawDraftImage(ctx, params.draftId, await readBody(req)));
  } catch (e) {
    return serverError(e);
  }
}

/** The team's own picture. Body { image: "data:image/jpeg;base64,…", cover?: boolean } */
export async function PUT(req: Request, { params }: { params: { draftId: string } }) {
  const ctx = await requireSd();
  if (!isCtx(ctx)) return ctx;
  try {
    const body = await readBody(req);
    return NextResponse.json({ draft: await uploadDraftImage(ctx.orgId, params.draftId, body.image, body.cover === true) });
  } catch (e) {
    return serverError(e);
  }
}

/** Makes one picture the cover. Body { imageId } */
export async function PATCH(req: Request, { params }: { params: { draftId: string } }) {
  const ctx = await requireSd();
  if (!isCtx(ctx)) return ctx;
  try {
    const body = await readBody(req);
    return NextResponse.json({ draft: await setDraftCover(ctx.orgId, params.draftId, typeof body.imageId === "string" ? body.imageId : "") });
  } catch (e) {
    return serverError(e);
  }
}

/** Removes one picture: /image?imageId=… */
export async function DELETE(req: Request, { params }: { params: { draftId: string } }) {
  const ctx = await requireSd();
  if (!isCtx(ctx)) return ctx;
  try {
    const imageId = new URL(req.url).searchParams.get("imageId") ?? "";
    return NextResponse.json({ draft: await removeDraftImage(ctx.orgId, params.draftId, imageId) });
  } catch (e) {
    return serverError(e);
  }
}
