import { NextResponse } from "next/server";
import { isCtx, requireSd, serverError } from "@/lib/seeding/server";
import { runSearch } from "@/lib/seeding/runner";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(_req: Request, { params }: { params: { id: string } }) {
  const ctx = await requireSd();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json(await runSearch(ctx, params.id));
  } catch (e) {
    return serverError(e);
  }
}
