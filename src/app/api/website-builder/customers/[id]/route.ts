import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { archiveCustomer, getCustomerDetail, updateCustomer } from "@/lib/website-builder/customers-server";
import { readCustomerInput } from "@/lib/website-builder/validate";

export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const detail = await getCustomerDetail(ctx.orgId, params.id);
    if (!detail) return NextResponse.json({ error: "ไม่พบลูกค้า" }, { status: 404 });
    return NextResponse.json(detail);
  } catch (e) {
    return serverError(e);
  }
}

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const input = readCustomerInput(await req.json().catch(() => null), "update");
    if (!input.ok) return NextResponse.json({ error: input.error }, { status: 400 });
    const customer = await updateCustomer(ctx.orgId, params.id, input.value);
    return NextResponse.json({ customer });
  } catch (e) {
    return serverError(e);
  }
}

/** DELETE archives. A customer is never hard-deleted. */
export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const customer = await archiveCustomer(ctx.orgId, params.id);
    return NextResponse.json({ customer });
  } catch (e) {
    return serverError(e);
  }
}
