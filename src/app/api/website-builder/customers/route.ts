import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { createCustomer, listCustomers } from "@/lib/website-builder/customers-server";
import { readCustomerInput } from "@/lib/website-builder/validate";
import { CUSTOMER_STATUSES, type CustomerStatus } from "@/lib/website-builder/types";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const sp = req.nextUrl.searchParams;
    const status = sp.get("status") ?? "ALL";
    const customers = await listCustomers(ctx.orgId, {
      q: (sp.get("q") ?? "").slice(0, 120),
      status: (CUSTOMER_STATUSES as readonly string[]).includes(status) ? (status as CustomerStatus) : "ALL",
    });
    return NextResponse.json({ customers });
  } catch (e) {
    return serverError(e);
  }
}

export async function POST(req: NextRequest) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const input = readCustomerInput(await req.json().catch(() => null), "create");
    if (!input.ok) return NextResponse.json({ error: input.error }, { status: 400 });
    const customer = await createCustomer(ctx.orgId, ctx.userId, input.value);
    return NextResponse.json({ customer }, { status: 201 });
  } catch (e) {
    return serverError(e);
  }
}
