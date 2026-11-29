import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { recordDesignView } from "@/lib/website-builder/design-library-server";

export const dynamic = "force-dynamic";

export async function POST(_req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    await recordDesignView(ctx.orgId, params.id);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return serverError(e);
  }
}
