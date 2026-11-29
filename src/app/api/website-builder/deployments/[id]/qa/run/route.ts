import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { runStructuralQa } from "@/lib/website-builder/qa-server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Empty body. Runs the structural check now. Response: { qa }. Replaces the earlier report and clears the approval. */
export async function POST(_req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json(await runStructuralQa(ctx, params.id));
  } catch (e) {
    return serverError(e);
  }
}
