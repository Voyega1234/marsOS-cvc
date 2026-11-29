import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { replacePassword, revokeConnection, updateConnection } from "@/lib/website-builder/connections-server";
import { readConnectionInput } from "@/lib/website-builder/validate";

export const dynamic = "force-dynamic";

/** Body with appPassword = replace the password; otherwise name / role / customerId. */
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const body: unknown = await req.json().catch(() => null);
    const wantsPassword = typeof body === "object" && body !== null && "appPassword" in body;
    if (wantsPassword) {
      const input = readConnectionInput(body, "password");
      if (!input.ok) return NextResponse.json({ error: input.error }, { status: 400 });
      const connection = await replacePassword(ctx.orgId, params.id, input.value.appPassword as string);
      return NextResponse.json({ connection });
    }
    const input = readConnectionInput(body, "update");
    if (!input.ok) return NextResponse.json({ error: input.error }, { status: 400 });
    const connection = await updateConnection(ctx.orgId, params.id, input.value);
    return NextResponse.json({ connection });
  } catch (e) {
    return serverError(e);
  }
}

/** DELETE revokes: status REVOKED and both stored secrets wiped. Never a hard delete. */
export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const connection = await revokeConnection(ctx.orgId, params.id, { userId: ctx.userId, isAdmin: ctx.isAdmin });
    return NextResponse.json({ connection });
  } catch (e) {
    return serverError(e);
  }
}
