import { NextResponse } from "next/server";
import { isCtx, readBody, requireLs, serverError } from "@/lib/local-seo/server";
import { createLocation, loadLocations } from "@/lib/local-seo/queries";

export const dynamic = "force-dynamic";

export async function GET() {
  const ctx = await requireLs();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json(await loadLocations(ctx.orgId));
  } catch (e) {
    return serverError(e);
  }
}

export async function POST(req: Request) {
  const ctx = await requireLs();
  if (!isCtx(ctx)) return ctx;
  try {
    const body = await readBody(req);
    return NextResponse.json({ location: await createLocation(ctx, body) });
  } catch (e) {
    return serverError(e);
  }
}
