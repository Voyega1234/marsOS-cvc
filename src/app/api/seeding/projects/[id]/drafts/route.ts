import { NextResponse } from "next/server";
import { isCtx, requireSd, serverError } from "@/lib/seeding/server";
import { generateDrafts, listDrafts } from "@/lib/seeding/lemon8";
import { readBody } from "@/lib/seeding/util";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** The Lemon8 posts of a project, newest first. */
export async function GET(_req: Request, { params }: { params: { id: string } }) {
  const ctx = await requireSd();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json({ drafts: await listDrafts(ctx.orgId, params.id) });
  } catch (e) {
    return serverError(e);
  }
}

/** Writes new Lemon8 posts for one pulled keyword. Body { searchId, mode: "count"|"percent", value, images } */
export async function POST(req: Request, { params }: { params: { id: string } }) {
  const ctx = await requireSd();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json(await generateDrafts(ctx, params.id, await readBody(req)));
  } catch (e) {
    return serverError(e);
  }
}
