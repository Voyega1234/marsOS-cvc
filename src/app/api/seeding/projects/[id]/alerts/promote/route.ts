import { NextResponse } from "next/server";
import { isCtx, readBody, requireSd } from "@/lib/seeding/server";
import { alertsServerError } from "@/lib/seeding/alerts/server";
import { promoteAlertItems } from "@/lib/seeding/alerts/promote";

export const dynamic = "force-dynamic";

/**
 * Sends found pages to Seeding: { itemIds: [...] } become posts of the same project. Free (no fetch, no AI).
 * A page that is in Seeding already keeps its post as it is.
 */
export async function POST(req: Request, { params }: { params: { id: string } }) {
  const ctx = await requireSd();
  if (!isCtx(ctx)) return ctx;
  try {
    const body = await readBody(req);
    return NextResponse.json(await promoteAlertItems(ctx, params.id, body));
  } catch (e) {
    return alertsServerError(e);
  }
}
