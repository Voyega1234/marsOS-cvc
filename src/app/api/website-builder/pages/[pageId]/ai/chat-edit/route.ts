import { NextRequest, NextResponse } from "next/server";
import { isCtx, requireWb, serverError } from "@/lib/website-builder/server";
import { pageErrorBody } from "@/lib/website-builder/pages-server";
import { WbError } from "@/lib/website-builder/util";
import { aiChatEdit } from "@/lib/website-builder/ai/routes-server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Two screenshots of up to 1.6 MB each plus the instruction. Vercel itself stops a body at 4.5 MB.
const MAX_CHAT_BODY_BYTES = 3.6 * 1024 * 1024;

async function readChatBody(req: Request): Promise<Record<string, unknown>> {
  const tooBig = () => new WbError("ข้อมูลที่ส่งมาใหญ่เกินไป กรุณาย่อรูปที่แนบ", 413);
  const declared = Number(req.headers.get("content-length") || "0");
  if (declared > MAX_CHAT_BODY_BYTES) throw tooBig();
  const text = await req.text();
  if (Buffer.byteLength(text, "utf8") > MAX_CHAT_BODY_BYTES) throw tooBig();
  if (!text.trim()) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new WbError("รูปแบบข้อมูลไม่ถูกต้อง", 400);
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new WbError("รูปแบบข้อมูลไม่ถูกต้อง", 400);
  return parsed as Record<string, unknown>;
}

export async function POST(req: NextRequest, { params }: { params: { pageId: string } }) {
  const ctx = await requireWb();
  if (!isCtx(ctx)) return ctx;
  try {
    const body = await readChatBody(req);
    return NextResponse.json(await aiChatEdit({ orgId: ctx.orgId, userId: ctx.userId }, params.pageId, body));
  } catch (e) {
    const p = pageErrorBody(e);
    return p ? NextResponse.json(p.body, { status: p.status }) : serverError(e);
  }
}
