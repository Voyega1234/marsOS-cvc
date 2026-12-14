import { NextResponse } from "next/server";
import { isCtx, readBody, requireWm, serverError, str } from "@/lib/website-monitor/server";
import { loadMentions } from "@/lib/website-monitor/owners";
import { findMonitorBrief } from "@/lib/website-monitor/queries";
import { sampleMessage } from "@/lib/website-monitor/samples";
import { testMessageFor } from "@/lib/website-monitor/slack";
import { sendToMonitor } from "@/lib/website-monitor/slack-channels";

export const dynamic = "force-dynamic";

/** A whole number from 1 to 10000, or null. */
function count(v: unknown): number | null {
  return typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 10000 ? v : null;
}

/**
 * Sends one test message through the same routing as a real alert: all of the monitor's Website Monitor channels, else the default
 * channel, else the saved Slack webhook. The answer says where it went (via, channelName: the names joined with ", #").
 * {}                          the plain test line
 * { sample }                  one sample alert (see samples.ts): a made-up site, no owner tag
 * { monitorId, index, total } the test line for that monitor, with its real owners tagged; index and total are optional
 */
export async function POST(req: Request) {
  const ctx = await requireWm();
  if (!isCtx(ctx)) return ctx;
  try {
    const body = await readBody(req);
    const sample = str(body.sample, 40);
    const monitorId = str(body.monitorId, 64);
    let text: string;
    let target: string | null = null;
    if (sample) {
      const t = sampleMessage(sample);
      if (!t) return NextResponse.json({ error: "ไม่รู้จักรูปแบบข้อความนี้" }, { status: 400 });
      text = t;
    } else if (monitorId) {
      const m = await findMonitorBrief(ctx.orgId, monitorId);
      if (!m) return NextResponse.json({ error: "ไม่พบเว็บไซต์ที่ต้องการ" }, { status: 404 });
      target = monitorId;
      const mentions = (await loadMentions([monitorId])).get(monitorId) ?? [];
      const index = count(body.index);
      const total = count(body.total);
      text = testMessageFor(m, mentions, index && total && index <= total ? { index, total } : null);
    } else {
      text = testMessageFor(null);
    }
    const r = await sendToMonitor(ctx.orgId, target, text);
    if (r.via === "none") return NextResponse.json({ ok: false, error: "ยังไม่ได้บันทึก Slack webhook URL หรือ Bot token", via: r.via, channelName: null });
    return NextResponse.json(
      r.ok ? { ok: true, via: r.via, channelName: r.channelName } : { ok: false, error: r.error || "ส่งไม่สำเร็จ", via: r.via, channelName: r.channelName },
    );
  } catch (e) {
    return serverError(e);
  }
}
