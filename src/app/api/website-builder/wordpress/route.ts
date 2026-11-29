import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { createConnection, listConnections } from "@/lib/website-builder/connections-server";
import { isLocalDevWpAllowed } from "@/lib/website-builder/net";
import { readConnectionInput } from "@/lib/website-builder/validate";

export const dynamic = "force-dynamic";

export async function GET() {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json({ connections: await listConnections(ctx.orgId) });
  } catch (e) {
    return serverError(e);
  }
}

export async function POST(req: NextRequest) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const input = readConnectionInput(await req.json().catch(() => null), "create", { allowLocalHttp: isLocalDevWpAllowed() });
    if (!input.ok) return NextResponse.json({ error: input.error }, { status: 400 });
    const connection = await createConnection(ctx.orgId, ctx.userId, input.value);
    return NextResponse.json({ connection }, { status: 201 });
  } catch (e) {
    return serverError(e);
  }
}
