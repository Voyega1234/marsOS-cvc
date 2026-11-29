import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { approveQa } from "@/lib/website-builder/qa-server";
import { WbError } from "@/lib/website-builder/util";

export const dynamic = "force-dynamic";

/** Body: { confirm: "APPROVE", note? }. Response: { qa }. 409 until a structural report passes. */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw new WbError("ข้อมูลไม่ถูกต้อง", 400);
    }
    return NextResponse.json(await approveQa(ctx, params.id, body));
  } catch (e) {
    return serverError(e);
  }
}
