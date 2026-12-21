import { NextResponse } from "next/server";
import { isCtx, readBody, requireSd, serverError } from "@/lib/seeding/server";
import { updatePosts } from "@/lib/seeding/projects";

export const dynamic = "force-dynamic";

export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const ctx = await requireSd();
  if (!isCtx(ctx)) return ctx;
  try {
    const body = await readBody(req);
    return NextResponse.json(await updatePosts(ctx, params.id, body));
  } catch (e) {
    return serverError(e);
  }
}
