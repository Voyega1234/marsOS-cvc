import { NextResponse } from "next/server";
import { isCtx, LsError, readBody, requireLs, serverError } from "@/lib/local-seo/server";
import { getSettings, saveSettings } from "@/lib/local-seo/settings";

export const dynamic = "force-dynamic";

export async function GET() {
  const ctx = await requireLs();
  if (!isCtx(ctx)) return ctx;
  try {
    return NextResponse.json({ settings: await getSettings(ctx.orgId) });
  } catch (e) {
    return serverError(e);
  }
}

export async function PUT(req: Request) {
  const ctx = await requireLs();
  if (!isCtx(ctx)) return ctx;
  try {
    const patch = { ...(await readBody(req)) };
    if (patch.monthlyBudgetUsd !== undefined) {
      const current = await getSettings(ctx.orgId);
      const sent = typeof patch.monthlyBudgetUsd === "number" ? patch.monthlyBudgetUsd : NaN;
      const changed = !Number.isFinite(sent) || Math.abs(sent - current.monthlyBudgetUsd) > 1e-6;
      if (changed && ctx.role !== "ADMIN") {
        throw new LsError("เฉพาะผู้ดูแลระบบ (Admin) เท่านั้นที่ปรับงบได้", 403, "admin_only");
      }
      if (!changed) delete patch.monthlyBudgetUsd;
    }
    return NextResponse.json({ settings: await saveSettings(ctx.orgId, patch) });
  } catch (e) {
    return serverError(e);
  }
}
