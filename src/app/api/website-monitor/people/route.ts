import { NextResponse } from "next/server";
import { isCtx, readBody, requireWm, serverError } from "@/lib/website-monitor/server";
import { createPerson, listPeople } from "@/lib/website-monitor/queries";

export const dynamic = "force-dynamic";

export async function GET() {
  const ctx = await requireWm();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json({ people: await listPeople(ctx.orgId) });
  } catch (e) {
    return serverError(e);
  }
}

export async function POST(req: Request) {
  const ctx = await requireWm();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json({ person: await createPerson(ctx.orgId, await readBody(req)) });
  } catch (e) {
    return serverError(e);
  }
}
