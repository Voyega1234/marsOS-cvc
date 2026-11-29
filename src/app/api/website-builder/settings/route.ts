import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { getSettings, putSettings } from "@/lib/website-builder/settings-server";
import { readSettingsInput } from "@/lib/website-builder/validate";

export const dynamic = "force-dynamic";

export async function GET() {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json({ settings: await getSettings(ctx.orgId), canEdit: ctx.isAdmin });
  } catch (e) {
    return serverError(e);
  }
}

export async function PUT(req: NextRequest) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    if (!ctx.isAdmin) return NextResponse.json({ error: "เฉพาะผู้ดูแลระบบเท่านั้นที่แก้ตั้งค่าได้" }, { status: 403 });
    const input = readSettingsInput(await req.json().catch(() => null));
    if (!input.ok) return NextResponse.json({ error: input.error }, { status: 400 });
    return NextResponse.json({ settings: await putSettings(ctx.orgId, ctx.isAdmin, input.value), canEdit: true });
  } catch (e) {
    return serverError(e);
  }
}
