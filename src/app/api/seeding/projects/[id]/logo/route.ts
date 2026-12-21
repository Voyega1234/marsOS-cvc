import { NextResponse } from "next/server";
import { isCtx, requireSd, serverError } from "@/lib/seeding/server";
import { saveLogo } from "@/lib/seeding/logo";
import { readBody } from "@/lib/seeding/util";

export const dynamic = "force-dynamic";

/** Body { image: "data:image/png;base64,…" } */
export async function POST(req: Request, { params }: { params: { id: string } }) {
  const ctx = await requireSd();
  if (!isCtx(ctx)) return ctx;
  try {
    const body = await readBody(req);
    return NextResponse.json(await saveLogo(ctx.orgId, params.id, body.image ?? ""));
  } catch (e) {
    return serverError(e);
  }
}

export async function DELETE(_req: Request, { params }: { params: { id: string } }) {
  const ctx = await requireSd();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json(await saveLogo(ctx.orgId, params.id, null));
  } catch (e) {
    return serverError(e);
  }
}
