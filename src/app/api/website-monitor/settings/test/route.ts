import { NextResponse } from "next/server";
import { isCtx, readBody, requireWm, serverError, str } from "@/lib/website-monitor/server";
import { findMonitorBrief, getWebhookUrl } from "@/lib/website-monitor/queries";
import { postSlack } from "@/lib/website-monitor/slack";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const ctx = await requireWm();
  if (!isCtx(ctx)) return ctx;
  try {
    const body = await readBody(req);
    const url = await getWebhookUrl(ctx.orgId);
    if (!url) return NextResponse.json({ ok: false, error: "ยังไม่ได้บันทึก Slack webhook URL" });
    const monitorId = str(body.monitorId, 64);
    let text = ":white_check_mark: *TEST* Test notification from Mars Website Monitor";
    if (monitorId) {
      const m = await findMonitorBrief(ctx.orgId, monitorId);
      if (!m) return NextResponse.json({ error: "ไม่พบเว็บไซต์ที่ต้องการ" }, { status: 404 });
      text += `\nWebsite: ${m.name} (${m.url})`;
    }
    const r = await postSlack(url, text);
    return NextResponse.json(r.ok ? { ok: true } : { ok: false, error: r.error || "ส่งไม่สำเร็จ" });
  } catch (e) {
    return serverError(e);
  }
}
