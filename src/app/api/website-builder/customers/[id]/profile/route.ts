import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { getCustomer, getProfile, upsertProfile } from "@/lib/website-builder/customers-server";
import { readProfileInput } from "@/lib/website-builder/validate";

export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    if (!(await getCustomer(ctx.orgId, params.id))) return NextResponse.json({ error: "ไม่พบลูกค้า" }, { status: 404 });
    return NextResponse.json({ profile: await getProfile(ctx.orgId, params.id) });
  } catch (e) {
    return serverError(e);
  }
}

export async function PUT(req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const input = readProfileInput(await req.json().catch(() => null));
    if (!input.ok) return NextResponse.json({ error: input.error }, { status: 400 });
    const profile = await upsertProfile(ctx.orgId, ctx.userId, params.id, input.value);
    return NextResponse.json({ profile });
  } catch (e) {
    return serverError(e);
  }
}
