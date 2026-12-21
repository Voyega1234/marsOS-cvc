import { NextResponse } from "next/server";
import { isCtx, readBody, requireSd, serverError } from "@/lib/seeding/server";
import { createSearches } from "@/lib/seeding/projects";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: { id: string } }) {
  const ctx = await requireSd();
  if (!isCtx(ctx)) return ctx;
  try {
    const body = await readBody(req);
    return NextResponse.json(await createSearches(ctx, params.id, body), { status: 201 });
  } catch (e) {
    return serverError(e);
  }
}
