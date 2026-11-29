import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { testConnection } from "@/lib/website-builder/connections-server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(_req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json({ connection: await testConnection(ctx.orgId, params.id) });
  } catch (e) {
    return serverError(e);
  }
}
