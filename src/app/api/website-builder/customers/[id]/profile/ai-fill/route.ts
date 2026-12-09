import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { pageErrorBody } from "@/lib/website-builder/pages-server";
import { aiProfileFill } from "@/lib/website-builder/ai/routes-server";
import { readLimitedText } from "@/lib/website-builder/read-limited-text";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const text = await readLimitedText(req, 3_400_000);
    if (text === null) return NextResponse.json({ error: "ข้อมูลที่ส่งมาใหญ่เกินไป" }, { status: 413 });
    let body: unknown = null;
    try {
      body = JSON.parse(text);
    } catch {
      return NextResponse.json({ error: "รูปแบบข้อมูลไม่ถูกต้อง" }, { status: 400 });
    }
    return NextResponse.json(await aiProfileFill({ orgId: ctx.orgId, userId: ctx.userId }, params.id, body));
  } catch (e) {
    const p = pageErrorBody(e);
    return p ? NextResponse.json(p.body, { status: p.status }) : serverError(e);
  }
}
