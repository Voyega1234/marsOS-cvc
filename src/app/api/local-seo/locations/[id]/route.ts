import { NextResponse } from "next/server";
import { isCtx, readBody, requireLs, serverError } from "@/lib/local-seo/server";
import { archiveLocation, loadLocationDetail, updateLocation } from "@/lib/local-seo/queries";

export const dynamic = "force-dynamic";

type Params = { params: { id: string } };

export async function GET(_req: Request, { params }: Params) {
  const ctx = await requireLs();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json(await loadLocationDetail(ctx.orgId, params.id));
  } catch (e) {
    return serverError(e);
  }
}

export async function PATCH(req: Request, { params }: Params) {
  const ctx = await requireLs();
  if (!isCtx(ctx)) return ctx;
  try {
    const body = await readBody(req);
    return NextResponse.json({ location: await updateLocation(ctx, params.id, body) });
  } catch (e) {
    return serverError(e);
  }
}

export async function DELETE(_req: Request, { params }: Params) {
  const ctx = await requireLs();
  if (!isCtx(ctx)) return ctx;
  try {
    await archiveLocation(ctx.orgId, params.id);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return serverError(e);
  }
}
