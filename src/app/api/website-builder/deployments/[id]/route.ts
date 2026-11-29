import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { deployErrorBody, getDeployment } from "@/lib/website-builder/deploy-server";

export const dynamic = "force-dynamic";

/** Response: { deployment: DeploymentDto } or 404. */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const deployment = await getDeployment(ctx.orgId, params.id);
    if (!deployment) return NextResponse.json({ error: "ไม่พบงาน push นี้" }, { status: 404 });
    return NextResponse.json({ deployment });
  } catch (e) {
    const b = deployErrorBody(e);
    if (b) return NextResponse.json(b.body, { status: b.status });
    return serverError(e);
  }
}
